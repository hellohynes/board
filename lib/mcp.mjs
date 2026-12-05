// The board's MCP server: read-only tools over the SQLite store, spoken as JSON-RPC on stdin/stdout (MCP stdio transport).
// No framework and no dependency: initialize, tools/list and tools/call are all a client needs to use the board.
import { join } from 'node:path';
import { runQuery, searchEvents, searchTasks, searchMemory, memoryContext, addMemory, supersedeMemory, addEvent, MEMORY_KINDS } from './db.mjs';
import { appendEvent, makeEvent, KINDS } from './events.mjs';
import { appendReply } from './responding.mjs';

export const PROTOCOL_VERSION = '2024-11-05';

const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = description => ({ type: 'string', description });
const num = (description, extra = {}) => ({ type: 'integer', description, ...extra });

// Every tool returns text (pretty JSON), so any client can read it.
export const TOOLS = [
  { name: 'board_streams', description: 'List the board streams with their status, next line and open task count.', inputSchema: obj({ status: str('Only streams with this status (active, blocked, paused, done).') }) },
  { name: 'board_tasks', description: 'List tasks (cards) with their stage, status and owner. Archived tasks are left out unless asked for.', inputSchema: obj({ stream: str('Stream id.'), stage: str('Stage id (waiting, review, done…).'), owner: str('Who owes the next move (you, chief, lead, worker, reviewer…).'), archived: { type: 'boolean', description: 'Include archived tasks.' }, limit: num('How many to return.', { minimum: 1, maximum: 100 }) }) },
  { name: 'board_task', description: 'One task in full: PRs, decisions, replies and recent events.', inputSchema: obj({ id: str('Task id, e.g. pr-1 or decision:2026-12-02/folder.') }, ['id']) },
  { name: 'board_search', description: 'Full-text search over task titles and the event log.', inputSchema: obj({ query: str('FTS5 query, e.g. sidebar or "pr AND review".'), limit: num('Results per kind.', { minimum: 1, maximum: 50 }) }, ['query']) },
  { name: 'board_events', description: 'The event log, newest last, filtered by task, stream or kind.', inputSchema: obj({ task: str('Task id.'), stream: str('Stream id.'), kind: str('Event kind (pr, ticket, agent, decision, note, blocked, done).'), since: str('ISO date or date-time.'), limit: num('How many to return.', { minimum: 1, maximum: 200 }) }) },
  { name: 'board_query', description: 'Run one read-only SQL query against the board store (SELECT, WITH, PRAGMA, EXPLAIN).', inputSchema: obj({ sql: str('One SQL statement.') }, ['sql']) },
  { name: 'memory_search', description: 'Search preferences, learnings and facts. Superseded memories are kept: the status and valid dates say whether one is current.', inputSchema: obj({ query: str('FTS5 query.'), scope: str('Only this scope (global, project, stream, person, tool).'), limit: num('How many to return.', { minimum: 1, maximum: 50 }) }, ['query']) },
  { name: 'memory_context', description: 'A small map of the memory areas and kinds, plus the most recent active items, so an agent knows what to search.', inputSchema: obj({ scope: str('Only this scope.'), limit: num('How many items.', { minimum: 1, maximum: 50 }) }) },
  { name: 'board_event', description: 'Report one fact to the event ledger (the card writer rewrites the card text from it). Appends to events.jsonl and the store.', inputSchema: obj({ card: str('Card or task id.'), kind: { type: 'string', enum: KINDS, description: 'What kind of fact.' }, facts: str('One or two plain sentences of facts, one line.'), pr: str('owner/repo#n'), jira: str('Ticket key.'), terminal: str('hc terminal address.'), stream: str('Stream id.') }, ['card', 'kind', 'facts']) },
  { name: 'board_reply', description: 'Reply on a card as the chief of staff (board.json comments for a hand card, replies.json otherwise; also the store). Use structured markdown.', inputSchema: obj({ id: str('Card id, from the drawer or the inbox record.'), text: str('The reply in markdown.') }, ['id', 'text']) },
  { name: 'memory_write', description: 'Save a preference, learning, decision or fact so later sessions can find it.', inputSchema: obj({ kind: { type: 'string', enum: MEMORY_KINDS }, scope: str('global, project, stream, person or tool.'), text: str('One clear statement.'), tags: str('Comma separated areas, e.g. board,sqlite.'), source: str('Where it came from (event id, file, session).'), confidence: { type: 'number', description: '0 to 1 when inferred.' } }, ['kind', 'text']) },
  { name: 'memory_supersede', description: 'Correct a memory: the old row is closed with a date, never deleted, and stays findable as history.', inputSchema: obj({ id: num('The memory id to supersede.'), text: str('The corrected memory.'), kind: { type: 'string', enum: MEMORY_KINDS }, scope: str('New scope, if it changes.'), tags: str('New tags, if they change.'), source: str('What changed it.') }, ['id', 'text']) },
];

