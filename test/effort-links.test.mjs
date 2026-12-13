import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { scanWorktrees } from '../lib/sweeper.mjs';
import { readSpawnSettings, saveSpawnSettings } from '../lib/spawnsettings.mjs';
import { makeRepo, NO_PROCS, NO_TERMINALS } from './sweeper-helpers.mjs';

// The rule: an effort link is written only by start_effort (an agent) or Joshua (the page). The sweeper may name a suggested effort and never stores it.
let r, db;
before(() => {
  r = makeRepo('board-links-'); db = openDb(join(r.base, 'board.db'));
  for (const id of ['alpha', 'beta']) db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source) VALUES (?, NULL, ?, '2026-12-13', 'test')").run(id, `Effort ${id}`);
});
after(() => { db.close(); r.done(); });

const scan = () => scanWorktrees({ db, repos: [r.primary], only: true, gh: false, hc: NO_TERMINALS, procs: NO_PROCS });
const find = (s, branch) => s.items.find(i => i.branch === branch);
// Every table that holds or follows an effort link, plus the event log and the job queue: a scan must leave all of it as it found it.
const TABLES = ['effort_worktrees', 'efforts', 'effort_aliases', 'effort_streams', 'tasks', 'agents', 'agent_runs', 'events', 'jobs', 'branches', 'prs'];
const snapshot = () => JSON.stringify(TABLES.map(t => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));

test('a scan, run twice, changes no row in any effort-link table and writes no event, even for rows it can suggest an effort for', async () => {
  const stored = r.worktree('stored-one'), ticket = r.worktree('feat/ZZQ-91-thing'), orphan = r.worktree('nobody-owns-this');
  db.prepare("INSERT INTO effort_worktrees (effort_id, path, branch, terminal, created_at) VALUES ('beta', ?, ?, 't1', '2026-12-13')").run(stored.dir, stored.branch);
  db.prepare("INSERT INTO tasks (id, effort_id, title, updated_at, data) VALUES ('c-zzq91', 'alpha', 'Fix ZZQ-91', '2026-12-13', '{}')").run();
  const before = snapshot();
  const first = await scan(), second = await scan();
  assert.equal(snapshot(), before, 'no row changed in any link table, and no event was written');
  assert.equal(JSON.stringify(first.items.map(i => i.link)), JSON.stringify(second.items.map(i => i.link)));
  // the suggestion is shown as a suggestion, and only the stored link is "stored"
  const s = find(first, ticket.branch).link;
  assert.deepEqual([s.state, s.suggested, s.efforts[0].id, s.efforts[0].source], ['linked', true, 'alpha', 'suggested']);
  const l = find(first, stored.branch).link;
  assert.deepEqual([l.state, l.suggested, l.efforts[0].id, l.efforts[0].source], ['linked', false, 'beta', 'stored']);
  assert.deepEqual([find(first, orphan.branch).link.state, find(first, orphan.branch).link.suggested], ['orphaned', false]);
  assert.equal(first.counts.suggested >= 1 && first.counts.linked >= 1, true);
});

test('a stored link plus a name match on another effort is a conflict, and the stored one is still marked stored', async () => {
  const w = r.worktree('feat/ZZQ-92-both');
  db.prepare("INSERT INTO effort_worktrees (effort_id, path, branch, terminal, created_at) VALUES ('beta', ?, ?, 't1', '2026-12-13')").run(w.dir, w.branch);
  db.prepare("INSERT INTO tasks (id, effort_id, title, updated_at, data) VALUES ('c-zzq92', 'alpha', 'Work on ZZQ-92', '2026-12-13', '{}')").run();
  const l = find(await scan(), w.branch).link;
  assert.equal(l.state, 'conflict'); assert.equal(l.suggested, false);
  assert.deepEqual(Object.fromEntries(l.efforts.map(e => [e.id, e.source])), { beta: 'stored', alpha: 'suggested' });
});

test('the worktree folder resolves from the env first, then the setting, then ~/.board/worktrees', () => {
  const home = '/home/someone', env = v => (v === undefined ? {} : { BOARD_WORKTREES: v });
  const root = (e, saved) => { const d = openDb(':memory:'); if (saved) assert.ok(saveSpawnSettings(d, { worktree_root: saved }, { env: {}, home }).settings); const s = readSpawnSettings(d, { env: e, home }); d.close(); return [s.worktreeRoot, s.worktreeRootSource]; };
  assert.deepEqual(root(env()), ['/home/someone/.board/worktrees', 'default']);
  assert.deepEqual(root(env(), '/data/wt'), ['/data/wt', 'setting']);
  assert.deepEqual(root(env('/env/wt'), '/data/wt'), ['/env/wt', 'env']);
  assert.deepEqual(root(env('/env/wt')), ['/env/wt', 'env']);
  assert.deepEqual(root(env('   '), '/data/wt'), ['/data/wt', 'setting'], 'a blank env value is ignored');
  assert.deepEqual(root(env(), '~/mine'), ['/home/someone/mine', 'setting'], '~ expands to the home folder');
});
