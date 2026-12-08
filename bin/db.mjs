#!/usr/bin/env node
// The board's SQLite store from the command line: init, import, export, query, search, stats.
//   node bin/db.mjs import [--prune] [--db board.db] [--dir ~/notes/board] [--streams ~/notes/memory/streams] [--sessions ~/notes/sessions]
//   node bin/db.mjs export [--db board.db] [--dir ~/notes/board]   (writes board.json, cards/, inbox/, replies.json, archive.json, events.jsonl)
//   node bin/db.mjs query "SELECT stage_id, COUNT(*) n FROM tasks GROUP BY 1 ORDER BY n DESC" [--db board.db]
//   node bin/db.mjs search "readme" [--db board.db]
//   node bin/db.mjs stats [--db board.db]
//   node bin/db.mjs memory-import [--memory ~/notes/memory] [--db board.db]   (one memory row per note; a changed note supersedes the old row)
//   node bin/db.mjs canonicalize [--db board.db]   (one id per effort: old stream ids become their canonical id; safe to run again)
// Query and search open the file read-only: nothing here can change the board.
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { openDb, openReadOnly, runQuery, searchEvents, searchTasks, stats } from '../lib/db.mjs';
import { importMemory } from '../lib/memoryimport.mjs';
import { importBoard } from '../lib/importer.mjs';
import { deriveItems } from '../lib/items.mjs';
import { exportBoard } from '../lib/exporter.mjs';
import { canonicalizeStore } from '../lib/canonical.mjs';

const HOME = homedir();
const args = process.argv.slice(2), cmd = args[0];
const flag = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const dbFile = resolve(flag('db', process.env.BOARD_DB || join(process.env.BOARD_DIR || resolve('.'), 'board.db')));
const pos = args.slice(1).filter((a, i, all) => !a.startsWith('--') && !(i > 0 && all[i - 1].startsWith('--')));

if (!cmd || cmd === 'help') {
  console.log('usage: node bin/db.mjs import [--prune]|export|query|search|stats [--db file] [--dir folder]');
  process.exit(0);
}
if (cmd === 'import') {
  const dir = resolve(flag('dir', process.env.BOARD_DIR || resolve('.')));
  const db = openDb(dbFile);
  const counts = importBoard(db, { dir, prune: args.includes('--prune'), streamsDir: resolve(flag('streams', process.env.BOARD_STREAMS || join(HOME, 'notes', 'memory', 'streams'))), sessionsDir: resolve(flag('sessions', process.env.BOARD_SESSIONS || join(HOME, 'notes', 'sessions'))) });
  const items = deriveItems(db);
  console.log(JSON.stringify({ db: dbFile, ...counts, items, ...stats(db) }, null, 2));
  db.close();
} else if (cmd === 'export') {
  const dir = resolve(flag('dir', process.env.BOARD_DIR || resolve('.')));
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile + ' (run import first)'); process.exit(1); }
  const db = openDb(dbFile);
  try { console.log(JSON.stringify({ db: dbFile, dir, ...exportBoard(db, { dir }) }, null, 2)); } finally { db.close(); }
} else if (cmd === 'query') {
  const sql = pos.join(' ');
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile + ' (run import first)'); process.exit(1); }
  const db = openReadOnly(dbFile);
  try { console.table(runQuery(db, sql)); } catch (e) { console.error(e.message); process.exitCode = 1; } finally { db.close(); }
} else if (cmd === 'search') {
  const q = pos.join(' ');
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile + ' (run import first)'); process.exit(1); }
  const db = openReadOnly(dbFile);
  try {
    console.log('tasks:'); console.table(searchTasks(db, q));
    console.log('events:'); console.table(searchEvents(db, q));
  } catch (e) { console.error(e.message); process.exitCode = 1; } finally { db.close(); }
} else if (cmd === 'memory-import') {
  const db = openDb(dbFile), counts = importMemory(db, resolve(flag('memory', join(HOME, 'notes', 'memory'))));
  console.log(JSON.stringify({ db: dbFile, ...counts, memory: db.prepare('SELECT COUNT(*) AS n FROM memory').get().n }, null, 2));
  db.close();
} else if (cmd === 'canonicalize') {
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile + ' (run import first)'); process.exit(1); }
  const db = openDb(dbFile);
  try { console.log(JSON.stringify({ db: dbFile, ...canonicalizeStore(db) }, null, 2)); } finally { db.close(); }
} else if (cmd === 'stats') {
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile); process.exit(1); }
  const db = openReadOnly(dbFile);
  console.log(JSON.stringify({ db: dbFile, ...stats(db) }, null, 2));
  db.close();
} else { console.error('unknown command: ' + cmd); process.exit(1); }
