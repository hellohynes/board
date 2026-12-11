// The board's MCP tools: read-only queries over the SQLite store plus the few write tools the board owns.
// The protocol (initialize, tools/list, tools/call, stdio and Streamable HTTP) is the official SDK's job;
// this file only declares the tools and the plain functions behind them.
import * as z from 'zod/v4';
import { McpServer } from '@modelcontextprotocol/server';
import { join } from 'node:path';
import { runQuery, searchEvents, searchTasks, searchMemory, memoryContext, addMemory, supersedeMemory, addEvent, MEMORY_KINDS } from './db.mjs';
import { searchSignals } from './briefing/store.mjs';
import { appendEvent, makeEvent, validateEvent, KINDS } from './events.mjs';
import { appendReply } from './responding.mjs';
import { appendEventToStore, appendReplyToStore } from './storewrites.mjs';
import { createAgentsApi, agentTool } from './agentroutes.mjs';
import { archiveByAgent, restoreByAgent, REASON_MAX } from './agentarchive.mjs';
import { holdByAgent, resumeByAgent } from './agenthold.mjs';
import { resolveToolArgs, resolveCardRef, looksLikeCode, codeFor } from './cardcodes.mjs';
import { askOnCard } from './ask.mjs';
import { flushMirrors } from './mirrors.mjs';

const text = v => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const fail = message => ({ content: [{ type: 'text', text: 'error: ' + message }], isError: true });
const one = v => (v === undefined || v === null || v === '' ? null : v);
// Lists come back as one line per item (text is far cheaper for an agent than pretty JSON); details stay JSON.
const clip = (s, n = 120) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

const str = description => z.string().describe(description);
const num = (description, extra = {}) => {
  let s = z.number().int().describe(description);
  if (extra.minimum !== undefined) s = s.min(extra.minimum);
  if (extra.maximum !== undefined) s = s.max(extra.maximum);
  return s.optional();
};

