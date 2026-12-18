import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { callTool } from '../lib/mcp.mjs';
import { upsertTask } from '../lib/storewrites.mjs';
import { setMirrors } from '../lib/mirrors.mjs';
import { sweepPrs } from '../lib/prsweep.mjs';
import { markMergedDone } from '../lib/writers.mjs';

const roots = [];
after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

// A store with two efforts and a PR item on each. Built with SQL, so the tests do not depend on the writers they check.
function world() {
  const root = mkdtempSync(join(tmpdir(), 'board-writers-')); roots.push(root);
  const dir = join(root, 'board'), sessions = join(root, 'sessions'), streams = join(root, 'streams');
  for (const d of [dir, sessions, streams, join(dir, 'inbox'), join(dir, 'cards')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 'e', slug: 'e', group: 'Dialpad', name: 'E' }], cards: [] }));
  writeFileSync(join(streams, 'e.md'), '---\ntype: stream\nname: e\nstatus: active\nnext: PR #12 lands next\n---\n');
  const db = openDb(join(dir, 'board.db'));
  setMirrors(db, false);
  for (const [id, title] of [['sidebar', 'Sidebar'], ['town', 'Town lighting']]) db.prepare("INSERT INTO efforts (id, title, created_at, source, state, state_at) VALUES (?, ?, '2026-12-01', 'test', 'open', '2026-12-01')").run(id, title);
  const item = (id, effort, title, kind, keys = []) => {
    db.prepare("INSERT INTO tasks (id, effort_id, stage_id, title, source, data, item_kind, updated_at) VALUES (?, ?, 'todo', ?, 'store', '{}', ?, '2026-12-10')").run(id, effort, title, kind);
    for (const [k, key] of keys) db.prepare("INSERT INTO item_keys (kind, key, item_id, added_at) VALUES (?, ?, ?, '2026-12-10')").run(k, key, id);
  };
  item('pr-o-r-612', 'sidebar', 'Sidebar tokens', 'pr', [['pr', 'o/r#612']]);
  item('c-side', 'sidebar', 'Sidebar notes', 'todo');
  item('pr-o-r-700', 'town', 'Town lamp', 'pr', [['pr', 'o/r#700']]);
  return { root, dir, sessions, streams, db };
}
const tool = async (w, name, args) => {
  const r = await callTool({ db: w.db, store: true, dir: w.dir, sessions: w.sessions }, name, args);
  return { error: !!r.isError, text: r.content[0].text };
};
const count = (db, sql, ...p) => db.prepare(sql).get(...p).n;

test('add_item: an agent cannot make a second card for a PR that is on another card; the same effort gets that item back', async () => {
  const w = world();
  const before = count(w.db, 'SELECT COUNT(*) n FROM tasks');
  const other = await tool(w, 'add_item', { effort: 'sidebar', kind: 'pr', title: 'Lamp again', pr: 'o/r#700' });
  assert.equal(other.error, true);
  assert.match(other.text, /already on card "Town lighting"/);
  assert.equal(count(w.db, 'SELECT COUNT(*) n FROM tasks'), before, 'the refusal wrote nothing');
  const same = await tool(w, 'add_item', { effort: 'sidebar', kind: 'pr', title: 'Tokens again', pr: 'o/r#612', note: 'rebased' });
  assert.equal(same.error, false); assert.match(same.text, /already on the card: pr-o-r-612/);
  assert.equal(count(w.db, 'SELECT COUNT(*) n FROM tasks'), before);
  const fresh = await tool(w, 'add_item', { effort: 'sidebar', kind: 'pr', title: 'New PR', pr: 'o/r#613' });
  assert.equal(fresh.error, false, fresh.text);
  assert.equal(w.db.prepare("SELECT item_kind k FROM tasks WHERE id = 'pr-o-r-613'").get().k, 'pr');
  assert.equal(count(w.db, "SELECT COUNT(*) n FROM item_keys WHERE item_id = 'pr-o-r-613' AND key = 'o/r#613'"), 1);
});

test('request_review finds the item that carries the PR; it never guesses "the effort\'s only card", and a PR on another effort\'s card is refused', async () => {
  const w = world();
  await tool(w, 'start_effort', { effort: 'sidebar', role: 'worker', address: 't50' });
  const joined = await tool(w, 'request_review', { effort: 'sidebar', pr: 'o/r#612', note: 'tokens' });
  assert.equal(joined.error, false, joined.text);
  assert.match(joined.text, /joined pr-o-r-612/, 'two cards on the effort, and still the right one');
  const ev = w.db.prepare("SELECT task_id FROM events WHERE kind = 'pr' ORDER BY seq DESC").get();
  assert.equal(ev.task_id, 'pr-o-r-612');
  const taken = await tool(w, 'request_review', { effort: 'sidebar', pr: 'o/r#700' });
  assert.equal(taken.error, true); assert.match(taken.text, /already on card "Town lighting"/);
  const added = await tool(w, 'request_review', { effort: 'sidebar', pr: 'o/r#614', note: 'a new one' });
  assert.equal(added.error, false); assert.match(added.text, /added as pr-o-r-614/);
  assert.equal(w.db.prepare("SELECT effort_id e, item_kind k FROM tasks WHERE id = 'pr-o-r-614'").get().e, 'sidebar');
});

