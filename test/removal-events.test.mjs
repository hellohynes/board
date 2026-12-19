import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';
import { createSweeper } from '../lib/sweeper.mjs';
import { finishEffort } from '../lib/contract.mjs';
import { recordRemoval, MAINTENANCE_CARD } from '../lib/removalevent.mjs';
import { git, makeRepo, NO_PROCS, NO_TERMINALS } from './sweeper-helpers.mjs';

// The rule: every removal, by every path, writes one event saying what (path, branch, head), by which path, approved by whom. The cleanup-job path is in rules.test.mjs.
const CLI = fileURLToPath(new URL('../bin/remove-worktree.mjs', import.meta.url));
let r, boardDir, dbFile, db, n = 0;
before(() => {
  r = makeRepo('board-rm-');
  boardDir = join(r.base, 'board'); mkdirSync(boardDir); dbFile = join(boardDir, 'board.db'); // never the real board: the CLI is pointed here
  db = openDb(dbFile);
  db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source) VALUES ('ex', NULL, 'Effort ex', '2026-12-13', 'test')").run();
});
after(() => { db.close(); r.done(); });

const cli = (path, env = {}) => {
  const e = { ...process.env, BOARD_DIR: boardDir, BOARD_DB: dbFile, ...env };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete e[k];
  return spawnSync('node', [CLI, path], { encoding: 'utf8', env: e });
};
const events = () => db.prepare("SELECT actor, task_id, stream_id, refs, facts FROM events WHERE source = 'removal' ORDER BY seq").all().map(e => ({ ...e, refs: JSON.parse(e.refs) }));
const mark = () => events().length;
const short = dir => git(dir, 'rev-parse', '--short=9', 'HEAD').trim();

test('cli: a removal writes one event with what, via cli and the approver from BOARD_APPROVED_BY, on the maintenance card when nothing links it', () => {
  const w = r.worktree('cli-a'), head = short(w.dir), at = mark();
  const res = cli(w.dir, { BOARD_APPROVED_BY: 'Joshua (said so in chat)' });
  assert.equal(res.status, 0); assert.match(res.stdout, /^removed: /); assert.ok(!existsSync(w.dir));
  const ev = events().slice(at);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].task_id, MAINTENANCE_CARD); assert.equal(ev[0].stream_id, null); assert.equal(ev[0].actor, 'cli');
  assert.deepEqual([ev[0].refs.removal, ev[0].refs.via, ev[0].refs.approvedBy, ev[0].refs.outcome], ['worktree', 'cli', 'Joshua (said so in chat)', 'removed']);
  assert.deepEqual([ev[0].refs.branch, ev[0].refs.head], [w.branch, head]); assert.ok(w.dir.endsWith(ev[0].refs.path), 'the path, or its folder name when the full temp path looks like a token');
  assert.match(ev[0].facts, /cli-a.*via cli, approved by Joshua \(said so in chat\)/);
});

test('cli: the event goes on the effort whose stored worktree link names the folder', () => {
  const w = r.worktree('cli-b'), at = mark();
  db.prepare("INSERT INTO effort_worktrees (effort_id, path, branch, terminal, created_at) VALUES ('ex', ?, ?, 't1', '2026-12-13')").run(w.dir, w.branch);
  assert.equal(cli(w.dir, { BOARD_APPROVED_BY: 'chief' }).status, 0);
  const ev = events().slice(at);
  assert.equal(ev.length, 1); assert.equal(ev[0].stream_id, 'ex'); assert.equal(ev[0].task_id, null); assert.equal(ev[0].refs.scope, 'effort');
});

