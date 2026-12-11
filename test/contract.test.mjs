import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, rmSync, chmodSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { callTool, TOOLS, RETIRED } from '../lib/mcp.mjs';
import { flushMirrors } from '../lib/mirrors.mjs';
import { readEvents } from '../lib/events.mjs';
import { ingestDecisionFolders } from '../lib/decisiondocs.mjs';
import { loadPrLinks, withLinkedPrs } from '../lib/prlinks.mjs';
import { startBoard } from '../server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// Real git, independent of the machine's config.
Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const roots = [];
after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });
// Every test runs in its own temp folder: the database, the board folder, the sessions folder and the streams folder are all inside it.
function world() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'board-contract-'))); roots.push(root);
  const dir = join(root, 'board'), sessions = join(root, 'sessions'), streams = join(root, 'streams');
  for (const d of [dir, sessions, streams, join(dir, 'inbox'), join(dir, 'cards')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 'other', slug: 'other', group: 'Personal', name: 'Other' }], cards: [] }));
  writeFileSync(join(streams, 'other.md'), '---\ntype: stream\nname: other\nstatus: active\n---\n');
  const db = openDb(join(dir, 'board.db'));
  db.prepare("INSERT INTO streams (id, name, status) VALUES ('other', 'Other', 'active')").run();
  return { root, dir, sessions, streams, db, file: join(dir, 'board.db') };
}
const tool = async (w, name, args, extra = {}) => {
  const r = await callTool({ db: w.db, store: true, dir: w.dir, sessions: w.sessions, ...extra }, name, args);
  return { error: !!r.isError, text: r.content[0].text };
};
const card = (db, id, o = {}) => db.prepare("INSERT INTO tasks (id, stream_id, stage_id, title, status, owner, updated_at, effort_id) VALUES (?, 'other', 'building', ?, 'Building', 'agent', '2026-12-11T10:00:00.000Z', ?)").run(id, o.title || id, o.effort || null);
const calls = (db, where = '1 = 1', ...p) => db.prepare(`SELECT tool, source, role, terminal, args, ok, error FROM mcp_calls WHERE ${where} ORDER BY id`).all(...p).map(r => ({ ...r }));

// ---- call log ----
test('the dispatcher logs each MCP call with who called and a short summary; long text is cut and a credential is withheld', async () => {
  const w = world(); card(w.db, 't1');
  await tool(w, 'board_events', { task: 't1', limit: 3 });
  const long = 'x'.repeat(500), token = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6';
  assert.equal((await tool(w, 'post_update', { card: 't1', kind: 'note', facts: long })).error, false);
  const bad = await tool(w, 'board_event', { card: 't1', kind: 'note', facts: 'token ' + token });
  assert.equal(bad.error, true);
  const rows = calls(w.db);
  assert.deepEqual(rows.map(r => [r.tool, r.source, r.ok]), [['board_events', 'mcp', 1], ['post_update', 'mcp', 1], ['board_event', 'mcp', 0]], 'the name the caller used is the name logged');
  assert.match(rows[0].args, /task=t1/);
  assert.ok(rows[1].args.length <= 300 && !rows[1].args.includes(long), 'a long text is never kept whole');
  assert.ok(!JSON.stringify(rows).includes(token), 'a credential never reaches the log');
  assert.match(rows[2].args, /facts=\(withheld\)/);
  assert.match(rows[2].error, /credential-like/);
  const shown = await tool(w, 'board_calls', { tool: 'post_update' });
  assert.match(shown.text, /^1 calls/);
});

