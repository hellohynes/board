import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { openDb } from '../lib/db.mjs';
import { boardMcpServer, callTool, TOOLS } from '../lib/mcp.mjs';

function fixture() {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO streams (id, name, status, next) VALUES ('other', 'Other', 'active', 'keep going')").run();
  db.prepare("INSERT INTO tasks (id, stream_id, stage_id, title, status, owner, updated_at) VALUES ('t1', 'other', 'waiting', 'Fix the sidebar', 'Awaiting you', 'you', '2026-12-01T10:00:00.000Z')").run();
  db.prepare("INSERT INTO events (at, kind, task_id, stream_id, facts) VALUES ('2026-12-01T11:00:00.000Z', 'note', 't1', 'other', 'Sidebar width changed')").run();
  db.prepare("INSERT INTO memory (kind, scope, text, tags, status, created_at) VALUES ('preference', 'global', 'Use FTS5 before embeddings', 'search,sqlite', 'active', '2026-12-01T12:00:00.000Z')").run();
  return db;
}
const call = (db, name, args = {}) => {
  const r = callTool({ db }, name, args);
  return { ...r, text: r.content[0].text, data: r.isError ? null : (() => { try { return JSON.parse(r.content[0].text); } catch { return null; } })() };
};

// Drive the real Streamable HTTP handler in process (no socket): one JSON-RPC message in, one out.
async function httpRpc(db, message, deps = {}) {
  const handler = createMcpHandler(() => boardMcpServer({ db, ...deps }));
  try {
    const res = await handler.fetch(new Request('http://127.0.0.1/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify(message) }));
    const body = await res.text();
    assert.equal(res.status, 200);
    if (/text\/event-stream/.test(res.headers.get('content-type') || '')) {
      const data = body.split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6));
      return JSON.parse(data[data.length - 1]);
    }
    return JSON.parse(body);
  } finally { await handler.close(); }
}

test('HTTP handler: initialize and the full tool list', async () => {
  const db = fixture();
  const init = await httpRpc(db, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
  assert.equal(init.result.serverInfo.name, 'board');
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.ok(init.result.capabilities.tools);
  const list = await httpRpc(db, { jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual(list.result.tools.map(t => t.name).sort(), TOOLS.map(t => t.name).sort());
  for (const t of list.result.tools) {
    assert.ok(t.name && t.description);
    assert.equal(t.inputSchema.type, 'object');
    assert.ok(!('additionalProperties' in t.inputSchema) || t.inputSchema.additionalProperties === false);
  }
  for (const n of ['board_tasks', 'memory_context', 'board_event', 'board_reply', 'memory_write', 'memory_supersede']) assert.ok(list.result.tools.some(t => t.name === n), n);
});

test('HTTP handler: tools/call returns the same compact text as the plain function', async () => {
  const db = fixture();
  const r = await httpRpc(db, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'board_tasks', arguments: { stage: 'waiting' } } });
  assert.equal(r.result.isError, undefined);
  assert.match(r.result.content[0].text, /^1 tasks\nwaiting · Other · Fix the sidebar · you · 2026-12-01 · t1/);
  const bad = await httpRpc(db, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'board_query', arguments: { sql: 'DELETE FROM tasks' } } });
  assert.equal(bad.result.isError, true);
  assert.match(bad.result.content[0].text, /only SELECT/);
  const invalid = await httpRpc(db, { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'board_task', arguments: {} } });
  assert.equal(invalid.result.isError, true, 'zod rejects a missing required argument before the handler');
  assert.match(invalid.result.content[0].text, /Input validation error/);
});

test('HTTP handler: the board skills are served over MCP', async () => {
  const { SkillsExtension, memorySkillFiles } = await import('@modelcontextprotocol/server/ext/skills');
  const skills = await SkillsExtension.load(memorySkillFiles({ 'board-use/SKILL.md': '---\nname: board-use\ndescription: How to work the board.\n---\n# Working the board\n' }));
  const r = await httpRpc(fixture(), { jsonrpc: '2.0', id: 9, method: 'skills/list', params: {} }, { skills });
  assert.equal(r.result.skills[0].uri, 'skill://board-use/SKILL.md');
  assert.equal(r.result.skills[0].frontmatter.name, 'board-use');
});

test('board_tasks and board_task: filters by stage and owner, and one task in full', () => {
  const db = fixture();
  const all = call(db, 'board_tasks');
  assert.match(all.text, /^1 tasks\n/);
  assert.match(all.text, /waiting · Other · Fix the sidebar · you · 2026-12-01 · t1/);
  assert.match(call(db, 'board_tasks', { stage: 'waiting' }).text, /Fix the sidebar/);
  assert.match(call(db, 'board_tasks', { owner: 'chief' }).text, /^0 tasks/);
  const one = call(db, 'board_task', { id: 't1' }).data;
  assert.equal(one.title, 'Fix the sidebar');
  assert.equal(one.events[0].facts, 'Sidebar width changed');
  assert.equal(call(db, 'board_task', { id: 'nope' }).isError, true);
});