test('cli: a removal deletes the effort_worktrees row for that folder and leaves other efforts\' rows; a refusal keeps the row', () => {
  const gone = r.worktree('cli-row-a'), other = r.worktree('cli-row-b'), dirty = r.worktree('cli-row-c');
  const link = (w, t) => db.prepare("INSERT INTO effort_worktrees (effort_id, path, branch, terminal, created_at) VALUES ('ex', ?, ?, ?, '2026-12-13')").run(w.dir, w.branch, t);
  const rows = () => db.prepare('SELECT path FROM effort_worktrees WHERE path IN (?, ?, ?)').all(gone.dir, other.dir, dirty.dir).map(x => x.path).sort();
  link(gone, 'tr1'); link(other, 'tr2'); link(dirty, 'tr3');
  writeFileSync(join(dirty.dir, 'a.txt'), 'dirty');
  assert.equal(cli(dirty.dir, { BOARD_APPROVED_BY: 'chief' }).status, 2);
  assert.deepEqual(rows(), [gone.dir, other.dir, dirty.dir].sort(), 'a refused removal leaves every row');
  assert.equal(cli(gone.dir, { BOARD_APPROVED_BY: 'chief' }).status, 0);
  assert.deepEqual(rows(), [other.dir, dirty.dir].sort(), 'only the removed folder\'s row goes');
  assert.equal(events().at(-1).stream_id, 'ex', 'the event still lands on the effort the row named');
});

test('cli: without BOARD_APPROVED_BY the worktree is still removed, the event says unrecorded and a warning is printed', () => {
  const w = r.worktree('cli-c'), at = mark();
  const res = cli(w.dir, { BOARD_APPROVED_BY: undefined });
  assert.equal(res.status, 0); assert.ok(!existsSync(w.dir));
  assert.match(res.stderr, /BOARD_APPROVED_BY is not set/);
  assert.equal(events().slice(at)[0].refs.approvedBy, 'unrecorded');
});

test('cli: a refusal removes nothing and writes one refusal event with the reason', () => {
  const w = r.worktree('cli-d'), at = mark();
  writeFileSync(join(w.dir, 'a.txt'), 'dirty');
  const res = cli(w.dir, { BOARD_APPROVED_BY: 'chief' });
  assert.equal(res.status, 2); assert.ok(existsSync(w.dir)); assert.match(res.stderr, /refused: has uncommitted/);
  const ev = events().slice(at);
  assert.equal(ev.length, 1); assert.equal(ev[0].refs.outcome, 'refused'); assert.match(ev[0].facts, /Refused to remove worktree cli-d.*uncommitted or untracked/);
});

test('cli: a path that is not a worktree writes an error event and exits 1', () => {
  const at = mark();
  const res = cli(join(r.base, 'nowhere'), { BOARD_APPROVED_BY: 'chief' });
  assert.equal(res.status, 1); assert.match(res.stderr, /error: not a worktree/);
  const ev = events().slice(at);
  assert.equal(ev.length, 1); assert.equal(ev[0].refs.outcome, 'error');
});

test('cli: an event the writer rejects never blocks the removal or hides its result, and the failure is shown', () => {
  const w = r.worktree('cli-e'), at = mark();
  const res = cli(w.dir, { BOARD_APPROVED_BY: `ghp_${'a1B2'.repeat(9)}` }); // an approver that looks like a credential: every form of the event is rejected
  assert.equal(res.status, 0); assert.match(res.stdout, /^removed: /); assert.ok(!existsSync(w.dir));
  assert.match(res.stderr, /warning: the removal event was not written: .*credential/);
  assert.equal(events().length, at);
});

test('cli: with no board database the worktree is still removed and the warning says why', () => {
  const w = r.worktree('cli-f');
  const res = cli(w.dir, { BOARD_APPROVED_BY: 'chief', BOARD_DB: join(boardDir, 'missing.db') });
  assert.equal(res.status, 0); assert.ok(!existsSync(w.dir)); assert.match(res.stderr, /no board database at .*missing\.db/);
});

test('page: Remove writes one event with what, via page and "Joshua (page click)", on the linked effort; a refusal writes one too', async () => {
  const ok = r.worktree('page-a'), bad = r.worktree('page-b'), head = short(ok.dir);
  db.prepare("INSERT INTO effort_worktrees (effort_id, path, branch, terminal, created_at) VALUES ('ex', ?, ?, 't1', '2026-12-13')").run(ok.dir, ok.branch);
  writeFileSync(join(bad.dir, 'a.txt'), 'dirty');
  const sw = createSweeper({ db, scanOpts: { repos: [r.primary], only: true, gh: false, hc: NO_TERMINALS, procs: NO_PROCS } });
  await sw.scan();
  const at = mark();
  const refused = await sw.remove(sw.get().items.find(i => i.branch === bad.branch).id);
  assert.equal(refused.ok, false);
  let ev = events().slice(at);
  assert.equal(ev.length, 1); assert.deepEqual([ev[0].refs.outcome, ev[0].refs.via, ev[0].refs.approvedBy], ['refused', 'page', 'Joshua (page click)']);
  const done = await sw.remove(sw.get().items.find(i => i.branch === ok.branch).id);
  assert.equal(done.ok, true);
  ev = events().slice(at + 1);
  assert.ok(ev.length >= 1);
  const wt = ev[0];
  assert.deepEqual([wt.refs.removal, wt.refs.via, wt.refs.approvedBy, wt.refs.outcome, wt.refs.branch, wt.refs.head], ['worktree', 'page', 'Joshua (page click)', 'removed', ok.branch, head]);
  assert.equal(wt.stream_id, 'ex'); assert.equal(wt.actor, 'user');
});