test('a wrapper script logs through the same function with source script, and works with the server stopped', () => {
  const w = world(); card(w.db, 't1'); w.db.close();
  const run = (script, ...a) => spawnSync(process.execPath, [join(ROOT, 'bin', script), ...a], { encoding: 'utf8', env: { ...process.env, BOARD_DIR: w.dir, BOARD_DB: w.file, BOARD_SESSIONS: w.sessions, BOARD_STREAMS: w.streams } });
  const ev = run('event.mjs', 't1', 'note', 'from a script'), rp = run('reply.mjs', 't1', 'a reply from a script');
  assert.equal(ev.status, 0, ev.stderr); assert.equal(rp.status, 0, rp.stderr);
  assert.equal(run('event.mjs', 't1', 'not-a-kind', 'nope').status, 1);
  const db = openDb(w.file);
  assert.deepEqual(calls(db).map(r => [r.tool, r.source, r.ok]), [['board_event', 'script', 1], ['board_reply', 'script', 1], ['board_event', 'script', 0]]);
  assert.match(calls(db)[0].args, /card=t1 kind=note facts=from a script/);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM events WHERE task_id = ?').get('t1').n, 1);
  db.close();
  const read = run('db.mjs', 'calls', '--tool', 'board_reply');
  assert.equal(read.status, 0, read.stderr);
  assert.match(read.stdout, /board_reply/); assert.doesNotMatch(read.stdout, /board_event/);
});

// ---- start_effort ----
test('start_effort creates an effort from a title, registers the role, stores the worktree link, and links no cards', async () => {
  const w = world(); card(w.db, 't1');
  const wt = join(w.root, 'wt'); mkdirSync(wt);
  const early = await tool(w, 'send_message', { to: 'lead:fix-the-sidebar-width', text: 'read the spec first', from: 'chief:dialpad' });
  assert.equal(early.error, false);
  const r = await tool(w, 'start_effort', { effort: 'Fix the sidebar width', role: 'lead', address: 't77', name: 'sidebar lead', branch: 'fix-sidebar', worktree: wt });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /^effort fix-the-sidebar-width \(created\) · lead:fix-the-sidebar-width held by t77 .* · 1 held message · worktree /);
  assert.deepEqual({ ...w.db.prepare('SELECT id, stream_id, title, source, parent_id FROM efforts WHERE id = ?').get('fix-the-sidebar-width') }, { id: 'fix-the-sidebar-width', stream_id: null, title: 'Fix the sidebar width', source: 'agent', parent_id: null });
  assert.deepEqual({ ...w.db.prepare("SELECT role, address, name, status FROM agents WHERE role = 'lead:fix-the-sidebar-width'").get() }, { role: 'lead:fix-the-sidebar-width', address: 't77', name: 'sidebar lead', status: 'active' });
  assert.deepEqual({ ...w.db.prepare('SELECT effort_id, path, branch, terminal FROM effort_worktrees').get() }, { effort_id: 'fix-the-sidebar-width', path: wt, branch: 'fix-sidebar', terminal: 't77' });
  assert.equal(w.db.prepare('SELECT effort_id FROM tasks WHERE id = ?').get('t1').effort_id, null, 'no card is linked for the agent');
});

test('start_effort joins an existing effort by id or alias without making another, and nests a sub-effort one level', async () => {
  const w = world();
  await tool(w, 'start_effort', { effort: 'Board rebuild', role: 'chief:dialpad', address: 't1' });
  w.db.prepare("INSERT INTO effort_aliases (alias, effort_id) VALUES ('old-board', 'board-rebuild')").run();
  const byId = await tool(w, 'start_effort', { effort: 'board-rebuild', role: 'worker', address: 't2' });
  const byAlias = await tool(w, 'start_effort', { effort: 'old-board', role: 'worker', address: 't3' });
  assert.match(byId.text, /^effort board-rebuild \(joined\) · worker/);
  assert.match(byAlias.text, /^effort board-rebuild \(joined\)/);
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM efforts').get().n, 1);
  assert.equal(w.db.prepare("SELECT COUNT(*) n FROM agents WHERE address IN ('t2', 't3')").get().n, 0, 'a worker holds no role');
  const sub = await tool(w, 'start_effort', { effort: 'Step four', role: 'worker', address: 't4', parent: 'old-board' });
  assert.equal(sub.error, false, sub.text);
  assert.equal(w.db.prepare("SELECT parent_id FROM efforts WHERE id = 'step-four'").get().parent_id, 'board-rebuild');
  const deeper = await tool(w, 'start_effort', { effort: 'Step four part', role: 'worker', address: 't5', parent: 'step-four' });
  assert.match(deeper.text, /nest one level/);
  assert.equal((await tool(w, 'start_effort', { effort: 'x y', role: 'boss', address: 't6' })).error, true);
});