// Every tool returns text, so any client can read it. The names and descriptions are the contract.
export const TOOLS = [
  { name: 'board_streams', description: 'List the board streams with their status, next line and open task count.', inputSchema: z.object({ status: str('Only streams with this status (active, blocked, paused, done).').optional() }) },
  { name: 'board_tasks', description: 'List tasks (cards) with their stage, status and owner. Archived tasks are left out unless asked for.', inputSchema: z.object({ stream: str('Stream id.').optional(), stage: str('Stage id (waiting, review, done…).').optional(), owner: str('Who owes the next move (you, chief, lead, worker, reviewer…).').optional(), archived: z.boolean().describe('Include archived tasks.').optional(), limit: num('How many to return.', { minimum: 1, maximum: 100 }) }) },
  { name: 'board_task', description: 'One task in full: PRs, decisions, replies and recent events.', inputSchema: z.object({ id: str('Task id, e.g. pr-1 or decision:2026-12-02/folder, or its short code, e.g. C-4F2A.') }) },
  { name: 'board_search', description: 'Full-text search over task titles and the event log.', inputSchema: z.object({ query: str('FTS5 query, e.g. sidebar or "pr AND review", or a card short code, e.g. C-4F2A.'), limit: num('Results per kind.', { minimum: 1, maximum: 50 }) }) },
  { name: 'board_signals', description: 'Full-text search over the Now briefing inputs (GitHub, Linear, Jira, calendar, Slack, transcripts, Drive, Confluence), history included: pull requests, review threads, mentions, meetings, messages. Plain words match as prefixes; "a quoted phrase" stays together. Read-only. A [past] mark means it is no longer in the newest snapshot of its source.', inputSchema: z.object({ query: str('Words or a "quoted phrase", e.g. tooltip or Francis.'), source: str('Only this source (github, linear, jira, calendar, transcripts, slack, drive, confluence).').optional(), org: str('Only this org (ada, dialpad).').optional(), kind: str('Only this kind of signal (reviewThreads, mentions, events, items, recaps, mergedPrs…).').optional(), since: str('Only signals at or after this ISO date or date-time.').optional(), limit: num('How many to return.', { minimum: 1, maximum: 100 }) }) },
  { name: 'board_events', description: 'The event log, newest last, filtered by task, stream or kind.', inputSchema: z.object({ task: str('Task id.').optional(), stream: str('Stream id.').optional(), kind: str('Event kind (pr, ticket, agent, decision, note, blocked, done).').optional(), since: str('ISO date or date-time.').optional(), limit: num('How many to return.', { minimum: 1, maximum: 200 }) }) },
  { name: 'board_query', description: 'Run one read-only SQL query against the board store (SELECT, WITH, PRAGMA, EXPLAIN).', inputSchema: z.object({ sql: str('One SQL statement.') }) },
  { name: 'memory_search', description: 'Search preferences, learnings and facts. Superseded memories are kept: the status and valid dates say whether one is current.', inputSchema: z.object({ query: str('FTS5 query.'), scope: str('Only this scope (global, project, stream, person, tool).').optional(), limit: num('How many to return.', { minimum: 1, maximum: 50 }) }) },
  { name: 'memory_context', description: 'A small map of the memory areas and kinds, plus the most recent active items, so an agent knows what to search.', inputSchema: z.object({ scope: str('Only this scope.').optional(), limit: num('How many items.', { minimum: 1, maximum: 50 }) }) },
  { name: 'board_event', description: 'Report one fact to the event ledger (the card writer rewrites the card text from it). Written to the store first; events.jsonl follows as a copy.', inputSchema: z.object({ card: str('Card or task id.'), kind: z.enum(KINDS).describe('What kind of fact.'), facts: str('One or two plain sentences of facts, one line.'), pr: str('owner/repo#n').optional(), jira: str('Ticket key.').optional(), terminal: str('hc terminal address.').optional(), stream: str('Stream id.').optional() }) },
  { name: 'board_reply', description: 'Reply on a card as the chief of staff (comments on a hand card, replies on any other; written to the store first, board.json and replies.json follow as copies). Use structured markdown.', inputSchema: z.object({ id: str('Card id, from the drawer or the inbox record.'), text: str('The reply in markdown.') }) },
  { name: 'board_register', description: 'Register as the holder of a role so the board sends that role\'s messages to your terminal: chief:dialpad, chief:ada or lead:<stream id>. The latest claim wins and the earlier holder is replaced. Messages held while the role had no live holder are delivered now.', inputSchema: z.object({ role: str('chief:dialpad, chief:ada or lead:<stream id>.'), address: str('Your hc terminal address, e.g. t19b.'), name: str('A short name for the agent.').optional(), session: str('The session or handoff it started from.').optional() }) },
  { name: 'board_agents', description: 'List the registered agents: role, terminal address, whether the terminal is live, who it reports to and how many messages are held for the role.', inputSchema: z.object({ all: z.boolean().describe('Include replaced and released holders.').optional() }) },
  { name: 'board_archive_card', description: `Archive a card that is no longer valid or needed: a superseded question, a finished worker, a merged effort or a card made by mistake. Say why in one plain sentence (max ${REASON_MAX} characters); the reason and your name are shown on the card in the Archived view. Never use it to hide a question that is still waiting on the user: it is refused for a decision with open questions, so tell the chief instead (or supersede it with a new round). Nothing is deleted: the user can always find the card in the Archived view and restore it. Archiving a card that is already archived changes nothing.`, inputSchema: z.object({ cardId: str('Card id, e.g. pr-1 or decision:2026-12-02/folder.'), reason: str('One plain sentence: why the card is dead, superseded, finished or wrong.'), by: str('Your role or name, e.g. lead:board or chief:dialpad. Defaults to agent.').optional() }) },
  { name: 'board_restore_card', description: 'Bring an archived card back to the board (it returns to the column its state puts it in). Use it when you archived a card that turns out to be needed, or when asked to. The Archived view keeps every archived card, so nothing is lost either way.', inputSchema: z.object({ cardId: str('Card id of an archived card.') }) },
  { name: 'board_hold_card', description: 'Set a card aside until a time. It sits in the On hold column and returns to its own column by itself once the time passes. Use it for work that cannot move yet (waiting on a date or another team). It is refused for a decision with open questions: that waits on the user, so tell the chief instead. Holding again moves the return time.', inputSchema: z.object({ cardId: str('Card id, e.g. pr-1 or decision:2026-12-02/folder.'), until: str('When the card comes back, an ISO 8601 date and time in the future, e.g. 2026-12-14T08:00:00-05:00.'), reason: str('Optional, one plain sentence: why it is on hold.').optional() }) },
  { name: 'board_resume_card', description: 'Bring a held card back to its column now, before its hold time. Refused for a decision still waiting on the user. A card that is not on hold changes nothing.', inputSchema: z.object({ cardId: str('Card id.') }) },
  { name: 'board_ask', description: 'Ask a follow-up on an existing decision card: opens a NEW ROUND on the same card instead of posting a new card. The new questions are appended to the card\'s decisions.json (ids must be new, status open), the card returns to Needs you with them on top, and earlier answers stay in History. Optionally replace the card summary (a bold lead line, then bullets that each start with a bold label) and, with replaceOpen, supersede questions that are still open. For a go-ahead question, send one choice question with oneClick true: its first option is your recommendation and the page shows the options as buttons that send at once. Refused for an archived card, a card that is not a decision card, or a missing decision folder. Use the long card id for now.', inputSchema: z.object({ cardId: str('Decision card id, e.g. decision:2026-12-10/folder.'), summary: str('Optional new "In short" text: a bold lead line, then 3 to 6 bullets that each start with a bold label.').optional(), questions: z.array(z.looseObject({ id: str('New question id, lowercase kebab-case, not used on this card yet.'), title: str('Short title.'), question: str('The question, in markdown.'), type: z.enum(['choice', 'multi', 'toggle', 'text']).describe('Defaults to choice.').optional(), options: z.array(z.looseObject({ id: str('Option id.'), label: str('Option label.') })).describe('2 to 8 options for choice and multi.').optional(), recommended: str('Option id you recommend (choice).').optional(), oneClick: z.boolean().describe('A go-ahead question: options become buttons that send at once. Must be the only open question; first option is your recommendation.').optional() })).describe('The new questions, in the decision schema (same as decisions.json).'), replaceOpen: z.boolean().describe('Mark questions that are still open as decided with the answer "superseded".').optional() }) },
  { name: 'memory_write', description: 'Save a preference, learning, decision or fact so later sessions can find it.', inputSchema: z.object({ kind: z.enum(MEMORY_KINDS).describe('What kind of memory.'), scope: str('global, project, stream, person or tool.').optional(), text: str('One clear statement.'), tags: str('Comma separated areas, e.g. board,sqlite.').optional(), source: str('Where it came from (event id, file, session).').optional(), confidence: z.number().describe('0 to 1 when inferred.').optional() }) },
  { name: 'memory_supersede', description: 'Correct a memory: the old row is closed with a date, never deleted, and stays findable as history.', inputSchema: z.object({ id: z.number().int().describe('The memory id to supersede.'), text: str('The corrected memory.'), kind: z.enum(MEMORY_KINDS).describe('New kind, if it changes.').optional(), scope: str('New scope, if it changes.').optional(), tags: str('New tags, if they change.').optional(), source: str('What changed it.').optional() }) },
];

