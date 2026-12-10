#!/usr/bin/env node
// The board MCP server on stdio, served by the official SDK.
//   node bin/mcp.mjs [--db board.db] [--dir ~/notes/board] [--sessions ~/notes/sessions]
// Reads use a read-only connection; the write tools (board_event, board_reply, board_register, memory_write, memory_supersede) use their own.
// Register it with any MCP client, e.g. Claude Code: claude mcp add board -- node ~/notes/board/bin/mcp.mjs
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';
import { openDb, openReadOnly, storeIsSource } from '../lib/db.mjs';
import { boardMcpServer } from '../lib/mcp.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const dbFile = resolve(flag('db', process.env.BOARD_DB || resolve(process.cwd(), 'board.db')));
const dir = resolve(flag('dir', process.env.BOARD_DIR || process.cwd()));
const sessions = resolve(flag('sessions', process.env.BOARD_SESSIONS || resolve(homedir(), 'notes', 'sessions')));
if (!existsSync(dbFile)) { console.error('no database at ' + dbFile + ' (run: node bin/db.mjs import)'); process.exit(1); }

const rw = openDb(dbFile), db = openReadOnly(dbFile);
// The board skills (skills/*/SKILL.md) are served over MCP when the client supports the Skills extension.
const skills = await loadSkills(join(fileURLToPath(new URL('..', import.meta.url)), 'skills'), { onWarning: w => console.error('skills:', w.path, w.message) }).catch(e => { console.error('skills not loaded:', e.message); return null; });
let closed = false;
const closeDbs = () => { if (closed) return; closed = true; try { db.close(); } catch (e) { /* already closed */ } try { rw.close(); } catch (e) { /* already closed */ } };
// A reader that closes the pipe early (a shell `head`, a client that quits) ends the server quietly instead of crashing it.
process.stdout.on('error', e => { if (e.code === 'EPIPE') process.exit(0); throw e; });

const handle = serveStdio(() => {
  const server = boardMcpServer({ db, rw, dir, sessions, store: storeIsSource(dir), skills, version: '0.2.0' });
  server.server.onclose = closeDbs;
  return server;
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { void handle.close().finally(() => process.exit(0)); });
