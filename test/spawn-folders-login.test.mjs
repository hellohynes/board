import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startEffort } from '../lib/contract.mjs';
import { recordSend } from '../lib/decisiondocs.mjs';
import { saveSpawnSettings } from '../lib/spawnsettings.mjs';
import { checkRunFolder } from '../lib/folders.mjs';
import { git, world, settle, cleanup, restoreEnv } from './spawn-helpers.mjs';

after(() => { cleanup(); restoreEnv(); });

function setup() {
  const w = world();
  w.effort('eff1'); w.hold('lead:eff1', 't100');
  w.sp = w.spawner();
  w.call = (a = {}) => w.sp.spawn({ effort: 'eff1', profile: 'worker', task: 'do the thing', role: 'lead:eff1', address: 't100', ...a });
  w.cfg = () => w.sp.settings();
  w.check = (p, o = {}) => checkRunFolder(p, { settings: w.cfg(), home: w.home, herdrRoot: w.herdr, ...o });
  return w;
}
const docOf = (w, id) => { const [, date, folder] = /^decision:([\d-]+)\/(.+)$/.exec(id); return JSON.parse(readFileSync(join(w.sessions, date, 'decisions', folder, 'decisions.json'), 'utf8')); };
const cards = (w, like) => w.db.prepare("SELECT task_id FROM decision_docs WHERE task_id LIKE ?").all(like).map(r => r.task_id);

// ---- E: allowed folders ----
test('a run folder must be strictly inside the worktree root, or inside a folder the user listed', async () => {
  const w = setup();
  const repo = w.repo('proj', 'https://github.com/dialpad/proj.git');
  const inRoot = w.worktree(repo, 'feat-a');
  assert.deepEqual(await w.check(inRoot).then(r => [r.ok, r.via]), [true, 'root']);
  const rootRepo = w.repo('x', null); // a repo placed at the root itself is not "inside" it
  assert.equal((await w.check(w.wt)).ok, false, 'the root folder itself is refused');
  assert.match((await w.check(rootRepo)).error, /not in an allowed folder/);
  // listed: the folder itself, or anything inside it
  saveSpawnSettings(w.db, { allowed_folders: [w.repos] }, { env: process.env, home: w.home });
  assert.deepEqual(await w.check(rootRepo).then(r => [r.ok, r.via]), [true, 'listed']);
  const other = join(w.root, 'elsewhere'); mkdirSync(other); git(other, 'init', '-q', '-b', 'main');
  assert.match((await w.check(other)).error, /not in an allowed folder/);
});

test('~/.herdr/worktrees is allowed only while it still holds a linked worktree', async () => {
  const w = setup();
  const repo = w.repo('proj', 'https://github.com/dialpad/proj.git');
  const clone = join(w.herdr, 'proj', 'standalone'); mkdirSync(clone, { recursive: true }); git(clone, 'init', '-q', '-b', 'main');
  const refused = await w.check(clone);
  assert.equal(refused.ok, false); assert.match(refused.error, /no longer holds a worktree/);
  const linked = join(w.herdr, 'proj', 'linked'); git(repo, 'worktree', 'add', '-q', linked, '-b', 'linked', 'main');
  assert.deepEqual(await w.check(linked).then(r => [r.ok, r.via]), [true, 'herdr']);
  assert.deepEqual(await w.check(clone).then(r => [r.ok, r.via]), [true, 'herdr'], 'while one worktree is there, the folder is allowed');
  rmSync(linked, { recursive: true });                          // the cleanup empties it (the board itself never removes one)
  assert.equal((await w.check(clone)).ok, false, 'once empty it is no longer allowed');
  assert.equal(existsSync(w.herdr), true, 'and the folder itself is left alone');
});

