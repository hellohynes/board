import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { setMirrors } from '../lib/mirrors.mjs';
import { sweepPrs } from '../lib/prsweep.mjs';

// A store with a card file (key DDT-5), a hand card (key DDT-77) and a stream. Mirrors are off, so nothing the sweep writes can reach a file:
// whatever the sweep did has to be in the database.
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'board-sweep-store-')), streamsDir = join(dir, 'streams'), sessions = join(dir, 'sessions');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  const card = (id, o = {}) => ({ id, stream: 'e', col: 'review', status: 'Awaiting review', title: `Card ${id}`, updatedAt: '2026-12-10T08:00:00.000Z', drawer: { changed: 'x' }, ...o });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T08:00:00.000Z', streams: [{ id: 'e', slug: 'e', group: 'Dialpad', name: 'E' }], cards: [card('hand-1', { ref: 'DDT-77' })] }));
  writeFileSync(join(dir, 'cards', 'dm-main.json'), JSON.stringify(card('dm-main', { ref: 'DDT-5', need: 'Brad to review', line: 'The card file line', prs: [{ n: 99, repo: 'o/r', state: 'open' }] })));
  writeFileSync(join(streamsDir, 'e.md'), '---\ntype: stream\nname: e\nstatus: active\nnext: go\n---\n\n## Now\n');
  const file = join(dir, 'board.db'), db = openDb(file);
  importBoard(db, { dir, streamsDir, sessionsDir: sessions });
  setMirrors(db, false);
  return { dir, streamsDir, file, db };
}
const open = (n, title, extra = {}) => ({ repo: 'o/r', number: n, state: 'open', title, headRefName: `b${n}`, url: `u${n}`, reviewDecision: '', isDraft: false, updatedAt: '2026-12-11T08:00:00Z', checks: { pass: 1, fail: 0, pending: 0 }, ...extra });
const PRS = [open(12, 'A new thing'), open(11, 'DDT-5 joins the card file'), open(13, 'DDT-77 joins the hand card')];
const listPrs = async () => ({ prs: PRS, errors: [] });

test('the sweep stores a new card, an attached PR and a link in the database, and a repeat adds nothing', async () => {
  const { dir, streamsDir, file, db } = setup();
  const first = await sweepPrs({ dir, streamsDir, db, listPrs });
  db.close();

  const re = openDb(file); // a fresh connection: what a restart would see
  let seen;
  try {
    const second = await sweepPrs({ dir, streamsDir, db: re, listPrs });
    seen = {
      created: [first.created, second.created],
      newCard: !!re.prepare("SELECT 1 FROM tasks WHERE id = 'pr-o-r-12'").get(),
      cardFilePrs: re.prepare("SELECT n FROM prs WHERE task_id = 'dm-main' ORDER BY n").all().map(r => r.n),
      events: re.prepare("SELECT task_id, refs FROM events WHERE kind = 'pr' ORDER BY task_id").all().map(r => [r.task_id, JSON.parse(r.refs).pr]),
      attachedKeeps: (({ need, line, ref }) => ({ need, line, ref }))(JSON.parse(re.prepare("SELECT data FROM tasks WHERE id = 'dm-main'").get().data)),
    };
  } finally { re.close(); }
  assert.deepEqual(seen, { created: [3, 0], newCard: true, cardFilePrs: [11, 99], events: [['dm-main', 'o/r#11'], ['hand-1', 'o/r#13'], ['pr-o-r-12', 'o/r#12']], attachedKeeps: { need: 'Brad to review', line: 'The card file line', ref: 'DDT-5' } });
  assert.ok(!existsSync(join(dir, 'events.jsonl')), 'no file ledger was started');
  assert.deepEqual(readdirSync(join(dir, 'cards')), ['dm-main.json'], 'no card file was written');
});

test('a card that exists only as an old copy in cards/ is made from GitHub, never imported, and the mirror replaces the copy', async () => {
  const { dir, streamsDir, file, db } = setup();
  writeFileSync(join(dir, 'cards', 'pr-o-r-12.json'), JSON.stringify({ id: 'pr-o-r-12', stream: 'e', col: 'review', status: 'Awaiting review', title: 'STALE copy', updatedAt: '2026-11-01T08:00:00.000Z', prs: [{ n: 12, repo: 'o/r', state: 'open' }], drawer: { changed: 'old' } }));
  setMirrors(db, true);
  const logged = [];
  try {
    await sweepPrs({ dir, streamsDir, db, listPrs, log: (...a) => logged.push(a.join(' ')) });
    assert.equal(db.prepare("SELECT title FROM tasks WHERE id = 'pr-o-r-12'").get().title, 'A new thing', 'the title is GitHub\'s, not the copy\'s');
    assert.ok(logged.some(l => /exists only as a file/.test(l)), 'the file-only copy is named in the log');
    assert.equal(JSON.parse(readFileSync(join(dir, 'cards', 'pr-o-r-12.json'), 'utf8')).title, 'A new thing', 'the copy now follows the store');
  } finally { db.close(); }
});

// A card and its event commit together or not at all. The trigger makes one write of the pair fail; the other write must not survive it,
// and the other items in the same sweep still go through.
const refuse = (db, table, id, col) => db.exec(`CREATE TRIGGER refuse_${table} BEFORE INSERT ON ${table} WHEN NEW.${col} = '${id}' BEGIN SELECT RAISE(ABORT, 'refused'); END`);

test('a pr event that cannot be written leaves its new card unwritten, and the rest of the sweep goes through', async () => {
  const { dir, streamsDir, db } = setup();
  refuse(db, 'events', 'pr-o-r-12', 'task_id');
  try {
    const r = await sweepPrs({ dir, streamsDir, db, listPrs, log: () => {} });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tasks WHERE id = 'pr-o-r-12'").get().n, 0, 'no card without its event');
    assert.equal(r.created, 2, 'the attach and the link still went through');
  } finally { db.close(); }
});

test('a card that cannot be written leaves no pr event naming it, and the rest of the sweep goes through', async () => {
  const { dir, streamsDir, db } = setup();
  refuse(db, 'tasks', 'pr-o-r-12', 'id');
  try {
    const r = await sweepPrs({ dir, streamsDir, db, listPrs, log: () => {} });
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'pr' AND task_id = 'pr-o-r-12'").get().n, 0, 'no event without its card');
    assert.equal(r.created, 2, 'the attach and the link still went through');
  } finally { db.close(); }
});

test('a mirror that cannot be written after the sweep is logged, not dropped', async () => {
  const { dir, streamsDir, db } = setup();
  rmSync(join(dir, 'cards'), { recursive: true }); writeFileSync(join(dir, 'cards'), 'not a folder'); // every card copy now fails
  setMirrors(db, true);
  const logged = [];
  try {
    await sweepPrs({ dir, streamsDir, db, listPrs, log: (...a) => logged.push(a.join(' ')) });
    assert.ok(logged.some(l => /mirror .* not written/.test(l)), `a failed mirror is named in the log: ${JSON.stringify(logged)}`);
  } finally { db.close(); }
});