test('page: a store that refuses the event does not block the removal; the error comes back with the result', async () => {
  const w = r.worktree('page-c');
  db.exec("CREATE TRIGGER block_removal_events BEFORE INSERT ON events WHEN new.source = 'removal' BEGIN SELECT RAISE(ABORT, 'events are read only here'); END");
  try {
    const sw = createSweeper({ db, scanOpts: { repos: [r.primary], only: true, gh: false, hc: NO_TERMINALS, procs: NO_PROCS } });
    await sw.scan();
    const res = await sw.remove(sw.get().items.find(i => i.branch === w.branch).id);
    assert.equal(res.ok, true); assert.ok(!existsSync(w.dir)); assert.match(res.eventError, /events are read only here/);
  } finally { db.exec('DROP TRIGGER block_removal_events'); }
});

test('finish: removing the worktree through finish writes one event, via finish, on the effort', async () => {
  const w = r.worktree('fin-a'), at = mark();
  db.prepare("INSERT INTO effort_worktrees (effort_id, path, branch, terminal, created_at) VALUES ('ex', ?, ?, 't9', '2026-12-13')").run(w.dir, w.branch);
  const res = await finishEffort(db, { effort: 'ex', outcome: 'shipped', note: 'done', worktree: w.dir, address: 't9' });
  assert.equal(res.ok, true); assert.ok(!existsSync(w.dir));
  const ev = events().slice(at);
  assert.equal(ev.length, 1); assert.deepEqual([ev[0].refs.via, ev[0].refs.approvedBy, ev[0].stream_id], ['finish', 'agent finish (t9)', 'ex']);
});

test('a full path that looks like a token falls back to the folder name', () => {
  const at = mark();
  const res = recordRemoval(db, { what: { path: '/private/var/folders/6r/1yn71z7d5m5dy2gc0mpzf3kc0000gn/T/ryte-ryt121', branch: 'feat/x', head: 'abc123456' }, via: 'cli', approvedBy: 'chief' });
  assert.deepEqual([res.ok, res.shortened], [true, true]);
  const ev = events().slice(at);
  assert.equal(ev.length, 1); assert.equal(ev[0].refs.path, 'ryte-ryt121'); assert.match(ev[0].facts, /^Removed worktree ryte-ryt121 \(branch feat\/x, head abc123456\)/);
});

test('a folder name that looks like a token is withheld, and the event still lands', () => {
  const at = mark(), token = 'AbC1'.repeat(10);
  const res = recordRemoval(db, { what: { path: `/var/x/${token}`, branch: 'b', head: 'abc123456' }, via: 'page', approvedBy: 'Joshua (page click)' });
  assert.deepEqual([res.ok, res.shortened], [true, true]);
  const ev = events().slice(at);
  assert.equal(ev.length, 1); assert.ok(!JSON.stringify(ev[0]).includes(token));
  assert.match(ev[0].facts, /^Removed worktree a worktree \(head abc123456\) via page, approved by Joshua \(page click\)$/);
  assert.equal(ev[0].refs.path, undefined);
});

test('recordRemoval returns an error, never throws, for an unknown path, a missing store or an approver that looks like a credential', () => {
  assert.equal(recordRemoval(db, { what: { path: '/x' }, via: 'nope' }).ok, false);
  assert.equal(recordRemoval(null, { what: { path: '/x' }, via: 'cli' }).ok, false);
  assert.equal(recordRemoval(db, { what: { path: '/x' }, via: 'cli', approvedBy: `sk-${'a1B2'.repeat(6)}` }).ok, false);
});