test('start_effort refuses an id-like name that matches no effort, so a typo makes no stray effort', async () => {
  const w = world();
  await tool(w, 'start_effort', { effort: 'Board rebuild', role: 'chief:dialpad', address: 't1' });
  const typo = await tool(w, 'start_effort', { effort: 'board-rebuid', role: 'worker', address: 't2' });
  assert.equal(typo.error, true);
  assert.match(typo.text, /pass its title with spaces or capitals/);
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM efforts').get().n, 1);
  assert.equal((await tool(w, 'start_effort', { effort: 'Billing cleanup', role: 'worker', address: 't3' })).error, false);
});

// ---- finish ----
function gitWorld() {
  const w = world();
  const origin = join(w.root, 'origin.git'), primary = join(w.root, 'primary');
  git(w.root, 'init', '--bare', '-b', 'main', origin);
  git(w.root, 'init', '-b', 'main', primary);
  writeFileSync(join(primary, 'a.txt'), 'a\n'); git(primary, 'add', '.'); git(primary, 'commit', '-m', 'first');
  git(primary, 'remote', 'add', 'origin', origin); git(primary, 'push', '-u', 'origin', 'main');
  let n = 0;
  const worktree = branch => { const dir = join(w.root, `wt-${branch}`); git(primary, 'worktree', 'add', '-b', branch, dir, 'main'); return dir; };
  const commit = dir => { writeFileSync(join(dir, `c${++n}.txt`), 'x\n'); git(dir, 'add', '.'); git(dir, 'commit', '-m', 'work'); };
  return { ...w, origin, primary, worktree, commit, remoteBranches: () => git(origin, 'branch', '--list').split('\n').map(s => s.trim()).filter(Boolean) };
}
const outcomeEvents = (db, effort) => db.prepare("SELECT kind, facts FROM events WHERE stream_id = ? AND facts LIKE 'Finished%'").all(effort).map(r => ({ ...r }));

test('finish refuses a dirty worktree and an unpushed branch, records nothing, never pushes, and says what is missing', async () => {
  const g = gitWorld();
  const dir = g.worktree('feat-a');
  await tool(g, 'start_effort', { effort: 'Feature a', role: 'lead', address: 't9', worktree: dir, branch: 'feat-a' });
  writeFileSync(join(dir, 'new.txt'), 'draft\n');
  const dirty = await tool(g, 'finish', { effort: 'feature-a', outcome: 'shipped', note: 'done' });
  assert.equal(dirty.error, true);
  assert.match(dirty.text, /uncommitted or untracked changes.*new\.txt/);
  assert.match(dirty.text, /Nothing was recorded or removed/);
  git(dir, 'add', '.'); git(dir, 'commit', '-m', 'work');
  const before = g.remoteBranches();
  const unpushed = await tool(g, 'finish', { effort: 'feature-a', outcome: 'shipped', note: 'done' });
  assert.equal(unpushed.error, true);
  assert.match(unpushed.text, /no upstream branch|not pushed/);
  assert.match(unpushed.text, /finish never pushes/);
  assert.deepEqual(g.remoteBranches(), before, 'finish pushed nothing');
  assert.ok(existsSync(dir), 'the worktree is still there');
  assert.deepEqual(outcomeEvents(g.db, 'feature-a'), [], 'a refused finish records no outcome');
  assert.equal(g.db.prepare('SELECT COUNT(*) n FROM effort_worktrees').get().n, 1, 'the link stays');
});

