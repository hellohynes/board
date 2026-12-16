import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { startBoard } from '../server.mjs';

// The query tool's word check lets "WITH x AS (...) DELETE ..." through, so read-only has to come from the connection itself.
const SNEAKY = 'WITH x AS (SELECT 1) DELETE FROM tasks';
const seed = file => {
  const db = openDb(file);
  db.prepare("INSERT INTO streams (id, name, status, next) VALUES ('s', 'S', 'active', 'go')").run();
  db.prepare("INSERT INTO tasks (id, stream_id, stage_id, title, status, owner, updated_at) VALUES ('t1', 's', 'waiting', 'Keep me', 'Awaiting you', 'you', '2026-12-01T10:00:00.000Z')").run();
  return db;
};
const tasksLeft = file => { const db = openDb(file); try { return db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n; } finally { db.close(); } };

function rpc(port, message) {
  return new Promise((ok, no) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } },
      res => { let body = ''; res.setEncoding('utf8'); res.on('data', c => { body += c; }); res.on('end', () => { const line = body.split('\n').filter(l => l.startsWith('data: ')).pop(); ok(JSON.parse(line ? line.slice(6) : body)); }); });
    req.on('error', no); req.end(JSON.stringify(message));
  });
}
const toolCall = (name, args, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });

test('HTTP MCP in store mode: board_query cannot write, and the call is still logged', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-mcp-ro-')), file = join(dir, 'board.db');
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [], cards: [] }));
  seed(file).close();
  const board = await startBoard({ port: 0, dir, db: file, store: 'sqlite', sessions: join(dir, 'sessions'), noBuild: true, noDerive: true, noScribe: true });
  try {
    const r = await rpc(board.port, toolCall('board_query', { sql: SNEAKY }));
    assert.equal(r.result.isError, true, 'the write is refused');
    assert.match(r.result.content[0].text, /readonly|read-only|attempt to write/i);
    assert.equal(tasksLeft(file), 1, 'the card is still there');
    const calls = await rpc(board.port, toolCall('board_calls', { tool: 'board_query' }, 2));
    assert.match(calls.result.content[0].text, /board_query/, 'the call log is written through the writer');
  } finally { await board.close(); }
});

test('stdio MCP: board_query cannot write either', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-mcp-ro-')), file = join(dir, 'board.db');
  seed(file).close();
  const child = spawn(process.execPath, [new URL('../bin/mcp.mjs', import.meta.url).pathname, '--db', file], { stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', d => lines.push(...d.split('\n').filter(Boolean)));
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }) + '\n');
  child.stdin.write(JSON.stringify(toolCall('board_query', { sql: SNEAKY }, 2)) + '\n');
  const deadline = Date.now() + 5000;
  while (lines.length < 2 && Date.now() < deadline) await new Promise(r => setTimeout(r, 25));
  child.stdin.end(); child.kill();
  const reply = lines.map(l => JSON.parse(l)).find(m => m.id === 2);
  assert.equal(reply.result.isError, true);
  assert.equal(tasksLeft(file), 1);
});
