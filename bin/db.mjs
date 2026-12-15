#!/usr/bin/env node
// The board's SQLite store from the command line: init, import, export, query, search, stats.
//   node bin/db.mjs import [--prune] [--db board.db] [--dir ~/notes/board] [--streams ~/notes/memory/streams] [--sessions ~/notes/sessions]   (the one-time tool: fills the store FROM the files; the running board never does this)
//   node bin/db.mjs adopt [--db board.db] [--dir ~/notes/board] [--sessions ~/notes/sessions]   (the move to "the database is the source": envelope, decision folders, mirrors marked out of date; safe to run again)
//   node bin/db.mjs streams-ingest [--force] [--streams ~/notes/memory/streams] [--db board.db]   (take the stream files whose hash changed into the database; prints what changed and any warning. The server does this on start and when a file changes; this is the same pass by hand)
//   node bin/db.mjs mirrors on|off|status|flush [--db board.db] [--dir ~/notes/board]   (the read-only file copies: switch them, see what is out of date, write them now)
//   node bin/db.mjs put-card --file card.json [--db board.db] [--dir ~/notes/board]   (store a hand card in the database; board.json follows)
//   node bin/db.mjs export [--db board.db] [--dir ~/notes/board] [--shadow]   (writes every mirror once: board.json, cards/, inbox/, replies.json, archive.json, events.jsonl, decision folders; --shadow includes the Linear shadow events)
//   node bin/db.mjs shadow-report [--db board.db]   (shadow events by kind, and the joined / unjoined split)
//   node bin/db.mjs notifications-report [--db board.db]   (notification latency: count, median and max by caught_by, and firespotter#88156)
//   node bin/db.mjs query "SELECT stage_id, COUNT(*) n FROM tasks GROUP BY 1 ORDER BY n DESC" [--db board.db]
//   node bin/db.mjs search "readme" [--db board.db]
//   node bin/db.mjs stats [--db board.db]
//   node bin/db.mjs calls [--tool x] [--since ISO] [--source mcp|script] [--limit n] [--db board.db]   (the call log: what agents called, newest first)
//   node bin/db.mjs ops [--effort id] [--item id] [--actor name] [--limit n] [--db board.db]   (the audit trail: every operation with who, what and why, newest first)
//   node bin/db.mjs memory-import [--memory ~/notes/memory] [--db board.db]   (one memory row per note; a changed note supersedes the old row)
//   node bin/db.mjs canonicalize [--db board.db]   (one id per effort: old stream ids become their canonical id; safe to run again)
//   node bin/db.mjs branches-import --file branches.json [--db board.db]   (upsert the branch ledger; a stage change writes one branch_stage event)
// Query and search open the file read-only: nothing here can change the board.
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { existsSync, readFileSync } from 'node:fs';
import { openDb, openReadOnly, runQuery, searchEvents, searchTasks, stats } from '../lib/db.mjs';
import { importMemory } from '../lib/memoryimport.mjs';
import { importBoard } from '../lib/importer.mjs';
import { deriveItems } from '../lib/items.mjs';
import { exportBoard } from '../lib/exporter.mjs';
import { adoptMirrors } from '../lib/adopt.mjs';
import { ingestStreamFiles } from '../lib/streamingest.mjs';
import { flushMirrors, mirrorsOn, setMirrors } from '../lib/mirrors.mjs';
import { upsertTask } from '../lib/storewrites.mjs';
import { validateAgainst } from '../lib/validate.mjs';
import { canonicalizeStore } from '../lib/canonical.mjs';
import { importBranches } from '../lib/branches.mjs';
import { shadowStats } from '../lib/linearshadow.mjs';
import { notificationReport } from '../lib/notification-log.mjs';
import { listCalls } from '../lib/calllog.mjs';
import { listOps } from '../lib/ops.mjs';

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
  try { console.log(JSON.stringify({ db: dbFile, dir, ...exportBoard(db, { dir, shadow: args.includes('--shadow') }) }, null, 2)); } finally { db.close(); }
} else if (cmd === 'adopt') {
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile + ' (run import first)'); process.exit(1); }
  const dir = resolve(flag('dir', process.env.BOARD_DIR || resolve('.')));
  const db = openDb(dbFile);
  try {
    const r = adoptMirrors(db, { dir, sessionsDir: resolve(flag('sessions', process.env.BOARD_SESSIONS || join(HOME, 'notes', 'sessions'))) });
    const f = flushMirrors(db, { dir });
    console.log(JSON.stringify({ db: dbFile, dir, ...r, mirrors: { on: mirrorsOn(db), written: f.written.length, failed: f.failed } }, null, 2));
  } finally { db.close(); }
} else if (cmd === 'streams-ingest') {
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile + ' (run import first)'); process.exit(1); }
  const db = openDb(dbFile);
  try {
    const r = ingestStreamFiles(db, { streamsDir: resolve(flag('streams', process.env.BOARD_STREAMS || join(HOME, 'notes', 'memory', 'streams'))), force: args.includes('--force') });
    console.log(JSON.stringify({ db: dbFile, changed: r.changed, unchanged: r.unchanged, efforts: r.efforts, warnings: r.warnings }, null, 2));
  } finally { db.close(); }
} else if (cmd === 'mirrors') {
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile); process.exit(1); }
  const dir = resolve(flag('dir', process.env.BOARD_DIR || resolve('.')));
  const db = openDb(dbFile);
  try {
    const sub = pos[0] || 'status';
    if (sub === 'on' || sub === 'off') setMirrors(db, sub === 'on');
    else if (sub === 'flush') { const f = flushMirrors(db, { dir, verify: true }); console.log(JSON.stringify({ written: f.written, failed: f.failed }, null, 2)); }
    else if (sub !== 'status') { console.error('usage: mirrors on|off|status|flush'); process.exit(1); }
    console.log(JSON.stringify({ on: mirrorsOn(db), outOfDate: db.prepare('SELECT kind, n FROM mirror_dirty ORDER BY kind').all() }, null, 2));
  } finally { db.close(); }
} else if (cmd === 'put-card') {
  const file = resolve(flag('file', ''));
  if (!flag('file', '') || !existsSync(file)) { console.error('put-card needs --file <card.json>'); process.exit(1); }
  let card; try { card = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { console.error('the card is not valid JSON: ' + e.message); process.exit(1); }
  const errs = validateAgainst(card, 'card'); if (errs.length) { console.error('card not stored: ' + errs[0]); process.exit(1); }
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile); process.exit(1); }
  const dir = resolve(flag('dir', process.env.BOARD_DIR || resolve('.')));
  const db = openDb(dbFile);
  try { upsertTask(db, card, { source: 'board.json' }); flushMirrors(db, { dir }); console.log(`card ${card.id} stored`); } finally { db.close(); }
} else if (cmd === 'shadow-report') {
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile + ' (run import first)'); process.exit(1); }
  const db = openReadOnly(dbFile);
  try { console.log(JSON.stringify({ db: dbFile, ...shadowStats(db) }, null, 2)); } finally { db.close(); }
} else if (cmd === 'notifications-report') {
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile + ' (run import first)'); process.exit(1); }
  const db = openReadOnly(dbFile);
  try { console.log(JSON.stringify({ db: dbFile, ...notificationReport(db) }, null, 2)); } finally { db.close(); }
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
} else if (cmd === 'branches-import') {
  const file = resolve(flag('file', ''));
  if (!flag('file', '') || !existsSync(file)) { console.error('branches-import needs --file <branches.json>'); process.exit(1); }
  let rows; try { rows = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { console.error('the ledger is not valid JSON: ' + e.message); process.exit(1); }
  if (!Array.isArray(rows)) { console.error('the ledger must be a JSON array of branch rows'); process.exit(1); }
  const db = openDb(dbFile);
  try {
    const counts = importBranches(db, rows);
    const items = deriveItems(db);
    console.log(JSON.stringify({ db: dbFile, file, ...counts, branches: db.prepare('SELECT COUNT(*) AS n FROM branches').get().n, items }, null, 2));
  } finally { db.close(); }
} else if (cmd === 'calls') {
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile); process.exit(1); }
  const db = openReadOnly(dbFile);
  try { console.table(listCalls(db, { tool: flag('tool', null), since: flag('since', null), source: flag('source', null), limit: Number(flag('limit', 50)) })); }
  catch (e) { console.error(/no such table/.test(e.message) ? 'no call log yet: the database has not been opened by a board that logs calls' : e.message); process.exitCode = 1; }
  finally { db.close(); }
} else if (cmd === 'ops') {
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile); process.exit(1); }
  const db = openReadOnly(dbFile);
  try { console.table(listOps(db, { effort: flag('effort', null), item: flag('item', null), actor: flag('actor', null), limit: Number(flag('limit', 50)) }).map(({ seq, at, actor, actorKind, op, reason, facts, undone }) => ({ seq, at, actor, actorKind, op, reason, facts, undone }))); }
  catch (e) { console.error(/no such column/.test(e.message) ? 'no audit trail yet: the database has not been opened by a board that records operations' : e.message); process.exitCode = 1; }
  finally { db.close(); }
} else if (cmd === 'stats') {
  if (!existsSync(dbFile)) { console.error('no database at ' + dbFile); process.exit(1); }
  const db = openReadOnly(dbFile);
  console.log(JSON.stringify({ db: dbFile, ...stats(db) }, null, 2));
  db.close();
} else { console.error('unknown command: ' + cmd); process.exit(1); }