test('finish removes a clean, pushed worktree through the guard and records the outcome; discarded work is still held back by unpushed commits', async () => {
  const g = gitWorld();
  const dir = g.worktree('feat-b');
  await tool(g, 'start_effort', { effort: 'Feature b', role: 'worker', address: 't10', worktree: dir, branch: 'feat-b' });
  g.commit(dir); git(dir, 'push', '-u', 'origin', 'feat-b');
  const pushed = g.remoteBranches();
  const done = await tool(g, 'finish', { effort: 'feature-b', outcome: 'shipped', note: 'PR opened and merged' });
  assert.equal(done.error, false, done.text);
  assert.match(done.text, /finished \(shipped\): removed /);
  assert.ok(!existsSync(dir), 'the worktree is gone');
  assert.doesNotMatch(git(g.primary, 'worktree', 'list'), /feat-b/);
  assert.deepEqual(outcomeEvents(g.db, 'feature-b'), [{ kind: 'done', facts: 'Finished (shipped): PR opened and merged' }]);
  assert.equal(g.db.prepare('SELECT COUNT(*) n FROM effort_worktrees').get().n, 0, 'the link goes with the worktree');
  assert.deepEqual(g.remoteBranches(), pushed, 'nothing was pushed by finish');

  const d2 = g.worktree('feat-c');
  await tool(g, 'start_effort', { effort: 'Feature c', role: 'worker', address: 't11', worktree: d2 });
  g.commit(d2);
  const discarded = await tool(g, 'finish', { effort: 'feature-c', outcome: 'discarded', note: 'dropped the idea' });
  assert.equal(discarded.error, true);
  assert.match(discarded.text, /no force option/);
  assert.ok(existsSync(d2));
});

test('finish with no worktree just records the outcome; an unknown outcome or effort is refused', async () => {
  const w = world();
  await tool(w, 'start_effort', { effort: 'Talk only', role: 'worker', address: 't12' });
  const r = await tool(w, 'finish', { effort: 'talk-only', outcome: 'handoff', note: 'next owner reads the plan' });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /no worktree to remove/);
  assert.deepEqual(outcomeEvents(w.db, 'talk-only'), [{ kind: 'note', facts: 'Finished (handoff): next owner reads the plan' }]);
  assert.equal((await tool(w, 'finish', { effort: 'talk-only', outcome: 'abandoned' })).error, true);
  assert.equal((await tool(w, 'finish', { effort: 'nope', outcome: 'shipped' })).error, true);
});

// ---- send_message and check_inbox ----
test('a message to a role waits in the inbox while nobody holds it, shows in the ledger, and check_inbox hands it over once', async () => {
  const w = world();
  await tool(w, 'start_effort', { effort: 'Sidebar', role: 'worker', address: 't20' });
  const sent = await tool(w, 'send_message', { to: 'lead:sidebar', text: 'the spec moved to plan v2', from: 't20', effort: 'sidebar' });
  assert.equal(sent.error, false, sent.text);
  assert.match(sent.text, /held/);
  const row = w.db.prepare("SELECT kind, status, role, read_at FROM inbox WHERE kind = 'message'").get();
  assert.deepEqual({ ...row }, { kind: 'message', status: 'held', role: 'lead:sidebar', read_at: null });
  const fact = w.db.prepare("SELECT kind, actor, facts FROM events WHERE stream_id = 'sidebar' AND kind = 'agent'").get();
  assert.equal(fact.actor, 't20'); assert.match(fact.facts, /^Message from t20 to lead:sidebar: the spec moved to plan v2/);
  flushMirrors(w.db, { dir: w.dir, kinds: ['events'] });
  assert.deepEqual(readEvents(join(w.dir, 'events.jsonl')).errors, [], 'a card-less fact never reaches events.jsonl as a broken line');

  const first = await tool(w, 'check_inbox', { role: 'lead:sidebar' });
  assert.match(first.text, /^1 message\n.*from t20 · effort sidebar\n  the spec moved to plan v2/);
  assert.match((await tool(w, 'check_inbox', { role: 'lead:sidebar' })).text, /^0 messages/);
  assert.notEqual(w.db.prepare("SELECT read_at FROM inbox WHERE kind = 'message'").get().read_at, null);
});