const byName = new Map(TOOLS.map(t => [t.name, t]));
const text = v => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const fail = message => ({ content: [{ type: 'text', text: 'error: ' + message }], isError: true });
const one = (v, name) => (v === undefined || v === null || v === '' ? null : v);
// Lists come back as one line per item (text is far cheaper for an agent than pretty JSON); details stay JSON.
const clip = (s, n = 120) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

function callTool(deps, name, args = {}) {
  const { db, rw = db, dir = null, sessions = null } = deps;
  switch (name) {
    case 'board_streams': {
      const rows = db.prepare(`SELECT s.id, s.name, s.status, s.next, COUNT(t.id) AS tasks FROM streams s
        LEFT JOIN tasks t ON t.stream_id = s.id AND t.archived_at IS NULL WHERE (? IS NULL OR s.status = ?) GROUP BY s.id ORDER BY s.name`).all(one(args.status), one(args.status));
      return text(`${rows.length} streams\n` + rows.map(r => `${r.id} · ${r.status || 'no status'} · ${r.tasks} tasks · ${clip(r.next, 90) || 'no next'}`).join('\n'));
    }
    case 'board_tasks': {
      const filters = [['stream_id', one(args.stream)], ['stage_id', one(args.stage)], ['owner', one(args.owner)]];
      const where = filters.map(([col]) => `(? IS NULL OR t.${col} = ?)`), p = filters.flatMap(([, v]) => [v, v]);
      where.push(...(args.archived ? [] : ['t.archived_at IS NULL']));
      const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 100), total = db.prepare(`SELECT COUNT(*) AS n FROM tasks t WHERE ${where.join(' AND ')}`).get(...p).n;
      const rows = db.prepare(`SELECT t.id, t.title, t.stage_id, t.owner, t.stream_id, s.name AS stream, t.updated_at
        FROM tasks t LEFT JOIN streams s ON s.id = t.stream_id
        WHERE ${where.join(' AND ')} ORDER BY t.updated_at DESC NULLS LAST LIMIT ?`).all(...p, limit);
      return text(`${total} tasks${total > rows.length ? ` (${rows.length} shown, use limit to see more)` : ''}\n` +
        rows.map(r => `${r.stage_id} · ${r.stream || r.stream_id || 'no stream'} · ${clip(r.title, 90)} · ${r.owner || 'nobody'} · ${String(r.updated_at || '').slice(0, 10)} · ${r.id}`).join('\n'));
    }
    case 'board_task': {
      const t = db.prepare(`SELECT t.*, st.name AS stage_name, s.name AS stream_name FROM tasks t LEFT JOIN stages st ON st.id = t.stage_id LEFT JOIN streams s ON s.id = t.stream_id WHERE t.id = ?`).get(args.id);
      if (!t) return fail('no task with id ' + args.id);
      delete t.data;
      return text({
        ...t,
        prs: db.prepare('SELECT repo, n, state FROM prs WHERE task_id = ? ORDER BY n').all(args.id),
        decisions: db.prepare('SELECT question_id, title, type, answer, answered_at FROM decisions WHERE task_id = ?').all(args.id),
        replies: db.prepare('SELECT who, at, text FROM replies WHERE task_id = ? ORDER BY id DESC LIMIT 5').all(args.id),
        events: db.prepare('SELECT seq, at, kind, facts FROM events WHERE task_id = ? ORDER BY seq DESC LIMIT 5').all(args.id),
      });
    }
    case 'board_search': {
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 50), tasks = searchTasks(db, args.query, limit), events = searchEvents(db, args.query, limit);
      return text(`tasks (${tasks.length}):\n` + tasks.map(r => `${r.stage_id} · ${clip(r.title, 80)} · ${r.id}${r.snippet && r.snippet !== r.title ? `\n  ${clip(r.snippet, 120)}` : ''}`).join('\n') +
        `\nevents (${events.length}):\n` + events.map(e => `${String(e.at).slice(0, 16)} · ${e.stream_id || e.task_id || '-'} · ${clip(e.snippet, 140)}`).join('\n'));
    }
    case 'board_events': {
      const where = ['(? IS NULL OR task_id = ?)', '(? IS NULL OR stream_id = ?)', '(? IS NULL OR kind = ?)', '(? IS NULL OR at >= ?)'], p = [];
      for (const k of ['task', 'stream', 'kind', 'since']) { const v = one(args[k]); p.push(v, v); }
      const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 200);
      const rows = db.prepare(`SELECT seq, at, kind, task_id, stream_id, facts FROM events WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ?`).all(...p, limit);
      return text(`${rows.length} events, newest first\n` + rows.map(e => `${String(e.at).slice(0, 16)} · ${e.kind} · ${e.stream_id || e.task_id || '-'} · ${clip(e.facts, 160)}`).join('\n'));
    }
    case 'board_query': return text(runQuery(db, String(args.sql || '')));
    case 'memory_search': {
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 50), rows = searchMemory(db, args.query, { scope: one(args.scope), limit });
      return text(`${rows.length} memories\n` + rows.map(m => `${m.status === 'active' ? '' : `[${m.status}${m.valid_to ? ' since ' + String(m.valid_to).slice(0, 10) : ''}] `}${m.kind} · ${m.scope || '-'} · ${clip(m.text, 160)}${m.tags ? ` (${m.tags})` : ''}`).join('\n'));
    }
    case 'memory_context': {
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 50), c = memoryContext(db, { scope: one(args.scope), limit });
      return text(`areas: ${c.areas.map(a => `${a.scope || 'none'} ${a.n}`).join(', ') || 'none'}\nkinds: ${c.kinds.map(k => `${k.kind} ${k.n}`).join(', ') || 'none'}\n` +
        c.items.map(m => `- [${m.scope || '-'}/${m.kind}] ${clip(m.text, 160)}${m.tags ? ` (${m.tags})` : ''}`).join('\n'));
    }
    case 'board_event': {
      if (!dir) return fail('no board folder is configured');
      const refs = {}; for (const k of ['pr', 'jira', 'terminal', 'stream']) if (args[k]) refs[k] = String(args[k]);
      const r = appendEvent(join(dir, 'events.jsonl'), makeEvent(args.card, args.kind, args.facts, refs));
      if (r.error) return fail(r.error);
      const seq = addEvent(rw, { ...r.event, stream: refs.stream || null }, 'mcp');
      return text(`event ${seq ?? ''} added: ${r.event.card} ${r.event.kind} at ${r.event.at}`);
    }
    case 'board_reply': {
      if (!dir || !sessions) return fail('the board folder or sessions folder is not configured');
      const r = appendReply({ dir, sessions, id: String(args.id || ''), text: String(args.text ?? '') });
      if (r.error) return fail(r.error);
      rw.prepare('INSERT INTO replies (task_id, who, at, text, source) VALUES (?, ?, ?, ?, ?)').run(args.id, r.reply.who, r.reply.at, r.reply.text, 'mcp');
      return text(`reply added to ${args.id} (${r.where})`);
    }
    case 'memory_write': {
      if (!MEMORY_KINDS.includes(args.kind)) return fail('kind must be one of ' + MEMORY_KINDS.join(', '));
      if (!String(args.text || '').trim()) return fail('text is empty');
      const id = addMemory(rw, { kind: args.kind, scope: one(args.scope) || 'global', text: String(args.text).trim(), tags: one(args.tags), source: one(args.source), confidence: Number.isFinite(args.confidence) ? args.confidence : null });
      return text(`memory ${id} saved (${args.kind}, ${one(args.scope) || 'global'})`);
    }
    case 'memory_supersede': {
      try {
        const r = supersedeMemory(rw, { id: Number(args.id), text: String(args.text || '').trim(), kind: one(args.kind), scope: one(args.scope), tags: one(args.tags), source: one(args.source) });
        return text(`memory ${r.oldId} superseded by ${r.newId}`);
      } catch (e) { return fail(String(e && e.message || e)); }
    }
    default: return fail('unknown tool ' + name);
  }
}