test('the home folder, anything above it, a symlink out of the root and a folder below a repo top are all refused', async () => {
  const w = setup();
  // home is a repo (a dotfiles repo): still refused, whatever is listed
  git(w.home, 'init', '-q', '-b', 'main');
  assert.match((await w.check(w.home)).error, /your home folder or a folder above it/);
  git(w.root, 'init', '-q', '-b', 'main');                      // a folder above home
  assert.match((await w.check(w.root)).error, /your home folder or a folder above it/);
  assert.match((await w.check(join(w.root, '..'))).error, /your home folder or a folder above it/);
  const listed = saveSpawnSettings(w.db, { allowed_folders: [w.home] }, { env: process.env, home: w.home });
  assert.match(listed.error, /home folder or a folder above it/);
  assert.match(saveSpawnSettings(w.db, { allowed_folders: [w.root] }, { env: process.env, home: w.home }).error, /home folder or a folder above it/);
  assert.match(saveSpawnSettings(w.db, { allowed_folders: ['/'] }, { env: process.env, home: w.home }).error, /home folder or a folder above it/);
  assert.match(saveSpawnSettings(w.db, { worktree_root: w.root }, { env: process.env, home: w.home }).error, /home folder or a folder above it/);
  assert.deepEqual(w.cfg().allowedFolders, [], 'nothing was saved');
  // a symlink inside the root that points at a repo outside every allowed folder
  const outside = join(w.root, 'outside'); mkdirSync(outside); git(outside, 'init', '-q', '-b', 'main');
  const sneaky = w.link(outside, 'sneaky');
  assert.match((await w.check(sneaky)).error, /not in an allowed folder/);
  // a folder inside a repo is not the top of one: "a parent of a repo" and "a subfolder" are both out
  const repo = w.repo('proj', null), wt = w.worktree(repo, 'feat-b'); mkdirSync(join(wt, 'sub'));
  assert.match((await w.check(join(wt, 'sub'))).error, /not the top folder of a git repo/);
  mkdirSync(join(w.wt, 'plain')); assert.match((await w.check(join(w.wt, 'plain'))).error, /not the top folder of a git repo/);
  assert.match((await w.check(join(w.wt, 'proj'))).error, /not the top folder of a git repo/, 'the folder that holds repos');
  assert.match((await w.check(join(w.root, 'missing'))).error, /does not exist/);
});

test('spawn_agent refuses a worktree outside the allowed folders and a repo that is the home folder, and starts nothing', async () => {
  const w = setup();
  const outside = w.repo('elsewhere', 'https://github.com/dialpad/x.git'); // in repos/, not in an allowed folder
  const a = await w.call({ worktree: outside }); assert.equal(a.ok, false); assert.match(a.error, /not in an allowed folder/);
  git(w.home, 'init', '-q', '-b', 'main');
  const b = await w.call({ repo: w.home, branch: 'feat-x' }); assert.equal(b.ok, false); assert.match(b.error, /home folder/);
  assert.match((await w.call({ worktree: 'proj/feat-a' })).error, /must be a full path/);
  assert.match((await w.call({ repo: '.', branch: 'feat-x' })).error, /must be a full path/);
  assert.equal(w.fake.calls().length, 0);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM agent_runs').get().n, 0);
});