test('post_update: a fact on a card the board does not have is refused without an effort; with one it becomes an item on that effort', async () => {
  const w = world();
  const bare = await tool(w, 'post_update', { card: 'brand-new-card', kind: 'note', facts: 'something happened' });
  assert.equal(bare.error, true); assert.match(bare.text, /Name the effort/);
  assert.equal(count(w.db, "SELECT COUNT(*) n FROM tasks WHERE id = 'brand-new-card'"), 0);
  const ok = await tool(w, 'post_update', { card: 'brand-new-card', kind: 'note', facts: 'something happened', effort: 'town' });
  assert.equal(ok.error, false, ok.text);
  assert.deepEqual({ ...w.db.prepare("SELECT effort_id e, item_kind k FROM tasks WHERE id = 'brand-new-card'").get() }, { e: 'town', k: 'todo' });
  const known = await tool(w, 'post_update', { card: 'c-side', kind: 'note', facts: 'a fact on a card that exists' });
  assert.equal(known.error, false, known.text);
});

test('the sweep makes one item of two cards for one PR on one effort, and leaves a PR no card matches Unassigned instead of guessing a stream', async () => {
  const w = world();
  const card = (id, o = {}) => ({ id, stream: 'e', col: 'review', status: 'Awaiting review', title: `Card ${id}`, updatedAt: '2026-12-10T08:00:00.000Z', drawer: { changed: 'x' }, ...o });
  // The old sweep id and the current one for the same PR, both on the sidebar effort.
  for (const id of ['pr-r-17194', 'pr-o-r-17194']) {
    upsertTask(w.db, card(id, { prs: [{ n: 17194, repo: 'o/r', state: 'open' }] }), { source: 'card-file' });
    w.db.prepare("UPDATE tasks SET effort_id = 'sidebar' WHERE id = ?").run(id);
  }
  const open = (n, title) => ({ repo: 'o/r', number: n, state: 'open', title, headRefName: `b${n}`, url: `u${n}`, reviewDecision: '', isDraft: false, updatedAt: '2026-12-11T08:00:00Z', checks: { pass: 1, fail: 0, pending: 0 } });
  const listPrs = async () => ({ prs: [open(17194, 'Same PR'), open(12, 'A new thing')], errors: [] });
  await sweepPrs({ dir: w.dir, streamsDir: w.streams, db: w.db, listPrs });
  const rows = w.db.prepare("SELECT id, merged_into, archived_at FROM tasks WHERE id IN ('pr-r-17194', 'pr-o-r-17194') ORDER BY id").all().map(r => ({ ...r }));
  assert.deepEqual(rows, [{ id: 'pr-o-r-17194', merged_into: null, archived_at: null }, { id: 'pr-r-17194', merged_into: 'pr-o-r-17194', archived_at: null }]);
  const ev = w.db.prepare("SELECT actor_kind, op FROM events WHERE kind = 'op' AND op = 'merge_items'").get();
  assert.deepEqual({ ...ev }, { actor_kind: 'rule', op: 'merge_items' });
  const fresh = w.db.prepare("SELECT stream_id, effort_id FROM tasks WHERE id = 'pr-o-r-12'").get();
  assert.equal(fresh.stream_id, null, 'the stream file mentions #12, and the sweep did not read it as a placement');
  assert.equal(fresh.effort_id, null);
});

test('a merged PR marks its item done and archives nothing; a rule cannot mark an item that carries no PR', () => {
  const w = world();
  assert.equal(markMergedDone(w.db, 'pr-o-r-612', { reason: 'PR merged: o/r#612' }), true);
  const t = w.db.prepare("SELECT done_at, done_by, archived_at FROM tasks WHERE id = 'pr-o-r-612'").get();
  assert.ok(t.done_at); assert.equal(t.done_by, 'rule:archive-on-merge'); assert.equal(t.archived_at, null);
  assert.equal(count(w.db, 'SELECT COUNT(*) n FROM archive'), 0);
  assert.equal(markMergedDone(w.db, 'c-side'), false, 'a to-do with no PR is not done by a rule');
  assert.equal(w.db.prepare("SELECT done_at FROM tasks WHERE id = 'c-side'").get().done_at, null);
});