// One JSON-RPC message in, one response out (null for notifications).
export function createMcpServer({ db, rw = db, dir = null, sessions = null, name = 'board', version = '0.1.0' } = {}) {
  const deps = { db, rw, dir, sessions };
  return {
    handle(msg) {
      if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return { jsonrpc: '2.0', id: msg && msg.id, error: { code: -32600, message: 'invalid request' } };
      const id = msg.id;
      if (msg.method === 'initialize') return { jsonrpc: '2.0', id, result: { protocolVersion: (msg.params && msg.params.protocolVersion) || PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name, version } } };
      if (msg.method.startsWith('notifications/')) return null;
      if (msg.method === 'ping') return { jsonrpc: '2.0', id, result: {} };
      if (msg.method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
      if (msg.method === 'tools/call') {
        const params = msg.params || {}, tool = byName.get(params.name);
        if (!tool) return { jsonrpc: '2.0', id, error: { code: -32602, message: 'unknown tool ' + params.name } };
        try { return { jsonrpc: '2.0', id, result: callTool(deps, params.name, params.arguments || {}) }; }
        catch (e) { return { jsonrpc: '2.0', id, result: fail(String(e && e.message || e)) }; }
      }
      return { jsonrpc: '2.0', id, error: { code: -32601, message: 'method not found: ' + msg.method } };
    },
  };
}
