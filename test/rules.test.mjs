import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, chmodSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { upsertTask, writeInboxRecord } from '../lib/storewrites.mjs';
import { deriveItems } from '../lib/items.mjs';
import { createRules } from '../lib/rules.mjs';
import { queueJob, startJob } from '../lib/cleanup.mjs';
import { startBoard } from '../server.mjs';

// Real git, independent of the machine's config.
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

// A fake memory script with the real one's interface: `sha <rel>` prints the file's hash (NEW when absent), `update <rel> <sha>` writes stdin only when the hash still matches
// (exit 3 otherwise). With FAKE_CONFLICT_ONCE set, the first update first lets "another agent" append a line, then exits 3.
const FAKE_REMEMBER = `#!/usr/bin/env node
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const [cmd, rel, sha] = process.argv.slice(2), file = path.join(process.env.MEMORY_DIR, rel);
const hash = () => (fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : 'NEW');
fs.appendFileSync(process.env.FAKE_LOG, cmd + ' ' + rel + '\\n');
if (cmd === 'sha') { console.log(hash()); process.exit(0); }
if (cmd === 'update') {
  const input = fs.readFileSync(0, 'utf8'), once = process.env.FAKE_CONFLICT_ONCE;
  if (once && !fs.existsSync(once)) { fs.writeFileSync(once, '1'); fs.appendFileSync(file, 'Another agent line.\\n'); process.exit(3); }
  if (sha !== hash()) process.exit(3);
  fs.writeFileSync(file, input); process.exit(0);
}
process.exit(1);
`;
const STREAM = '---\ntype: stream\nname: widgets\nstatus: active\nnext: ship\n---\n\n## Now\n- t1: building\n\n## Where it stands\nThe first line of the summary.\nA second line.\n\n## Ticket order\nNone.\n';

// One temp world: a bare origin, a primary clone, a stream file, a fake memory script, a store with one card that has one PR.
function world({ rulesOpts = {}, streamFile = true } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'board-rules-')));
  git(base, 'init', '--bare', '-b', 'main', 'origin.git');
  const primary = join(base, 'widgets-primary');
  git(base, 'init', '-b', 'main', primary);
  writeFileSync(join(primary, 'a.txt'), 'a\n'); git(primary, 'add', '.'); git(primary, 'commit', '-m', 'first');
  git(primary, 'remote', 'add', 'origin', join(base, 'origin.git')); git(primary, 'push', '-u', 'origin', 'main');
  const streams = join(base, 'memory', 'streams'), root = join(base, 'worktrees');
  mkdirSync(streams, { recursive: true }); mkdirSync(join(root, 'widgets'), { recursive: true });
  if (streamFile) writeFileSync(join(streams, 'widgets.md'), STREAM);
  const bin = join(base, 'remember'); writeFileSync(bin, FAKE_REMEMBER); chmodSync(bin, 0o755);
  process.env.FAKE_LOG = join(base, 'remember.log'); delete process.env.FAKE_CONFLICT_ONCE;
  const db = openDb(':memory:');
  db.prepare("INSERT INTO streams (id, name, status, data) VALUES ('widgets', 'Widgets', 'active', ?)").run(JSON.stringify({ id: 'widgets', slug: 'widgets', name: 'Widgets' }));
  const clock = { t: Date.parse('2026-12-10T15:00:00Z') };
  const lines = [], hcCalls = [], terminals = {};
  const rules = createRules({
    getDb: () => db, streamsDir: streams, rememberBin: bin, worktreesRoot: root, log: (...a) => lines.push(a.join(' ')), now: () => new Date(clock.t),
    hc: { get: async a => (terminals[a] ? { ok: true, term: terminals[a] } : { ok: false, error: 'not_found' }), kill: async a => { hcCalls.push(a); return { ok: true }; } },
    ...rulesOpts,
  });
  const card = (id = 'c1', over = {}) => upsertTask(db, { id, stream: 'widgets', col: 'review', status: 'Awaiting review', title: 'Widget polish', prs: [{ repo: 'acme/widgets', n: 7, state: 'open' }], ...over }, { source: 'board.json', streamId: 'widgets' });
  const merged = (n = 7, branch = 'feat-a') => db.prepare("INSERT OR REPLACE INTO pr_final (key, state, value, at) VALUES (?, 'merged', ?, ?)").run(`acme/widgets#${n}`, JSON.stringify({ state: 'merged', branch }), '2026-12-10T14:00:00Z');
  // A linked worktree under the worktrees folder on a new branch with one commit, pushed; the branch is merged into main like a merged PR would be.
  const worktree = (branch = 'feat-a', { dirty = false } = {}) => {
    const dir = join(root, 'widgets', branch.replace('/', '-'));
    git(primary, 'worktree', 'add', '-b', branch, dir, 'main');
    writeFileSync(join(dir, 'work.txt'), 'work\n'); git(dir, 'add', '.'); git(dir, 'commit', '-m', 'work'); git(dir, 'push', '-u', 'origin', branch);
    git(primary, 'merge', '--no-ff', branch, '-m', 'merge'); git(primary, 'push', 'origin', 'main');
    if (dirty) writeFileSync(join(dir, 'scratch.txt'), 'not committed\n');
    return dir;
  };
  const q = (sql, ...a) => db.prepare(sql).all(...a).map(r => ({ ...r }));
  return { base, primary, streams, root, bin, db, rules, card, merged, worktree, clock, lines, hcCalls, terminals, q, stream: () => readFileSync(join(streams, 'widgets.md'), 'utf8') };
}

