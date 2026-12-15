#!/usr/bin/env node
// Dry run of the board-model migration (schema, item kinds, item keys) on a COPY of a database: node bin/model-dryrun.mjs [--db board.db] [--json]
// The source is only read (VACUUM INTO a temp file); the copy is migrated, counted and deleted. Nothing is written to the source or to any mirror folder.
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openDb } from '../lib/db.mjs';

const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const src = resolve(flag('db', process.env.BOARD_DB || join(process.env.BOARD_DIR || resolve('.'), 'board.db')));
const tmp = mkdtempSync(join(tmpdir(), 'board-model-dryrun-')), copy = join(tmp, 'board.db');
try {
  const s = new DatabaseSync(src, { readOnly: true });
  try { s.exec(`VACUUM INTO '${copy.replace(/'/g, "''")}'`); } finally { s.close(); }
  const count = (db, sql) => db.prepare(sql).all();
  const before = new DatabaseSync(copy);
  const had = new Set(before.prepare('PRAGMA table_info(tasks)').all().map(c => c.name));
  const pre = { tasks: count(before, 'SELECT COUNT(*) n FROM tasks')[0].n, open: count(before, 'SELECT COUNT(*) n FROM tasks WHERE archived_at IS NULL')[0].n, efforts: count(before, 'SELECT COUNT(*) n FROM efforts')[0].n, events: count(before, 'SELECT COUNT(*) n FROM events')[0].n, hadItemKind: had.has('item_kind') };
  before.close();
  const db = openDb(copy);
  const post = {
    tasks: count(db, 'SELECT COUNT(*) n FROM tasks')[0].n, open: count(db, 'SELECT COUNT(*) n FROM tasks WHERE archived_at IS NULL')[0].n,
    efforts: count(db, 'SELECT COUNT(*) n FROM efforts')[0].n, events: count(db, 'SELECT COUNT(*) n FROM events')[0].n,
    efforts_by_state: Object.fromEntries(count(db, 'SELECT state, COUNT(*) n FROM efforts GROUP BY 1').map(r => [r.state, r.n])),
    items_by_kind: Object.fromEntries(count(db, 'SELECT item_kind k, COUNT(*) n FROM tasks GROUP BY 1').map(r => [r.k, r.n])),
    open_items_by_kind: Object.fromEntries(count(db, 'SELECT item_kind k, COUNT(*) n FROM tasks WHERE archived_at IS NULL GROUP BY 1').map(r => [r.k, r.n])),
    without_kind: count(db, 'SELECT COUNT(*) n FROM tasks WHERE item_kind IS NULL')[0].n,
    keys_by_kind: Object.fromEntries(count(db, 'SELECT kind, COUNT(*) n FROM item_keys GROUP BY 1').map(r => [r.kind, r.n])),
    items_without_keys: count(db, 'SELECT COUNT(*) n FROM tasks t WHERE NOT EXISTS (SELECT 1 FROM item_keys k WHERE k.item_id = t.id)')[0].n,
    // Exact key matches between open items of different efforts: what findMatches will warn about.
    cross_effort_key_pairs: count(db, `SELECT COUNT(*) n FROM (SELECT DISTINCT a.item_id x, b.item_id y FROM item_keys a JOIN item_keys b ON a.kind = b.kind AND a.key = b.key AND a.item_id < b.item_id
      JOIN tasks ta ON ta.id = a.item_id JOIN tasks tb ON tb.id = b.item_id
      WHERE a.kind IN ('pr', 'ticket', 'folder') AND ta.archived_at IS NULL AND tb.archived_at IS NULL AND ta.effort_id IS NOT tb.effort_id)`)[0].n,
  };
  db.close();
  console.log(JSON.stringify({ source: src, note: 'dry run on a copy; the source is unchanged', before: pre, after: post }, null, 2));
} finally { rmSync(tmp, { recursive: true, force: true }); }