test('an address reads for the roles it holds and for messages sent to it directly; bad addresses and secrets are refused', async () => {
  const w = world();
  await tool(w, 'start_effort', { effort: 'Sidebar', role: 'lead', address: 't30' });
  await tool(w, 'send_message', { to: 'lead:sidebar', text: 'for the lead', from: 'chief:dialpad' });
  await tool(w, 'send_message', { to: 't30', text: 'for the terminal', from: 'chief:dialpad' });
  await tool(w, 'send_message', { to: 'chief:ada', text: 'for someone else', from: 'chief:dialpad' });
  const r = await tool(w, 'check_inbox', { address: 't30' });
  assert.match(r.text, /^2 messages/);
  assert.match(r.text, /for the lead/); assert.match(r.text, /for the terminal/); assert.doesNotMatch(r.text, /someone else/);
  assert.equal((await tool(w, 'send_message', { to: 'not a target', text: 'x' })).error, true);
  assert.equal((await tool(w, 'send_message', { to: 't30', text: '' })).error, true);
  assert.equal((await tool(w, 'send_message', { to: 't30', text: 'key ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6' })).error, true);
  assert.equal((await tool(w, 'check_inbox', {})).error, true);
});

// ---- submit_proposal ----
const SUMMARY = '**Build the sidebar on tokens.**\n- **Scope:** the sidebar only.\n- **Cost:** about a day.';
test('submit_proposal makes a decision card with one accept, change or stop question and a notes field, attached to the effort', async () => {
  const w = world();
  await tool(w, 'start_effort', { effort: 'Sidebar', role: 'lead', address: 't40' });
  const r = await tool(w, 'submit_proposal', { effort: 'sidebar', title: 'Sidebar on tokens', text: SUMMARY });
  assert.equal(r.error, false, r.text);
  const id = /^(decision:\S+): proposal/.exec(r.text)[1];
  const task = w.db.prepare('SELECT effort_id, source, title, data FROM tasks WHERE id = ?').get(id);
  assert.equal(task.effort_id, 'sidebar'); assert.equal(task.source, 'decision'); assert.equal(task.title, 'Proposal: Sidebar on tokens');
  const dec = JSON.parse(task.data).decision;
  assert.equal(dec.summary, SUMMARY);
  assert.deepEqual(dec.open, ['direction'], 'one required question');
  assert.deepEqual(dec.items.find(i => i.id === 'direction').options.map(o => o.id), ['accept', 'change', 'stop']);
  assert.equal(dec.items.find(i => i.id === 'notes').type, 'text');
  const folder = join(w.sessions, id.slice('decision:'.length).split('/')[0], 'decisions', id.split('/')[1]);
  assert.equal(JSON.parse(readFileSync(join(folder, 'decisions.json'), 'utf8')).title, 'Proposal: Sidebar on tokens', 'the mirror wrote the folder copy');
  assert.equal(ingestDecisionFolders(w.db, w.sessions).removed, 0, 'the next scan keeps the card');
  assert.ok(w.db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(id));
  assert.equal((await tool(w, 'submit_proposal', { effort: 'sidebar', title: 'Again', text: 'just prose, no structure' })).error, true);
  assert.equal((await tool(w, 'submit_proposal', { effort: 'nope', title: 'x', text: SUMMARY })).error, true);
  assert.equal(w.db.prepare("SELECT COUNT(*) n FROM tasks WHERE source = 'decision'").get().n, 1);
});