test('with repo and branch the board creates <root>/<repo>/<branch> from the default branch, runs there, and never removes it', async () => {
  const w = setup();
  const repo = w.repo('proj', 'https://github.com/dialpad/proj.git');
  const r = await w.call({ repo, branch: 'feat/new-thing' }); assert.equal(r.ok, true, r.error);
  const path = join(realpathSync(w.wt), 'proj', 'feat-new-thing');
  assert.equal(r.cwd, path); assert.equal(r.createdWorktree, path);
  assert.equal(git(path, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'feat/new-thing');
  assert.equal(git(path, 'rev-parse', 'HEAD').trim(), git(repo, 'rev-parse', 'main').trim());
  await settle(w.sp, w.db, r.id);
  assert.equal(w.fake.calls()[0].pwd, path);
  assert.equal(existsSync(path), true, 'the finished run leaves its worktree: only the guard removes it');
  assert.match((await w.call({ repo, branch: 'feat/new-thing' })).error, /already exists/);
  assert.match((await w.call({ repo, branch: '-bad' })).error, /not a usable branch name/);
  assert.match((await w.call({ repo, branch: 'ok', base: '--upload-pack=x' })).error, /not a usable base ref/);
});

test('a worktree add that runs out of time leaves no branch, no folder and no worktree entry, and the same call works once git is fast again', async () => {
  const w = setup();
  const repo = w.repo('proj', 'https://github.com/dialpad/proj.git');
  const hook = join(repo, '.git', 'hooks', 'post-checkout'); // runs inside `worktree add`, after the branch and the folder exist
  writeFileSync(hook, '#!/bin/sh\nsleep 2\n'); chmodSync(hook, 0o755);
  const other = join(w.dir, 'elsewhere'); git(repo, 'worktree', 'add', '-q', other, '-b', 'other'); rmSync(other, { recursive: true }); // a registered worktree whose folder is missing: not ours to touch
  const sp = w.spawner({ worktreeTimeoutMs: 500 });
  const r = await sp.spawn({ effort: 'eff1', profile: 'worker', task: 'x', role: 'lead:eff1', address: 't100', repo, branch: 'feat/slow' });
  assert.equal(r.ok, false); assert.match(r.error, /took longer than/);
  const path = join(realpathSync(w.wt), 'proj', 'feat-slow');
  assert.equal(existsSync(path), false, 'the half-made folder is gone');
  assert.equal(git(repo, 'branch', '--list', 'feat/slow').trim(), '', 'no stray branch');
  assert.equal(git(repo, 'worktree', 'list', '--porcelain').split('\n').filter(l => l.startsWith('worktree ')).length, 2, 'only the unrelated entry is left besides the repo');
  assert.match(git(repo, 'worktree', 'list'), /elsewhere/);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM agent_runs').get().n, 0);
  rmSync(hook);
  const again = await w.call({ repo, branch: 'feat/slow' }); assert.equal(again.ok, true, again.error);
  assert.equal(git(again.cwd, 'rev-parse', '--abbrev-ref', 'HEAD').trim(), 'feat/slow');
});

test('a branch that already existed before a failed worktree add is not deleted', async () => {
  const w = setup();
  const repo = w.repo('proj', 'https://github.com/dialpad/proj.git');
  git(repo, 'branch', 'keep-me');
  const r = await w.call({ repo, branch: 'keep-me' }); assert.equal(r.ok, false); assert.match(r.error, /could not create the worktree/);
  assert.match(git(repo, 'branch', '--list', 'keep-me'), /keep-me/);
});

// ---- F: login by repo ----
test('the login comes from the git remote org: AdaSupport (any case, https or ssh) is the Ada login, any other org the Dialpad login', async () => {
  const w = setup();
  const cases = [['ada1', 'https://github.com/AdaSupport/app.git', 'ada'], ['ada2', 'git@github.com:adasupport/app.git', 'ada'], ['dp1', 'https://github.com/dialpad/design.git', 'dialpad'], ['dp2', 'ssh://git@github.com/someone-else/x', 'dialpad']];
  for (const [name, remote, login] of cases) {
    const wt = w.worktree(w.repo(name, remote), 'b-' + name);
    const r = await w.call({ worktree: wt }); assert.equal(r.ok, true, r.error); assert.equal(r.login, login);
    await settle(w.sp, w.db, r.id);
    assert.equal(w.fake.calls().find(c => c.argv.includes(r.session)).env.CLAUDE_CONFIG_DIR, join(w.home, login === 'ada' ? '.claude-ada' : '.claude'));
  }
  // origin wins; with no origin any remote is used
  const rp = w.repo('mixed', 'https://github.com/dialpad/x.git'); git(rp, 'remote', 'add', 'upstream', 'https://github.com/AdaSupport/x.git');
  assert.equal((await w.call({ worktree: w.worktree(rp, 'b-mixed') })).login, 'dialpad');
  const np = w.repo('norigin', null); git(np, 'remote', 'add', 'up', 'https://github.com/AdaSupport/y.git');
  assert.equal((await w.call({ worktree: w.worktree(np, 'b-norigin') })).login, 'ada');
});

test('no remote: nothing starts, a decision card for the user is raised on the effort, and the caller is told so', async () => {
  const w = setup();
  const wt = w.worktree(w.repo('lonely', null), 'feat-l');
  const r = await w.call({ worktree: wt });
  assert.equal(r.ok, false); assert.match(r.error, /no git remote/); assert.match(r.error, /A decision for the user is on the board/);
  assert.equal(w.fake.calls().length, 0); assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM agent_runs').get().n, 0);
  const [id] = cards(w, 'decision:%/login-%'); assert.ok(id);
  assert.equal(w.db.prepare('SELECT effort_id FROM tasks WHERE id = ?').get(id).effort_id, 'eff1');
  const doc = docOf(w, id);
  assert.deepEqual(doc.decisions[0].options.map(o => o.id), ['dialpad', 'ada', 'cancel']);
  const again = await w.call({ worktree: wt }); assert.match(again.error, /already open/);
  assert.equal(cards(w, 'decision:%/login-%').length, 1, 'asking again does not raise a second card');
});

test('a ticket that points at the other login: nothing starts and a decision is raised; the user\'s answer then decides, and cancel cancels', async () => {
  const w = setup();
  const wt = w.worktree(w.repo('dp', 'https://github.com/dialpad/dp.git'), 'feat-t');
  assert.equal((await w.call({ worktree: wt, ticket: 'DP-12' })).ok, true, 'an agreeing Jira key passes');
  assert.equal((await w.call({ worktree: wt, ticket: 'ZZZ-1' })).ok, true, 'a key the board does not know says nothing');
  const refused = await w.call({ worktree: wt, ticket: 'AGI-45' });
  assert.equal(refused.ok, false); assert.match(refused.error, /points to the dialpad login, but ticket AGI-45 points to the ada login/);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM agent_runs').get().n, 2, 'the refused call started nothing');
  const [id] = cards(w, 'decision:%/login-%');
  const doc = docOf(w, id);
  assert.deepEqual(doc.decisions[0].options.map(o => o.id), ['dialpad', 'ada', 'cancel']);
  assert.match(doc.decisions[0].options[0].label, /Use the repo's login \(dialpad\)/);
  assert.match(doc.decisions[0].options[1].label, /Use the other login \(ada\)/);
  assert.match((await w.call({ worktree: wt, ticket: 'AGI-45', decision: id })).error, /still open/);
  recordSend(w.db, id, { recordId: 'r1', at: new Date().toISOString(), answers: [{ id: 'login', option: 'ada' }] });
  const ok = await w.call({ worktree: wt, ticket: 'AGI-45', decision: id }); assert.equal(ok.ok, true, ok.error); assert.equal(ok.login, 'ada');
  assert.match((await w.call({ worktree: wt, ticket: 'AGI-45', decision: 'decision:2026-01-01/login-nope' })).error, /not a login decision/);
  const w2 = setup(); w2.effort('eff2');
  const wt2 = w2.worktree(w2.repo('dp', 'https://github.com/dialpad/dp.git'), 'feat-t');
  await w2.call({ worktree: wt2, ticket: 'LOOP-3' });
  const [id2] = cards(w2, 'decision:%/login-%');
  recordSend(w2.db, id2, { recordId: 'r1', at: new Date().toISOString(), answers: [{ id: 'login', option: 'cancel' }] });
  assert.match((await w2.call({ worktree: wt2, ticket: 'LOOP-3', decision: id2 })).error, /cancelled/);
  assert.equal(w2.db.prepare('SELECT COUNT(*) AS n FROM agent_runs').get().n, 0);
});

test('the effort area is set from the repo at start_effort and at spawn; it is a label, never the login', async () => {
  const w = setup();
  const adaWt = w.worktree(w.repo('adaapp', 'https://github.com/AdaSupport/app.git'), 'feat-ada');
  const dpWt = w.worktree(w.repo('dpapp', 'https://github.com/dialpad/app.git'), 'feat-dp');
  assert.equal(w.db.prepare('SELECT area FROM efforts WHERE id = ?').get('eff1').area, null);
  const s = await startEffort(w.db, null, { effort: 'eff1', role: 'worker', address: 't5', worktree: adaWt });
  assert.equal(s.ok, true, s.error); assert.equal(s.area, 'ada');
  assert.equal(w.db.prepare('SELECT area FROM efforts WHERE id = ?').get('eff1').area, 'ada');
  await startEffort(w.db, null, { effort: 'eff1', role: 'worker', address: 't5', worktree: dpWt });
  assert.equal(w.db.prepare('SELECT area FROM efforts WHERE id = ?').get('eff1').area, 'dialpad');
  const noRemote = w.worktree(w.repo('lonely', null), 'feat-n');
  await startEffort(w.db, null, { effort: 'eff1', role: 'worker', address: 't5', worktree: noRemote });
  assert.equal(w.db.prepare('SELECT area FROM efforts WHERE id = ?').get('eff1').area, 'dialpad', 'no remote: the label is left as it was');
  // an area of ada does not make the login ada: the repo decides
  assert.equal((await w.call({ worktree: dpWt })).login, 'dialpad');
  const r = await w.call({ worktree: adaWt }); assert.equal(r.login, 'ada');
  assert.equal(w.db.prepare('SELECT area FROM efforts WHERE id = ?').get('eff1').area, 'ada');
});
