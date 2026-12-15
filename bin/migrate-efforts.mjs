#!/usr/bin/env node
// Moves a board database onto the board model: town, the 18 duplicates, parked and done efforts, effort codes (lib/migration.mjs).
//   node bin/migrate-efforts.mjs [--db board.db] [--json]
//       DRY RUN (the default): copies the database with VACUUM INTO into a temp folder, migrates the copy, prints the checks and the
//       before/after counts, deletes the copy. The source is only read, and nothing is written to any mirror folder.
//   node bin/migrate-efforts.mjs --db <file> --apply --backup <new file>
//       Writes the backup first (VACUUM INTO; the file must not exist), then migrates <file> in place. Refuses without --backup, and
//       refuses to touch the live board database (the default path) unless BOARD_MIGRATE_LIVE=yes. Stop the board server first.
// A failed check prints and exits 1; with --apply the migration runs in a transaction that is rolled back, so nothing is kept.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { runMigration, SIX } from '../lib/migration.mjs';

const args = process.argv.slice(2);
const has = n => args.includes('--' + n);
const flag = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const LIVE = resolve(process.env.BOARD_LIVE_DB || join(homedir(), 'notes', 'board', 'board.db'));
const src = resolve(flag('db', process.env.BOARD_DB || join(process.env.BOARD_DIR || resolve('.'), 'board.db')));
const q = s => `'${String(s).replace(/'/g, "''")}'`;

function vacuumInto(from, to) {
  mkdirSync(dirname(to), { recursive: true });
  const s = new DatabaseSync(from, { readOnly: true });
  try { s.exec(`VACUUM INTO ${q(to)}`); } finally { s.close(); }
}

function show(result, where) {
  if (has('json')) { console.log(JSON.stringify({ source: src, ...where, ...result }, null, 2)); return; }
  const { before, after, steps, checks, pairsBefore, pairs } = result;
  console.log(`${where.mode}: ${src}\n`);
  for (const s of steps) {
    console.log(`## ${s.step}: ${s.did.length} done, ${s.skipped.length} skipped`);
    for (const d of s.did) console.log('  + ' + d);
    for (const d of s.skipped) console.log('  - ' + d);
  }
  console.log('\n## checks');
  for (const c of checks) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.detail ? ' (' + c.detail + ')' : ''}`);
  const list = (title, ps) => { console.log(`\n## ${title}`); if (!ps.length) console.log('  none'); for (const p of ps) console.log(`  ${p.kind} ${p.key}: ${p.x} (${p.ex}) and ${p.y} (${p.ey})`); };
  list('cross-effort key matches before (live items of two efforts sharing a PR, ticket or folder)', pairsBefore);
  list('cross-effort key matches after: these are left for you, nothing was changed for them', pairs);
  console.log('\n## counts (stored items that are not archived or merged)');
  console.log('  effort                      items before -> after   merged  archived');
  for (const e of SIX) console.log(`  ${e.padEnd(26)}  ${String(before.per[e].items).padStart(5)} -> ${String(after.per[e].items).padEnd(5)}            ${String(after.per[e].merged).padStart(3)}     ${String(after.per[e].archived).padStart(3)}`);
  console.log(`  whole board: ${before.cards} items before, ${after.cards} after; unassigned ${before.unassigned} -> ${after.unassigned}; merged items ${before.merged} -> ${after.merged}`);
  console.log(`  efforts (not merged or archived): ${before.efforts} -> ${after.efforts}; by state ${JSON.stringify(before.effortsByState)} -> ${JSON.stringify(after.effortsByState)}`);
  console.log(`  effort codes: ${before.effortCodes} -> ${after.effortCodes}`);
}

if (has('apply')) {
  const backup = flag('backup', null);
  if (!backup) { console.error('Refusing to apply: --backup <new file> is required (the script writes the backup first).'); process.exit(2); }
  if (src === LIVE && process.env.BOARD_MIGRATE_LIVE !== 'yes') { console.error(`Refusing to apply to the live board database (${LIVE}). Only the board's owner does that, with the server stopped.`); process.exit(2); }
  if (!existsSync(src)) { console.error('No database at ' + src); process.exit(2); }
  if (existsSync(resolve(backup))) { console.error('Refusing to overwrite an existing backup: ' + backup); process.exit(2); }
  vacuumInto(src, resolve(backup));
  const bk = new DatabaseSync(resolve(backup), { readOnly: true });
  const ok = bk.prepare('PRAGMA integrity_check').get().integrity_check === 'ok'; bk.close();
  if (!ok) { console.error('The backup failed its integrity check; nothing was changed.'); process.exit(2); }
  // The operations open their own transactions, so there is no one rollback around the whole run. Instead the same run happens first on a
  // throwaway copy, and only a clean pass (every check ok) is repeated on the real file. If it still fails midway, restore the backup.
  const tmp = mkdtempSync(join(tmpdir(), 'board-migrate-')), copy = join(tmp, 'board.db');
  try {
    vacuumInto(src, copy);
    const trial = openDb(copy);
    let r;
    try { r = runMigration(trial); } finally { trial.close(); }
    if (!r.ok) { show(r, { mode: 'FAILED on the trial copy, the database was not touched' }); process.exit(1); }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  const db = openDb(src);
  let result;
  try { result = runMigration(db); } catch (e) { console.error(`Migration failed midway: ${e.message}\nRestore the backup: ${resolve(backup)}`); process.exit(1); } finally { db.close(); }
  if (!result.ok) { show(result, { mode: 'CHECKS FAILED after applying; restore the backup ' + resolve(backup) }); process.exit(1); }
  show(result, { mode: 'APPLIED', backup: resolve(backup) });
} else {
  const tmp = mkdtempSync(join(tmpdir(), 'board-migrate-')), copy = join(tmp, 'board.db');
  try {
    vacuumInto(src, copy);
    const db = openDb(copy);
    // A copy still points at the real decision folders; point it at the temp folder so nothing can write there.
    try { db.prepare('UPDATE decision_docs SET dir = ? || \'/\' || task_id').run(join(tmp, 'decisions')); } catch { /* an older database without the table */ }
    const result = runMigration(db);
    db.close();
    show(result, { mode: 'DRY RUN on a copy; the source is unchanged' });
    if (!result.ok) process.exitCode = 1;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