test('a merged PR archives its card by rule, queues cleanup, removes the clean worktree and branch, and writes the stream line', async () => {
  const w = world();
  w.card(); w.merged();
  const dir = w.worktree();
  await w.rules.onPrMerged('acme/widgets#7');
  await w.rules.idle();

  const arch = w.q('SELECT by, reason FROM archive WHERE task_id = ?', 'c1');
  assert.deepEqual(arch, [{ by: 'rule', reason: 'PR merged: acme/widgets#7' }]);
  assert.ok(w.q('SELECT archived_at FROM tasks WHERE id = ?', 'c1')[0].archived_at);
  const ev = w.q("SELECT kind, actor, refs, facts FROM events WHERE task_id = 'c1' AND kind = 'card_resolved'");
  assert.equal(ev.length, 1); assert.equal(ev[0].actor, 'rule'); assert.equal(JSON.parse(ev[0].refs).rule, 'archive-on-merge');
  assert.match(ev[0].facts, /PR merged: acme\/widgets#7/);

  assert.deepEqual(w.q('SELECT kind, status FROM jobs ORDER BY id'), [{ kind: 'worktree', status: 'done' }, { kind: 'branch', status: 'done' }]);
  assert.ok(!existsSync(dir), 'the worktree is gone');
  assert.equal(git(w.primary, 'branch', '--list', 'feat-a').trim(), '', 'the merged branch is deleted');
  // The line goes after the section's last line, once, and the board's own summary field reads it.
  const lines = w.stream().split('\n');
  const at = lines.indexOf('A second line.');
  assert.match(lines[at + 1], /^Done \d{4}-\d{2}-\d{2}: Widget polish; PR merged: acme\/widgets#7$/);
  assert.equal(lines.filter(l => l.startsWith('Done ')).length, 1);
  const { parseStreamFile } = await import('../lib/streams.mjs');
  assert.deepEqual(parseStreamFile(w.stream()).stream.done, [lines[at + 1]]);
});

test('a refused cleanup leaves the dirty worktree, restores the card to Needs you, and a retry after the fix finishes and archives again', async () => {
  const w = world();
  w.card(); w.merged();
  const dir = w.worktree('feat-a', { dirty: true });
  await w.rules.onPrMerged('acme/widgets#7');
  await w.rules.idle();

  const [wt, br] = w.q('SELECT id, kind, status, detail FROM jobs ORDER BY id');
  assert.equal(wt.status, 'refused'); assert.match(wt.detail, /uncommitted or untracked changes.*scratch\.txt/);
  assert.equal(br.status, 'queued', 'the branch job waits behind the refusal');
  assert.ok(existsSync(dir), 'nothing was removed');
  assert.equal(w.q('SELECT archived_at FROM tasks WHERE id = ?', 'c1')[0].archived_at, null, 'the card is back from the archive');
  assert.equal(w.q('SELECT COUNT(*) n FROM archive')[0].n, 0);
  const needs = w.q("SELECT actor, facts FROM events WHERE task_id = 'c1' AND facts LIKE 'Needs you:%'");
  assert.equal(needs.length, 1); assert.equal(needs[0].actor, 'rule'); assert.match(needs[0].facts, /^Needs you: cleanup blocked: .*scratch\.txt/);

  deriveItems(w.db);
  const item = w.q("SELECT title, snippet FROM items WHERE source = 'card' AND task_id = 'c1'");
  assert.equal(item.length, 1); assert.match(item[0].title, /Cleanup blocked on Widget polish/); assert.match(item[0].snippet, /scratch\.txt/);
  const shown = w.rules.decorate({ board: { cards: [{ id: 'c1', col: 'done', status: 'Done' }] } }).board.cards[0];
  assert.equal(shown.col, 'waiting'); assert.match(shown.cleanupBlocked, /scratch\.txt/); assert.equal(shown.cleanup.jobs[0].status, 'refused');
  assert.equal(shown.moves[0].by, 'rule');

  assert.equal(w.rules.retry(wt.id).job.status, 'queued');
  await w.rules.idle();
  assert.equal(w.q('SELECT status FROM jobs WHERE id = ?', wt.id)[0].status, 'refused', 'still dirty: refused again');
  assert.equal(w.q('SELECT archived_at FROM tasks WHERE id = ?', 'c1')[0].archived_at, null);

  unlinkSync(join(dir, 'scratch.txt')); // the user cleaned up
  w.rules.retry(wt.id); await w.rules.idle();
  assert.deepEqual(w.q('SELECT kind, status FROM jobs ORDER BY id'), [{ kind: 'worktree', status: 'done' }, { kind: 'branch', status: 'done' }]);
  assert.ok(!existsSync(dir));
  assert.deepEqual(w.q('SELECT by, reason FROM archive'), [{ by: 'rule', reason: 'PR merged: acme/widgets#7' }], 'archived again once the worktree is gone');
  assert.equal(w.q("SELECT COUNT(*) n FROM jobs WHERE kind = 'worktree'")[0].n, 1, 'the re-archive did not queue a second cleanup');
  assert.equal(w.stream().split('\n').filter(l => l.startsWith('Done ')).length, 1, 'one stream line, not one per archive');
  assert.match(w.rules.retry(wt.id).error, /only a refused or failed job/);
});

test('the stream line is written through compare-and-swap: exit 3 once, then the new text is re-read and the other writer\'s line survives', async () => {
  const w = world();
  w.card();
  process.env.FAKE_CONFLICT_ONCE = join(w.base, 'conflict-flag');
  const r = await w.rules.onArchived({ id: 'c1', reason: 'the chief finished it', by: 'user' });
  assert.equal(r.ok, true);
  const text = w.stream();
  assert.match(text, /Another agent line\./);
  assert.equal(text.split('\n').filter(l => /^Done \d{4}-\d{2}-\d{2}: Widget polish; the chief finished it$/.test(l)).length, 1);
  assert.deepEqual(readFileSync(process.env.FAKE_LOG, 'utf8').trim().split('\n'), ['sha streams/widgets.md', 'update streams/widgets.md', 'sha streams/widgets.md', 'update streams/widgets.md']);
  assert.ok(text.indexOf('Ticket order') > text.indexOf('Done '), 'it stays inside Where it stands');
  // The same archive again writes nothing new.
  assert.equal((await w.rules.onArchived({ id: 'c1', reason: 'the chief finished it', by: 'user' })).skipped, 'the line is already there');
});

test('a card with no stream file gets no stream line and no error; a switch turns the line off', async () => {
  const none = world({ streamFile: false });
  none.card();
  assert.equal(await none.rules.onArchived({ id: 'c1', reason: 'done', by: 'user' }), null);
  assert.ok(!existsSync(process.env.FAKE_LOG), 'the memory script was never run');

  const off = world();
  off.card();
  assert.deepEqual(off.rules.setSettings({ stream_line_on_archive: false }).settings.stream_line_on_archive, false);
  assert.equal(await off.rules.onArchived({ id: 'c1', reason: 'done', by: 'user' }), null);
  assert.equal(off.stream(), STREAM);
  assert.match(off.rules.setSettings({ nope: true }).error, /unknown setting/);
  assert.match(off.rules.setSettings({ archive_on_merge: 'yes' }).error, /true or false/);
});

test('archive_on_merge off, a decision still waiting on the user, and a PR that is not merged all leave the card alone', async () => {
  const w = world();
  w.card('off'); w.merged();
  w.rules.setSettings({ archive_on_merge: false });
  assert.deepEqual(await w.rules.onPrMerged('acme/widgets#7'), []);
  w.rules.setSettings({ archive_on_merge: true });

  w.card('asks', { prs: [{ repo: 'acme/widgets', n: 8, state: 'open' }], decision: { items: [{ id: 'q1', title: 'Which?', type: 'text' }] } });
  w.merged(8);
  w.card('two-prs', { prs: [{ repo: 'acme/widgets', n: 9, state: 'open' }, { repo: 'acme/widgets', n: 10, state: 'open' }] });
  w.merged(9);
  const hit = await w.rules.onPrMerged('acme/widgets#9');
  assert.deepEqual(hit, [], 'the second PR is still open');
  assert.deepEqual(await w.rules.onPrMerged('acme/widgets#8'), [], 'the decision still waits on the user');
  assert.equal(w.q('SELECT COUNT(*) n FROM archive')[0].n, 0);
  w.merged(10);
  assert.deepEqual(await w.rules.onPrMerged('acme/widgets#10'), ['two-prs'], 'archived when its last PR merges');
});

test('dry run logs what each rule would do and writes no archive, jobs, events or stream lines', async () => {
  const w = world({ rulesOpts: { dryRun: true } });
  w.card(); w.merged(); w.worktree();
  const before = w.stream();
  assert.deepEqual(await w.rules.onPrMerged('acme/widgets#7'), []);
  await w.rules.onArchived({ id: 'c1', reason: 'done', by: 'user' });
  w.terminals.t9 = { name: 'worker-x', state: 'live' };
  w.db.prepare("UPDATE tasks SET terminal = 't9' WHERE id = 'c1'").run();
  w.db.prepare('DELETE FROM prs').run();
  w.rules.tick();
  await w.rules.idle();
  for (const t of ['archive', 'jobs']) assert.equal(w.q(`SELECT COUNT(*) n FROM ${t}`)[0].n, 0, t);
  assert.equal(w.q("SELECT COUNT(*) n FROM events WHERE actor = 'rule'")[0].n, 0);
  assert.equal(w.stream(), before);
  assert.ok(!existsSync(process.env.FAKE_LOG));
  assert.ok(w.lines.some(l => /rules \(dry run\): would archive c1/.test(l)), w.lines.join('\n'));
  assert.ok(w.lines.some(l => /would add to streams\/widgets\.md: Done .*Widget polish; done/.test(l)));
});

test('a job found running at startup is marked interrupted; queued jobs still run', async () => {
  const w = world();
  w.card();
  const dir = w.worktree();
  const t = new Date();
  const stuck = queueJob(w.db, { cardId: 'c1', kind: 'worktree', target: join(w.root, 'widgets', 'half-done'), now: t });
  startJob(w.db, stuck);
  const waiting = queueJob(w.db, { cardId: 'c1', kind: 'worktree', target: dir, now: t });
  w.rules.start();
  await w.rules.idle();
  w.rules.stop();
  const jobs = Object.fromEntries(w.q('SELECT id, status, detail FROM jobs').map(j => [j.id, j]));
  assert.equal(jobs[stuck].status, 'error'); assert.equal(jobs[stuck].detail, 'interrupted');
  assert.equal(jobs[waiting].status, 'done'); assert.ok(!existsSync(dir));
  assert.equal(w.rules.retry(stuck).job.status, 'queued', 'an interrupted job can be retried');
  await w.rules.idle();
  assert.equal(w.q('SELECT status FROM jobs WHERE id = ?', stuck)[0].status, 'done', 'its worktree is already gone, which counts as done');
});

test('a review server (a terminal named srv-) is stopped; any other terminal is left alone', async () => {
  const w = world();
  w.card('c1'); w.merged();
  w.db.prepare("UPDATE tasks SET terminal = 't7' WHERE id = 'c1'").run();
  w.terminals.t7 = { name: 'srv-widgets', state: 'live' };
  await w.rules.onPrMerged('acme/widgets#7'); await w.rules.idle();
  assert.deepEqual(w.q('SELECT kind, target, status FROM jobs'), [{ kind: 'server', target: 't7', status: 'done' }]);
  assert.deepEqual(w.hcCalls, ['t7']);

  const o = world();
  o.card('c1'); o.merged();
  o.db.prepare("UPDATE tasks SET terminal = 't8' WHERE id = 'c1'").run();
  o.terminals.t8 = { name: 'worker-widgets', state: 'live' };
  await o.rules.onPrMerged('acme/widgets#7'); await o.rules.idle();
  assert.equal(o.q('SELECT COUNT(*) n FROM jobs')[0].n, 0); assert.deepEqual(o.hcCalls, []);
});

test('the soft rule flags a quiet answered decision and never moves a card', () => {
  const w = world();
  const decision = { items: [{ id: 'q1', title: 'Which?', type: 'text' }] };
  const ask = (id, at, extra = {}) => {
    w.card(id, { prs: [], decision, col: 'waiting' });
    writeInboxRecord(w.db, { id: `rec-${id}`, kind: 'answer', card: { id, title: id }, answers: [{ id: 'q1', text: 'go' }], at, delivery: { status: 'sent', target: 't1' }, ...extra });
  };
  ask('quiet', '2026-12-10T14:00:00.000Z');       // 60 minutes ago, no reply
  ask('fresh', '2026-12-10T14:45:00.000Z');       // 15 minutes ago
  ask('replied', '2026-12-10T14:00:00.000Z');
  w.db.prepare("INSERT INTO replies (task_id, who, at, text) VALUES ('replied', 'Chief of staff', '2026-12-10T14:20:00.000Z', 'on it')").run();
  w.card('open-q', { prs: [], decision, col: 'waiting' }); // never answered: it waits on the user, not the agent
  const cards = ['quiet', 'fresh', 'replied', 'open-q'].map(id => ({ id, col: 'waiting' }));
  const flagged = () => Object.fromEntries(w.rules.decorate({ board: { cards } }).board.cards.filter(c => c.quietSince).map(c => [c.id, c.quietSince]));
  assert.deepEqual(flagged(), { quiet: '2026-12-10T14:00:00.000Z' });
  assert.equal(w.rules.decorate({ board: { cards } }).board.cards[0].col, 'waiting', 'flag only: the column is untouched');
});

// ---- sweep rules: answered decisions and ended terminals archive after quiet days; both ship off
const DAYS = n => new Date(Date.parse('2026-12-10T15:00:00Z') - n * 864e5).toISOString();
const sweepWorld = (cards, extra = {}) => { const w = world({ rulesOpts: { getCards: () => cards, ...extra } }); for (const c of cards) w.card(c.id, { title: c.title, col: c.col, prs: c.prs || [], terminal: c.terminal || null }); return w; };
const answered = (id, extra = {}) => ({ id, auto: 'decision', stream: 'widgets', title: id, col: 'done', status: 'Answered', nothingOwed: true, touchedAt: DAYS(4), updatedAt: DAYS(4), prs: [], ...extra });
const ended = (id, extra = {}) => ({ id, stream: 'widgets', title: id, col: 'idle', status: 'Parked', terminal: 't9', touchedAt: DAYS(4), updatedAt: DAYS(4), prs: [], ...extra });

test('the sweep rules ship off and take whole days only', async () => {
  const w = sweepWorld([answered('a'), ended('e')]);
  assert.equal(w.rules.settings().archive_answered_after_days, 0); assert.equal(w.rules.settings().archive_ended_terminals, false);
  assert.deepEqual(w.rules.plan(), [], 'off: nothing is planned');
  assert.deepEqual(await w.rules.sweep(), []);
  for (const bad of [-1, 1.5, '3', 400]) assert.match(w.rules.setSettings({ archive_answered_after_days: bad }).error, /whole number of days/, String(bad));
  assert.equal(w.rules.setSettings({ archive_answered_after_days: 3, archive_ended_terminals: true }).settings.archive_answered_after_days, 3);
  assert.match(w.rules.setSettings({ archive_ended_terminals: 3 }).error, /true or false/);
});

test('archive-answered archives a quiet answered card with the older rounds folded into it, and writes the stream line and the event', async () => {
  const cards = [answered('head'), answered('old-round', { collapsedInto: 'head' }), answered('fresh', { touchedAt: DAYS(1), updatedAt: DAYS(1) }),
    answered('has-pr', { col: 'review', nothingOwed: undefined }), answered('open-q', { col: 'waiting', status: 'Awaiting you', nothingOwed: undefined })];
  const w = sweepWorld(cards);
  w.rules.setSettings({ archive_answered_after_days: 3 });
  assert.deepEqual(w.rules.plan().map(p => [p.id, p.alsoArchives]), [['head', ['old-round']]], 'a folded round is never planned on its own');
  assert.deepEqual(await w.rules.sweep(), ['head']);
  await w.rules.idle();
  assert.deepEqual(w.q('SELECT task_id, by, reason FROM archive ORDER BY task_id'), [{ task_id: 'head', by: 'rule', reason: 'answered, nothing owed' }, { task_id: 'old-round', by: 'rule', reason: 'answered, nothing owed' }]);
  assert.deepEqual(w.q('SELECT id FROM tasks WHERE archived_at IS NULL ORDER BY id').map(r => r.id), ['fresh', 'has-pr', 'open-q']);
  const ev = w.q("SELECT actor, refs FROM events WHERE task_id = 'head' AND kind = 'card_resolved'");
  assert.equal(ev.length, 1); assert.equal(ev[0].actor, 'rule'); assert.equal(JSON.parse(ev[0].refs).rule, 'archive-answered');
  assert.match(w.stream(), /Done \d{4}-\d{2}-\d{2}: head; answered, nothing owed/);
});

test('archive-ended-terminal archives an agent card whose terminal stopped, but not a working one, one with a PR, or a recent one', async () => {
  const cards = [ended('gone'), ended('idle', { terminal: 't8' }), ended('working', { terminal: 't7' }), ended('pr', { prs: [{ repo: 'acme/widgets', n: 7, state: 'open' }] }), ended('recent', { touchedAt: DAYS(2), updatedAt: DAYS(2) }), ended('blocked', { col: 'blocked' })];
  const live = { agents: { t8: { state: 'idle' }, t7: { state: 'working' } } };
  const w = sweepWorld(cards, { getLive: () => live });
  w.rules.setSettings({ archive_ended_terminals: true });
  assert.deepEqual(w.rules.plan().map(p => p.id), ['gone', 'idle']);
  await w.rules.sweep(); await w.rules.idle();
  assert.deepEqual(w.q('SELECT task_id, by, reason FROM archive ORDER BY task_id'), [{ task_id: 'gone', by: 'rule', reason: 'agent finished; no PR' }, { task_id: 'idle', by: 'rule', reason: 'agent finished; no PR' }]);
  assert.equal(JSON.parse(w.q("SELECT refs FROM events WHERE task_id = 'gone' AND kind = 'card_resolved'")[0].refs).rule, 'archive-ended-terminal');
});

test('a dry run only logs what the sweep rules would archive', async () => {
  const w = sweepWorld([answered('a'), ended('e')], { dryRun: true });
  w.rules.setSettings({ archive_answered_after_days: 3, archive_ended_terminals: true });
  assert.deepEqual(await w.rules.sweep(), []);
  assert.deepEqual(w.q('SELECT task_id FROM archive'), []);
  assert.equal(w.lines.filter(l => /\(dry run\): would archive (a|e) by archive-(answered|ended-terminal)/.test(l)).length, 2);
});

// ---- the whole path through the server: a fake gh says the PR merged, the real deriver commits it ----
const view = state => ({ state, reviewDecision: '', url: 'https://github.com/acme/widgets/pull/7', title: 'Polish', mergeable: 'MERGEABLE', isDraft: false, mergeStateStatus: 'CLEAN', statusCheckRollup: [], latestReviews: [], headRefName: 'feat/x', headRefOid: 'abc', mergedAt: state === 'MERGED' ? '2026-12-10T14:00:00Z' : '0001-01-01T00:00:00Z', closedAt: '0001-01-01T00:00:00Z', updatedAt: '2026-12-10T14:00:00Z' });
const call = (port, path, method = 'GET', body) => fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}`, 'x-board-request': '1' }, body: body ? JSON.stringify(body) : undefined }).then(async r => ({ status: r.status, ...(await r.json()) }));
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise(r => setTimeout(r, 40)); } };

test('through the server: gh says the PR merged, the card is archived by the rule, the dirty worktree refuses, and POST /api/jobs/<id>/retry finishes it', async () => {
  const w = world();
  const dir = w.worktree('feat/x', { dirty: true });
  const root = join(w.base, 'board'); mkdirSync(join(root, 'cards'), { recursive: true }); mkdirSync(join(root, 'inbox'), { recursive: true }); mkdirSync(join(root, 'sessions'), { recursive: true });
  writeFileSync(join(root, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 'widgets', slug: 'widgets', group: 'Dialpad', name: 'Widgets' }], cards: [{ id: 'c1', stream: 'widgets', col: 'review', status: 'Awaiting review', title: 'Widget polish', branch: 'feat/x', updatedAt: '2026-12-10T10:00:00Z', prs: [{ repo: 'acme/widgets', n: 7, state: 'open' }], drawer: {} }] }));
  const dbFile = join(root, 'board.db'), seed = openDb(dbFile);
  importBoard(seed, { dir: root, streamsDir: w.streams, sessionsDir: join(root, 'sessions') }); seed.close();
  let state = 'OPEN';
  const runner = async (cmd, args) => {
    if (cmd !== 'gh') return { ok: false, error: 'no ' + cmd };
    if (args[0] === 'pr' && args[1] === 'view') return { ok: true, stdout: JSON.stringify(view(state)) };
    if (args[0] === 'api') return { ok: true, stdout: JSON.stringify({ data: { repository: { pullRequest: { isInMergeQueue: false, mergeQueueEntry: null, reviewThreads: { nodes: [] } } } } }) };
    return { ok: false, error: 'x' };
  };
  const board = await startBoard({ port: 0, dir: root, streamsDir: w.streams, sessions: join(root, 'sessions'), store: 'sqlite', db: dbFile, noBuild: true, noScribe: true, noDerive: true, runner, rules: { rememberBin: w.bin, worktreesRoot: w.root, hc: { get: async () => ({ ok: false, error: 'not_found' }), kill: async () => ({ ok: true }) } } });
  try {
    const st = await call(board.port, '/api/rules/settings');
    assert.deepEqual(st.settings, { archive_on_merge: true, stream_line_on_archive: true, cleanup_after_archive: true, archive_ended_terminals: false, archive_answered_after_days: 0, dryRun: false });
    assert.equal((await call(board.port, '/api/repo-event', 'POST', { repo: 'acme/widgets', branch: 'feat/x' })).status, 200); // open: nothing moves
    assert.equal((await call(board.port, '/api/state')).board.cards.find(c => c.id === 'c1').archived, undefined);

    state = 'MERGED';
    assert.equal((await call(board.port, '/api/repo-event', 'POST', { repo: 'acme/widgets', branch: 'feat/x' })).status, 200);
    const blocked = await until(async () => (await call(board.port, '/api/jobs?card=c1')).jobs.find(j => j.kind === 'worktree' && j.status === 'refused'));
    assert.match(blocked.detail, /scratch\.txt/);
    const card = (await call(board.port, '/api/state')).board.cards.find(c => c.id === 'c1');
    assert.equal(card.archived, undefined, 'restored by the refusal');
    assert.equal(card.col, 'waiting'); assert.equal(card.status, 'Cleanup blocked');
    assert.ok(card.moves.every(m => m.by === 'rule') && card.moves.length >= 2);

    unlinkSync(join(dir, 'scratch.txt'));
    const r = await call(board.port, `/api/jobs/${blocked.id}/retry`, 'POST');
    assert.equal(r.status, 200); assert.equal(r.job.id, blocked.id);
    const done = await until(async () => { const s = (await call(board.port, '/api/state')).board.cards.find(c => c.id === 'c1'); return s.archived && s; });
    assert.equal(done.archived.by, 'rule'); assert.equal(done.archived.reason, 'PR merged: acme/widgets#7');
    assert.ok(!existsSync(dir));
    assert.equal((await call(board.port, '/api/jobs/99999/retry', 'POST')).status, 400);

    const off = await call(board.port, '/api/rules/settings', 'POST', { archive_on_merge: false });
    assert.equal(off.settings.archive_on_merge, false);
    assert.equal((await call(board.port, '/api/rules/settings', 'POST', { bogus: true })).status, 400);
  } finally { await board.close(); }
  assert.match(w.stream(), /^Done \d{4}-\d{2}-\d{2}: Widget polish; PR merged: acme\/widgets#7$/m);
});

test('a card archived by the user (with a reason) or by an agent over MCP also gets its stream line', async () => {
  const w = world();
  const root = join(w.base, 'board'); for (const d of ['cards', 'inbox', 'sessions']) mkdirSync(join(root, d), { recursive: true });
  const hand = id => ({ id, stream: 'widgets', col: 'idle', status: 'Idle', title: `Card ${id}`, updatedAt: '2026-12-10T10:00:00Z', drawer: {} });
  writeFileSync(join(root, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 'widgets', slug: 'widgets', group: 'Dialpad', name: 'Widgets' }], cards: [hand('u1'), hand('u2')] }));
  const dbFile = join(root, 'board.db'), seed = openDb(dbFile);
  importBoard(seed, { dir: root, streamsDir: w.streams, sessionsDir: join(root, 'sessions') }); seed.close();
  const board = await startBoard({ port: 0, dir: root, streamsDir: w.streams, sessions: join(root, 'sessions'), store: 'sqlite', db: dbFile, noBuild: true, noScribe: true, noDerive: true, rules: { rememberBin: w.bin, worktreesRoot: w.root } });
  try {
    assert.equal((await call(board.port, '/api/archive', 'POST', { cardId: 'u1', archived: true, reason: 'Superseded by the new plan' })).status, 200);
    await until(() => /^Done \d{4}-\d{2}-\d{2}: Card u1; Superseded by the new plan$/m.test(w.stream()));
    assert.equal((await call(board.port, '/api/archive', 'POST', { cardId: 'u2', archived: true })).status, 200);
    await until(() => /^Done \d{4}-\d{2}-\d{2}: Card u2; archived$/m.test(w.stream()));
    // Restoring writes nothing: the work did finish.
    assert.equal((await call(board.port, '/api/archive', 'POST', { cardId: 'u2', archived: false })).status, 200);
    await new Promise(r => setTimeout(r, 200));
    assert.equal(w.stream().split('\n').filter(l => l.startsWith('Done ')).length, 2);
  } finally { await board.close(); }

  // The MCP archive tool hands the card, reason and mover to the server's callback, which writes the same line.
  const { callTool } = await import('../lib/mcp.mjs');
  const w2 = world(); w2.card();
  const seen = [];
  const r = callTool({ db: w2.db, store: true, onArchive: a => seen.push(a) }, 'board_archive_card', { cardId: 'c1', reason: 'The chief handled it.', by: 'lead:widgets' });
  assert.equal(r.isError, undefined);
  assert.deepEqual(seen, [{ archived: true, id: 'c1', reason: 'The chief handled it.', by: 'lead:widgets' }]);
  await w2.rules.onArchived(seen[0]);
  assert.match(w2.stream(), /^Done \d{4}-\d{2}-\d{2}: Widget polish; The chief handled it\.$/m);
});
