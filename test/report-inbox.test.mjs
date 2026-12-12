import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { sweepReportInbox, INBOX } from '../lib/reportinbox.mjs';
import { settle, world, cleanup, restoreEnv } from './spawn-helpers.mjs';

after(() => { cleanup(); restoreEnv(); });

const T0 = new Date('2026-12-12T10:00:00.000Z');

function setup() {
  const w = world();
  w.effort('eff1');
  w.sweep = (now = T0) => sweepReportInbox(w.db, { dir: w.dir, sessions: w.sessions, now });
  w.put = (effort, name, text) => { const d = join(w.dir, INBOX, effort); mkdirSync(d, { recursive: true }); writeFileSync(join(d, name), text); return join(d, name); };
  w.reports = () => w.db.prepare('SELECT task_id, effort_id, title, verdict FROM reports ORDER BY at, rowid').all();
  w.inboxCards = () => w.db.prepare("SELECT task_id FROM decision_docs WHERE task_id LIKE '%/reportinbox-%'").all().map(r => r.task_id);
  return w;
}

test('a file in the inbox is posted as one report on its effort (partial, title from the first heading) and moved to done; a second sweep posts nothing', () => {
  const w = setup();
  w.put('eff1', 'step-5.md', 'Some preface.\n\n## Step 5 verification\n\nThe flange is cracked.\n');
  const first = w.sweep();
  assert.equal(first.posted.length, 1);
  const [r] = w.reports();
  assert.equal(r.effort_id, 'eff1'); assert.equal(r.verdict, 'partial'); assert.match(r.title, /Step 5 verification/);
  assert.equal(existsSync(join(w.dir, INBOX, 'eff1', 'step-5.md')), false);
  assert.equal(existsSync(join(w.dir, INBOX, 'eff1', 'done', 'step-5.md')), true);
  const again = w.sweep(new Date(T0.getTime() + 60000));
  assert.deepEqual(again.posted, []); assert.equal(w.reports().length, 1);
});

test('a file with no heading takes its file name as the title', () => {
  const w = setup();
  w.put('eff1', 'plain-notes.md', 'Nothing special here.');
  w.sweep();
  assert.match(w.reports()[0].title, /plain-notes/);
});

test('a file whose first line is `MCP not loaded` (any case) is a fail report titled Setup failure', () => {
  const w = setup();
  w.put('eff1', 'worker-a.md', '  mcp NOT loaded  \nThe agent-board tools never showed up.\n');
  w.sweep();
  const [r] = w.reports();
  assert.equal(r.verdict, 'fail'); assert.match(r.title, /Setup failure: worker-a/);
  // the phrase later in the file is not the signal
  w.put('eff1', 'worker-b.md', 'Report\nMCP not loaded was the first thing I tried.\n');
  w.sweep();
  assert.equal(w.reports()[1].verdict, 'partial');
});

test('a move that fails does not post twice: the next sweep sees the same report and only retries the move', () => {
  const w = setup();
  const file = w.put('eff1', 'r.md', '# R\n\nbody');
  const dir = join(w.dir, INBOX, 'eff1'); mkdirSync(join(dir, 'done'), { recursive: true }); chmodSync(join(dir, 'done'), 0o500); // cannot write into done
  try {
    const a = w.sweep();
    if (a.moveFailed.length) { // (root ignores the mode; then the move simply worked and there is nothing to retry)
      assert.equal(existsSync(file), true);
      chmodSync(join(dir, 'done'), 0o700);
      const b = w.sweep(new Date(T0.getTime() + 60000));
      assert.deepEqual(b.posted, []); assert.equal(existsSync(file), false);
    }
    assert.equal(w.reports().length, 1);
  } finally { chmodSync(join(dir, 'done'), 0o700); }
});

test('an unknown effort leaves the file and raises ONE card, however many sweeps run; the card closes once the file can be posted', () => {
  const w = setup();
  const file = w.put('nope', 'r.md', '# R\n\nbody');
  assert.equal(w.sweep().carded.length, 1);
  assert.equal(w.sweep(new Date(T0.getTime() + 60000)).carded.length, 0);
  assert.equal(w.sweep(new Date(T0.getTime() + 120000)).carded.length, 0);
  assert.equal(w.inboxCards().length, 1); assert.equal(existsSync(file), true); assert.equal(w.reports().length, 0);
  const row = w.db.prepare('SELECT doc FROM decision_docs WHERE task_id = ?').get(w.inboxCards()[0]);
  assert.match(row.doc, /no effort nope/);
  w.effort('nope');
  const fixed = w.sweep(new Date(T0.getTime() + 180000));
  assert.equal(fixed.posted.length, 1); assert.equal(fixed.cleared.length, 1);
  assert.equal(w.reports().length, 1);
});

test('a file over 200000 characters is left in place and carded once', () => {
  const w = setup();
  const file = w.put('eff1', 'big.md', 'x'.repeat(200001));
  assert.equal(w.sweep().carded.length, 1);
  assert.equal(w.sweep(new Date(T0.getTime() + 60000)).carded.length, 0);
  assert.equal(existsSync(file), true); assert.equal(w.reports().length, 0);
  assert.match(w.db.prepare('SELECT doc FROM decision_docs WHERE task_id = ?').get(w.inboxCards()[0]).doc, /over 200000/);
});

test('a huge file is not read: it is carded as too large', () => {
  const w = setup();
  w.put('eff1', 'huge.md', 'x'.repeat(800001));
  assert.equal(w.sweep().carded.length, 1);
  assert.match(w.db.prepare('SELECT doc FROM decision_docs WHERE task_id = ?').get(w.inboxCards()[0]).doc, /too large to read/);
});

test('one bad file does not stop the others, and the sweep never throws', () => {
  const w = setup();
  w.put('nope', 'a.md', '# A\n\nx'); w.put('eff1', 'b.md', '# B\n\ny');
  mkdirSync(join(w.dir, INBOX, 'eff1', 'subdir.md')); // a directory named like a report
  const r = w.sweep();
  assert.equal(r.posted.length, 1); assert.equal(r.carded.length, 1);
  assert.deepEqual(readdirSync(join(w.dir, INBOX, 'eff1', 'done')), ['b.md']);
});

test('a board-spawned run whose result starts with `MCP not loaded` ends with a fail report titled Setup failure on its effort', async () => {
  const w = world(); w.effort('eff1'); w.hold('lead:eff1', 't100');
  const repo = w.repo('proj', 'https://github.com/dialpad/proj.git'), cwd = w.worktree(repo, 'feat-a');
  const sp = w.spawner({ mcpUrl: () => null });
  const call = task => sp.spawn({ effort: 'eff1', profile: 'worker', task, worktree: cwd, role: 'lead:eff1', address: 't100' });
  const bad = await call('FAKE:mcpnotloaded');
  assert.equal(bad.ok, true, bad.error);
  await settle(sp, w.db, bad.id);
  const reports = () => w.db.prepare('SELECT title, verdict, effort_id, body FROM reports').all();
  assert.equal(reports().length, 1);
  assert.equal(reports()[0].verdict, 'fail'); assert.equal(reports()[0].title, 'Setup failure'); assert.equal(reports()[0].effort_id, 'eff1');
  assert.match(reports()[0].body, /agent-board tools never appeared/);
  const good = await call('just work');
  await settle(sp, w.db, good.id);
  assert.equal(reports().length, 1, 'a normal run makes no report');
});