// The plain function behind each tool: no protocol, no validation (the SDK validates against the schema first).
export function callTool(deps, name, args = {}) {
  const { db, rw = db, dir = null, sessions = null, store = false, log = () => {}, onArchive = () => {}, onHold = () => {}, onWrite = () => {} } = deps;
  // In store mode the database has the write; the read-only copies (events.jsonl, replies.json, decision folders) follow at once, then the server reloads.
  const wrote = () => { if (store && dir) flushMirrors(rw, { dir }); onWrite(); };
  if (name === 'board_register' || name === 'board_agents') { // the server passes its own registry service (hc check, release of held messages); without one the claim is stored unverified
    const api = deps.agents || (rw ? createAgentsApi({ getDb: () => rw, hcLs: async () => ({ ok: false }) }) : null);
    return api ? agentTool(api, name, args) : fail('the board store is not available');
  }
  if (!db || !rw) return fail('the board store is not available');
  { const r = resolveToolArgs(rw, name, args); if (r.error) return fail(r.error); args = r.args; } // a card short code (C-4F2A) works wherever a card id does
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
        code: codeFor(rw, t.id),
        prs: db.prepare('SELECT repo, n, state FROM prs WHERE task_id = ? ORDER BY n').all(args.id),
        decisions: db.prepare('SELECT question_id, title, type, answer, answered_at FROM decisions WHERE task_id = ?').all(args.id),
        replies: db.prepare('SELECT who, at, text FROM replies WHERE task_id = ? ORDER BY id DESC LIMIT 5').all(args.id),
        events: db.prepare("SELECT seq, at, kind, facts FROM events WHERE task_id = ? AND kind <> 'progress' ORDER BY seq DESC LIMIT 5").all(args.id),
      });
    }
    case 'board_search': {
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 50);
      const byCode = resolveCardRef(rw, args.query); // a card code (C-4F2A) finds its card; it is not an FTS query, so it skips the text search
      if (byCode.error && looksLikeCode(args.query)) return fail(byCode.error);
      const coded = byCode.code ? db.prepare('SELECT id, title, stage_id FROM tasks WHERE id = ?').get(byCode.id) : null;
      const tasks = coded ? [{ ...coded, snippet: '' }] : searchTasks(db, args.query, limit), events = coded ? [] : searchEvents(db, args.query, limit);
      return text(`tasks (${tasks.length}):\n` + tasks.map(r => `${r.stage_id} · ${clip(r.title, 80)} · ${r.id}${r.snippet && r.snippet !== r.title ? `\n  ${clip(r.snippet, 120)}` : ''}`).join('\n') +
        `\nevents (${events.length}):\n` + events.map(e => `${String(e.at).slice(0, 16)} · ${e.stream_id || e.task_id || '-'} · ${clip(e.snippet, 140)}`).join('\n'));
    }
    case 'board_signals': {
      const rows = searchSignals(db, args.query, { source: one(args.source), org: one(args.org), kind: one(args.kind), since: one(args.since), limit: args.limit });
      return text(`${rows.length} signals\n` + rows.map(r => `${r.current ? '' : '[past] '}${String(r.at || r.seen_at || '').slice(0, 16)} · ${r.source}${r.org ? '/' + r.org : ''} · ${r.kind} · ${clip(r.person, 40) || '-'} · ${clip(r.title, 80) || '-'}\n  ${clip(r.snippet, 140)}${r.url ? ' · ' + r.url : ''}`).join('\n'));
    }
    case 'board_events': {
      const where = ['(? IS NULL OR task_id = ?)', '(? IS NULL OR stream_id = ?)', '(? IS NULL OR kind = ?)', '(? IS NULL OR at >= ?)'], p = [];
      for (const k of ['task', 'stream', 'kind', 'since']) { const v = one(args[k]); p.push(v, v); }
      const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 200);
      const rows = db.prepare(`SELECT seq, at, kind, task_id, stream_id, facts FROM events WHERE ${where.join(' AND ')} AND kind <> 'progress' ORDER BY seq DESC LIMIT ?`).all(...p, limit);
      return text(`${rows.length} events, newest first\n` + rows.map(e => `${String(e.at).slice(0, 16)} · ${e.kind} · ${e.stream_id || e.task_id || '-'} · ${clip(e.facts, 160)}`).join('\n'));
    }
    case 'board_query': try { return text(runQuery(db, String(args.sql || ''))); } catch (e) { return fail(String(e && e.message || e)); }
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
      const refs = {}; for (const k of ['pr', 'jira', 'terminal', 'stream']) if (args[k]) refs[k] = String(args[k]);
      const event = makeEvent(args.card, args.kind, args.facts, refs);
      if (store) {
        const errs = validateEvent(event); if (errs.length) return fail(errs.join('; '));
        const seq = appendEventToStore(rw, event, 'mcp');
        wrote();
        return text(`event ${seq ?? ''} added: ${event.card} ${event.kind} at ${event.at}`);
      }
      if (!dir) return fail('no board folder is configured');
      const r = appendEvent(join(dir, 'events.jsonl'), event);
      if (r.error) return fail(r.error);
      const seq = addEvent(rw, { ...r.event, stream: refs.stream || null }, 'mcp');
      return text(`event ${seq ?? ''} added: ${r.event.card} ${r.event.kind} at ${r.event.at}`);
    }
    case 'board_reply': {
      if (store) {
        const r = appendReplyToStore(rw, { id: String(args.id || ''), text: String(args.text ?? ''), sessions, source: 'mcp' });
        if (r.error) return fail(r.error);
        wrote();
        return text(`reply added to ${args.id} (${r.where})`);
      }
      if (!dir || !sessions) return fail('the board folder or sessions folder is not configured');
      const r = appendReply({ dir, sessions, id: String(args.id || ''), text: String(args.text ?? '') });
      if (r.error) return fail(r.error);
      rw.prepare('INSERT INTO replies (task_id, who, at, text, source) VALUES (?, ?, ?, ?, ?)').run(args.id, r.reply.who, r.reply.at, r.reply.text, 'mcp');
      return text(`reply added to ${args.id} (${r.where})`);
    }
    case 'board_archive_card': {
      if (!store) return fail('archiving over MCP needs the SQLite store (this board is reading files)');
      const r = archiveByAgent(rw, { id: args.cardId, reason: args.reason, by: one(args.by), log });
      if (r.error) return fail(r.error);
      if (r.already) return text(`${args.cardId} is already archived (${String(r.at).slice(0, 10)}, by ${r.by}${r.reason ? `: ${r.reason}` : ''}); nothing changed`);
      onArchive({ archived: true, id: args.cardId, reason: r.reason, by: r.by });
      return text(`${args.cardId} archived by ${r.by}: ${r.reason}. The user can find it in the Archived view and restore it.`);
    }
    case 'board_restore_card': {
      if (!store) return fail('restoring over MCP needs the SQLite store (this board is reading files)');
      const r = restoreByAgent(rw, { id: args.cardId, log });
      if (r.error) return fail(r.error);
      if (r.already) return text(`${args.cardId} is not archived; nothing changed`);
      onArchive();
      return text(`${args.cardId} restored (it was archived by ${r.wasBy}${r.wasReason ? `: ${r.wasReason}` : ''})`);
    }
    case 'board_hold_card': {
      if (!store) return fail('holding over MCP needs the SQLite store (this board is reading files)');
      const r = holdByAgent(rw, { id: args.cardId, until: args.until, reason: args.reason, log });
      if (r.error) return fail(r.error);
      onHold();
      return text(`${args.cardId} is on hold until ${r.until}${r.reason ? ` (${r.reason})` : ''}. It returns to its column by itself.`);
    }
    case 'board_resume_card': {
      if (!store) return fail('resuming over MCP needs the SQLite store (this board is reading files)');
      const r = resumeByAgent(rw, { id: args.cardId, log });
      if (r.error) return fail(r.error);
      if (r.already) return text(`${args.cardId} is not on hold; nothing changed`);
      onHold();
      return text(`${args.cardId} is back in its column`);
    }
    case 'board_ask': { // sessions and dir come from the server; board_ask only needs the files, plus the store for the archived check and the event
      if (!sessions) return fail('the sessions folder is not configured');
      const r = askOnCard({ dir, sessions, rw, store, args });
      if (r.error) return fail(r.error);
      onWrite();
      return text(r.text);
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

// A fresh instance per connection/request: the SDK's factory model. The deps are closed over, never re-opened here.
export function boardMcpServer({ db, rw = db, dir = null, sessions = null, store = false, skills = null, agents = null, log = undefined, onArchive = undefined, onHold = undefined, onWrite = undefined, name = 'board', version = '0.1.0' } = {}) {
  const deps = { db, rw, dir, sessions, store, agents, log, onArchive, onHold, onWrite };
  const server = new McpServer({ name, version });
  for (const tool of TOOLS) {
    server.registerTool(tool.name, { description: tool.description, inputSchema: tool.inputSchema }, async args => {
      try { return callTool(deps, tool.name, args || {}); }
      catch (e) { return fail(String(e && e.message || e)); }
    });
  }
  if (skills) skills.attach(server);
  return server;
}