// ---- request_review ----
test('request_review records a pr event that joins the PR to the effort\'s card; with several cards it asks for one', async () => {
  const w = world();
  await tool(w, 'start_effort', { effort: 'Sidebar', role: 'lead', address: 't50' });
  card(w.db, 'c-side', { effort: 'sidebar' });
  const r = await tool(w, 'request_review', { effort: 'sidebar', pr: 'dialpad/design#612', note: 'tokens and the new width' });
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /attached to c-side/);
  const ev = w.db.prepare("SELECT kind, task_id, stream_id, facts, refs FROM events WHERE kind = 'pr'").get();
  assert.deepEqual([ev.kind, ev.task_id, ev.stream_id, ev.facts], ['pr', 'c-side', 'sidebar', 'Review requested on dialpad/design#612: tokens and the new width']);
  assert.equal(JSON.parse(ev.refs).pr, 'dialpad/design#612');
  const cards = withLinkedPrs([{ id: 'c-side', prs: [] }, { id: 'other', prs: [] }], loadPrLinks({ db: w.db }));
  assert.deepEqual(cards.map(c => c.prs.map(p => `${p.repo}#${p.n}`)), [['dialpad/design#612'], []]);

  card(w.db, 'c-side-2', { effort: 'sidebar' });
  const two = await tool(w, 'request_review', { effort: 'sidebar', pr: 'dialpad/design#613' });
  assert.match(two.text, /name one with card/);
  assert.equal(w.db.prepare("SELECT task_id FROM events WHERE kind = 'pr' ORDER BY seq DESC").get().task_id, null);
  const named = await tool(w, 'request_review', { effort: 'sidebar', pr: 'dialpad/design#613', card: 'c-side-2' });
  assert.match(named.text, /attached to c-side-2/);
  assert.equal((await tool(w, 'request_review', { effort: 'sidebar', pr: 'not a pr' })).error, true);
});

// ---- aliases and retired tools ----
test('a new name reaches the same handler as the old one, and both are listed', async () => {
  const w = world(); card(w.db, 't1');
  assert.ok(['post_update', 'board_event', 'raise_decision', 'board_ask', 'search_history', 'board_search'].every(n => TOOLS.some(t => t.name === n)));
  assert.match(TOOLS.find(t => t.name === 'board_event').description, /^Deprecated name, use post_update/);
  assert.equal((await tool(w, 'post_update', { card: 't1', kind: 'note', facts: 'through the new name' })).error, false);
  assert.equal(w.db.prepare("SELECT facts FROM events WHERE task_id = 't1'").get().facts, 'through the new name');
  assert.equal((await tool(w, 'search_history', { query: 'through' })).text, (await tool(w, 'board_search', { query: 'through' })).text);
  assert.deepEqual(await tool(w, 'raise_decision', { cardId: 't1', questions: [] }), await tool(w, 'board_ask', { cardId: 't1', questions: [] }));
});

