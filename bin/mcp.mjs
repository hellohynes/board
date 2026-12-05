#!/usr/bin/env node
// The board MCP server on stdio: one JSON-RPC message per line in, one per line out.
//   node bin/mcp.mjs [--db board.db] [--dir ~/notes/board] [--sessions ~/notes/sessions]
// Reads use a read-only connection; the write tools (board_event, board_reply, memory_write, memory_supersede) use their own.
// Register it with any MCP client, e.g. Claude Code: claude mcp add board -- node ~/notes/board/bin/mcp.mjs
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { openDb, openReadOnly } from '../lib/db.mjs';
import { createMcpServer } from '../lib/mcp.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const dbFile = resolve(flag('db', process.env.BOARD_DB || resolve(process.cwd(), 'board.db')));
const dir = resolve(flag('dir', process.env.BOARD_DIR || process.cwd()));
const sessions = resolve(flag('sessions', process.env.BOARD_SESSIONS || resolve(homedir(), 'notes', 'sessions')));
if (!existsSync(dbFile)) { console.error('no database at ' + dbFile + ' (run: node bin/db.mjs import)'); process.exit(1); }

const rw = openDb(dbFile), db = openReadOnly(dbFile);
const server = createMcpServer({ db, rw, dir, sessions, version: '0.2.0' });
// A reader that closes the pipe early (a shell `head`, a client that quits) ends the server quietly instead of crashing it.
process.stdout.on('error', e => { if (e.code === 'EPIPE') process.exit(0); throw e; });
const rl = createInterface({ input: process.stdin, terminal: false });
rl.on('line', line => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n'); return; }
  const res = server.handle(msg);
  if (res) process.stdout.write(JSON.stringify(res) + '\n');
});
rl.on('close', () => { db.close(); rw.close(); });
