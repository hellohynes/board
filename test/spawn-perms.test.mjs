import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { world, settle, cleanup, restoreEnv } from './spawn-helpers.mjs';

after(() => { cleanup(); restoreEnv(); });

function setup() {
  const w = world();
  w.effort('eff1'); w.hold('lead:eff1', 't100');
  w.cwd = w.worktree(w.repo('proj', 'https://github.com/dialpad/proj.git'), 'feat-a');
  w.sp = w.spawner();
  w.run = async task => { const r = await w.sp.spawn({ effort: 'eff1', profile: 'worker', task, worktree: w.cwd, role: 'lead:eff1', address: 't100' }); assert.equal(r.ok, true, r.error); return { ...r, row: await settle(w.sp, w.db, r.id) }; };
  w.cardsLike = like => w.db.prepare('SELECT task_id FROM decision_docs WHERE task_id LIKE ? ORDER BY task_id').all(like).map(r => r.task_id);
  w.doc = id => { const [, date, folder] = /^decision:([\d-]+)\/(.+)$/.exec(id); return JSON.parse(readFileSync(join(w.sessions, date, 'decisions', folder, 'decisions.json'), 'utf8')); };
  return w;
}

test('a worker that stops for a permission is blocked and its effort gets a Needs you card with the exact command', async () => {
  const w = setup();
  const r = await w.run('push it\nFAKE:deny=git push origin feat-a --force-with-lease');
  assert.equal(r.row.status, 'blocked'); assert.equal(r.row.exit_code, 0);
  const [id] = w.cardsLike(`decision:%/run-${r.id}-blocked`); assert.ok(id);
  assert.equal(w.db.prepare('SELECT effort_id FROM tasks WHERE id = ?').get(id).effort_id, 'eff1');
  const doc = w.doc(id);
  assert.match(doc.blocks[0].text, /Bash: git push origin feat-a --force-with-lease/);
  assert.equal(doc.decisions[0].type, 'toggle');
  assert.equal(r.row.blocked_card, id);
  const told = w.db.prepare("SELECT data FROM inbox WHERE role = 'lead:eff1' AND kind = 'message'").all().map(x => JSON.parse(x.data).text).join('\n');
  assert.match(told, new RegExp(`Run ${r.id} .* needs a permission it does not have: Bash: git push origin feat-a --force-with-lease`));
  const ev = w.db.prepare("SELECT facts FROM events WHERE stream_id = 'eff1' AND facts LIKE ?").get(`%${r.id}%permission%`);
  assert.ok(ev);
  // a file permission is phrased as the exact path
  const f = await w.run('FAKE:denyfile=/srv/app/config/prod.yml');
  assert.match(w.doc(w.cardsLike(`decision:%/run-${f.id}-blocked`)[0]).blocks[0].text, /Edit: \/srv\/app\/config\/prod\.yml/);
});

test('a command that holds a credential is never copied into a card', async () => {
  const w = setup();
  const r = await w.run('FAKE:denysecret');
  const text = JSON.stringify(w.doc(w.cardsLike(`decision:%/run-${r.id}-blocked`)[0]));
  assert.ok(!text.includes('abcdefghijklmnop1234567890')); assert.match(text, /withheld/);
});

test('the same permission blocking three runs raises ONE decision with the exact rule and file; a fourth block raises nothing; no settings file is touched', async () => {
  const w = setup();
  const settingsFile = join(w.home, '.claude', 'settings.json'); mkdirSync(join(w.home, '.claude'), { recursive: true });
  writeFileSync(settingsFile, '{"permissions":{"allow":["Bash(ls:*)"]}}\n'); const before = statSync(settingsFile).mtimeMs;
  await w.run('FAKE:deny=git push origin a');
  await w.run('FAKE:deny=git push origin b');                  // same key: tool plus the first two words
  assert.equal(w.cardsLike('decision:%/rule-%').length, 0, 'two blocks are not enough');
  await w.run('FAKE:deny=git pull');                           // a different key: does not count
  assert.equal(w.cardsLike('decision:%/rule-%').length, 0);
  await w.run('FAKE:deny=git push --force');
  const rules = w.cardsLike('decision:%/rule-%');
  assert.equal(rules.length, 1);
  const doc = w.doc(rules[0]);
  assert.match(doc.summary, /blocked workers 3 times/);
  assert.match(doc.summary, /`Bash\(git push:\*\)`/); assert.match(doc.summary, /~\/\.claude\/settings\.json/);
  assert.equal(w.db.prepare('SELECT effort_id FROM tasks WHERE id = ?').get(rules[0]).effort_id, 'eff1');
  await w.run('FAKE:deny=git push origin c'); await w.run('FAKE:deny=git push origin d');
  assert.equal(w.cardsLike('decision:%/rule-%').length, 1, 'one decision per key, never two');
  assert.equal(readFileSync(settingsFile, 'utf8'), '{"permissions":{"allow":["Bash(ls:*)"]}}\n'); assert.equal(statSync(settingsFile).mtimeMs, before, 'the board never adds the rule');
});

test('a repeated file permission proposes a folder rule in the settings file of the blocked run\'s login', async () => {
  const w = setup();
  w.cwd = w.worktree(w.repo('adaapp', 'https://github.com/AdaSupport/a.git'), 'feat-ada'); // an Ada repo: the Ada login
  w.db.prepare("INSERT INTO agent_runs (id, profile, cwd, session_id, status, login, started_at, run_dir) VALUES ('r-00000001', 'worker', ?, 's', 'blocked', 'ada', '2026-12-11T10:00:00.000Z', ?)").run(w.cwd, w.root);
  for (const f of ['/srv/a/x.yml', '/srv/a/y.yml']) w.db.prepare("INSERT INTO run_blocks (run_id, effort_id, key, tool, input, login, at) VALUES ('r-00000001', 'eff1', 'Edit:/srv/a/*', 'Edit', ?, 'ada', '2026-12-11T10:00:00.000Z')").run(f);
  w.db.prepare("INSERT INTO run_blocks (run_id, effort_id, key, tool, input, login, at) VALUES ('r-00000002', 'eff1', 'Edit:/srv/a/*', 'Edit', 'x', 'ada', '2026-12-11T10:00:00.000Z')").run();
  w.db.prepare("INSERT INTO run_blocks (run_id, effort_id, key, tool, input, login, at) VALUES ('r-00000003', 'eff1', 'Edit:/srv/a/*', 'Edit', 'x', 'ada', '2026-12-11T10:00:00.000Z')").run();
  const r = await w.run('FAKE:denyfile=/srv/a/z.yml');
  const rules = w.cardsLike('decision:%/rule-%'); assert.equal(rules.length, 1, `${r.id}`);
  assert.match(w.doc(rules[0]).summary, /`Edit\(\/srv\/a\/\*\*\)`/); assert.match(w.doc(rules[0]).summary, /~\/\.claude-ada\/settings\.json/);
});