test('board_search, board_events, board_streams and board_query read the store', () => {
  const db = fixture();
  assert.match(call(db, 'board_search', { query: 'sidebar' }).text, /events \(1\):[\s\S]*width changed/);
  assert.match(call(db, 'board_events', { kind: 'note' }).text, /1 events[\s\S]*Sidebar width changed/);
  assert.match(call(db, 'board_streams').text, /other · active · 1 tasks/);
  assert.equal(call(db, 'board_query', { sql: 'SELECT COUNT(*) AS n FROM tasks' }).data[0].n, 1);
  const bad = call(db, 'board_query', { sql: "DELETE FROM tasks" });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /only SELECT/);
});

test('memory: search finds it, context maps the areas, superseded rows stay findable', () => {
  const db = fixture();
  db.prepare("INSERT INTO memory (kind, scope, text, tags, status, superseded_by, valid_from, valid_to, created_at) VALUES ('learning', 'global', 'Stop using embeddings for small logs', 'search', 'superseded', 1, '2026-11-01', '2026-12-01', '2026-12-01T13:00:00.000Z')").run();
  const found = call(db, 'memory_search', { query: 'embeddings' }).text;
  assert.match(found, /2 memories/);
  assert.match(found, /\[superseded since 2026-12-01\]/);
  const ctx = call(db, 'memory_context').text;
  assert.match(ctx, /areas: global 1/);
  assert.match(ctx, /Use FTS5 before embeddings/);
});

test('write tools: board_event appends to the ledger and the store; board_reply writes the card thread', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-mcp-files-')), sessions = join(dir, 'sessions');
  mkdirSync(join(sessions, '2026-12-02', 'decisions', 'auto-1'), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({
    version: 1, streams: [{ id: 'other', group: 'Personal', name: 'Other' }],
    cards: [{ id: 'hand-1', stream: 'other', col: 'waiting', status: 'Awaiting you', title: 'Hand card', updatedAt: '2026-12-01T10:00:00.000Z', drawer: { changed: 'x' } }],
  }));
  writeFileSync(join(dir, 'events.jsonl'), '');
  writeFileSync(join(dir, 'replies.json'), JSON.stringify({ version: 1, replies: {} }));
  const db = fixture();
  const deps = { db, dir, sessions };
  const ev = callTool(deps, 'board_event', { card: 'hand-1', kind: 'note', facts: 'Did a thing', stream: 'other' });
  assert.match(ev.content[0].text, /event \d+ added/);
  assert.equal(readFileSync(join(dir, 'events.jsonl'), 'utf8').trim().split('\n').length, 1, 'one event line');
  assert.equal(db.prepare("SELECT stream_id FROM events WHERE facts = 'Did a thing'").get().stream_id, 'other');
  assert.equal(callTool(deps, 'board_event', { card: 'hand-1', kind: 'nope', facts: 'x' }).isError, true);

  assert.match(callTool(deps, 'board_reply', { id: 'hand-1', text: '**Done.** Handled.' }).content[0].text, /board\.json/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'board.json'), 'utf8')).cards[0].comments.length, 1);
  assert.match(callTool(deps, 'board_reply', { id: 'decision:2026-12-02/auto-1', text: '**Done.** Handled.' }).content[0].text, /replies\.json/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'replies.json'), 'utf8')).replies['decision:2026-12-02/auto-1'].length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM replies').get().n, 2);
  assert.equal(callTool(deps, 'board_reply', { id: 'nope', text: 'x' }).isError, true);
});

test('memory write and supersede: the old row is closed, not deleted, and both stay findable', () => {
  const db = fixture();
  const w = call(db, 'memory_write', { kind: 'preference', text: 'Use the board for memory', tags: 'board' });
  assert.match(w.text, /memory 2 saved/);
  const s = call(db, 'memory_supersede', { id: 2, text: 'Use SQLite for memory, the board for the view', source: 'user correction' });
  assert.match(s.text, /memory 2 superseded by 3/);
  const old = db.prepare('SELECT status, valid_to, superseded_by FROM memory WHERE id = 2').get();
  assert.equal(old.status, 'superseded'); assert.ok(old.valid_to); assert.equal(old.superseded_by, 3);
  assert.match(call(db, 'memory_search', { query: 'memory' }).text, /superseded/);
  assert.equal(call(db, 'memory_write', { kind: 'nope', text: 'x' }).isError, true);
  assert.equal(call(db, 'memory_supersede', { id: 999, text: 'x' }).isError, true);
});

test('stdio: the real process answers initialize and tools/list over stdin/stdout', async () => {
  const db = fixture(), file = join(mkdtempSync(join(tmpdir(), 'board-mcp-')), 'board.db');
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`); db.close();
  const child = spawn(process.execPath, [new URL('../bin/mcp.mjs', import.meta.url).pathname, '--db', file], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', d => lines.push(...d.split('\n').filter(Boolean)));
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
  const deadline = Date.now() + 5000;
  while (lines.length < 2 && Date.now() < deadline) await new Promise(r => setTimeout(r, 25));
  child.stdin.end(); child.kill();
  const [init, list] = lines.map(l => JSON.parse(l));
  assert.equal(init.result.serverInfo.name, 'board');
  assert.equal(list.result.tools.length, TOOLS.length);
});