test('each retired tool is gone from the list and answers with why, and changes nothing', async () => {
  const w = world(); card(w.db, 't1');
  for (const name of RETIRED) {
    assert.ok(!TOOLS.some(t => t.name === name), `${name} is not listed`);
    const r = await tool(w, name, { cardId: 't1', reason: 'x', until: '2030-01-01T00:00:00Z' });
    assert.equal(r.error, true);
    assert.match(r.text, /archive, hold and placement belong to the board's rules and the user/);
    assert.match(r.text, /call finish|finish/);
  }
  const t = w.db.prepare('SELECT archived_at, hold_until FROM tasks WHERE id = ?').get('t1');
  assert.deepEqual({ ...t }, { archived_at: null, hold_until: null });
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM archive').get().n, 0);
});

// ---- through the real server ----
function fakeHc(root) {
  mkdirSync(join(root, 'live'), { recursive: true });
  const bin = join(root, 'hc');
  writeFileSync(bin, `#!/bin/sh
D='${root}'
case "$1" in
  get) if [ -e "$D/live/$2" ]; then echo '{"state":"live"}'; else echo "no terminal $2" >&2; exit 1; fi ;;
  ls) printf '{"terminals":['; sep=''; for f in "$D"/live/*; do [ -e "$f" ] || continue; printf '%s{"address":"%s","state":"live"}' "$sep" "$(basename "$f")"; sep=','; done; printf ']}\\n' ;;
  send) printf '%s\\t%s\\n' "$3" "$5" >> "$D/sent.log" ;;
esac
`);
  chmodSync(bin, 0o755);
  return {
    bin,
    up: (...a) => a.forEach(x => writeFileSync(join(root, 'live', x), '')),
    down: (...a) => a.forEach(x => { try { unlinkSync(join(root, 'live', x)); } catch { /* already down */ } }),
    sent: () => (existsSync(join(root, 'sent.log')) ? readFileSync(join(root, 'sent.log'), 'utf8').trim().split('\n').filter(Boolean).map(l => l.split('\t')) : []),
  };
}
const rpc = (port, message) => new Promise((ok, no) => {
  const req = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } },
    res => { let body = ''; res.setEncoding('utf8'); res.on('data', c => { body += c; }); res.on('end', () => { const line = body.split('\n').filter(l => l.startsWith('data: ')).pop(); ok(JSON.parse(line ? line.slice(6) : body)); }); });
  req.on('error', no); req.end(JSON.stringify(message));
});
const until = async (fn, ms = 8000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out'); await new Promise(r => setTimeout(r, 50)); } };

test('through the server: a message is typed into the live holder, a held one goes out when its role is taken, and the call log shows the calls', async () => {
  const w = world(); w.db.close();
  const seed = openDb(w.file); importBoard(seed, { dir: w.dir, streamsDir: w.streams, sessionsDir: w.sessions }); seed.close();
  const hc = fakeHc(join(w.root, 'hc')); hc.up('tchief', 'tlead');
  const oldBin = process.env.HC_BIN, oldSweep = process.env.BOARD_HELD_SWEEP_MS;
  process.env.HC_BIN = hc.bin; process.env.BOARD_HELD_SWEEP_MS = '150';
  const board = await startBoard({ port: 0, dir: w.dir, sessions: w.sessions, streamsDir: w.streams, store: 'sqlite', db: w.file, chief: 'tchief', adaChief: 'tada', noDerive: true, noBuild: true, noScribe: true });
  const call = (name, args) => rpc(board.port, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }).then(r => r.result);
  try {
    const started = await call('start_effort', { effort: 'Sidebar', role: 'lead', address: 'tlead' });
    assert.ok(!started.isError, started.content[0].text);
    const live = await call('send_message', { to: 'lead:sidebar', text: 'plan v2 is ready', from: 'chief:dialpad', effort: 'sidebar' });
    assert.match(live.content[0].text, /typed into tlead/);
    assert.match(hc.sent().find(x => x[0] === 'tlead')[1], /^BOARD MESSAGE from=chief:dialpad effort=sidebar text=plan v2 is ready/);

    const held = await call('send_message', { to: 'chief:ada', text: 'ada review is waiting', from: 'lead:sidebar' });
    assert.match(held.content[0].text, /held/);
    assert.equal(hc.sent().filter(x => x[0] === 'tada').length, 0);
    hc.up('tada');
    await until(() => hc.sent().some(x => x[0] === 'tada' && /ada review is waiting/.test(x[1])));

    const log = await call('board_calls', { limit: 10 });
    assert.match(log.content[0].text, /send_message · mcp · chief:dialpad/);
    assert.match(log.content[0].text, /start_effort · mcp · lead/);
  } finally { await board.close(); if (oldBin === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = oldBin; if (oldSweep === undefined) delete process.env.BOARD_HELD_SWEEP_MS; else process.env.BOARD_HELD_SWEEP_MS = oldSweep; }
});
