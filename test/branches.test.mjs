import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { importBranches, deriveBranchItems, branchWindow } from '../lib/branches.mjs';
import { deriveItems, listItems } from '../lib/items.mjs';
import { combinedQueue } from '../lib/efforts.mjs';

const row = (over = {}) => ({
  repo: 'ada', org: 'ada', effort: null, branch: 'b', worktree: '/w', base: 'main', stacked_on: null,
  dirty: false, ahead: 1, behind: 0, pushed: true, pr: null,
  ownership: { terminals: [], servers: [] }, stage: 'ready', merged_by: null, conflict: false,
  next: { action: null, who: 'none', batch: null }, close_out_candidate: false, merge_mode: null, ...over,
});
const me = over => row({ next: { action: 'x', who: 'me', batch: null }, ...over });
const load = rows => { const db = openDb(':memory:'); importBranches(db, rows); return db; };
const branchItems = db => deriveBranchItems(db);
const titles = db => Object.fromEntries(branchItems(db).map(i => [i.title, i]));

test('a branches import is idempotent: a re-import updates, never duplicates', () => {
  const db = openDb(':memory:');
  const rows = [row({ branch: 'a' }), row({ branch: 'b', repo: 'dialtone' })];
  assert.deepEqual(importBranches(db, rows), { inserted: 2, updated: 0, events: 0 });
  assert.deepEqual(importBranches(db, rows), { inserted: 0, updated: 2, events: 0 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM branches').get().n, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'branch_stage'").get().n, 0, 'no stage change, no event');
  db.close();
});

test('only who = me becomes an item', () => {
  const db = load([
    me({ branch: 'mine', next: { action: 'keep or drop', who: 'me', batch: 'quiet-keep-or-drop' } }),
    row({ branch: 'agent', next: { action: 'keep or drop', who: 'agent', batch: 'quiet-keep-or-drop' } }),
    row({ branch: 'nobody' }),
  ]);
  deriveItems(db);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM items WHERE source = 'branch'").get().n, 1);
  assert.match(db.prepare("SELECT title FROM items WHERE source = 'branch'").get().title, /^Keep or drop 1 quiet branch$/);
  db.close();
});

test('the four batches are one item each, with their counts', () => {
  const db = load([
    me({ branch: 'm1', stage: 'approved', next: { action: 'queue it', who: 'me', batch: 'queue-approved' } }),
    me({ branch: 'm2', stage: 'approved', next: { action: 'queue it', who: 'me', batch: 'queue-approved' } }),
    me({ branch: 'c1', stage: 'merged', close_out_candidate: true, next: { action: 'close out', who: 'me', batch: 'close-out-merged' } }),
    me({ branch: 'q1', next: { action: 'keep or drop', who: 'me', batch: 'quiet-keep-or-drop' } }),
    me({ branch: 'q2', next: { action: 'drop', who: 'me', batch: 'quiet-drop' } }),
    me({ branch: 'u1', stage: 'merged', pr: { number: 9, state: 'MERGED', merged_at: '2026-12-01T00:00:00Z' }, next: { action: 'clean up then close', who: 'me', batch: null } }),
  ]);
  const t = titles(db);
  assert.ok(t['Merge 2 approved PRs']);
  assert.ok(t['Close out 1 merged branch']);
  assert.ok(t['Keep or drop 2 quiet branches']);
  assert.ok(t['Unshipped work']);
  assert.equal(Object.keys(t).length, 4, 'one item per batch, not one per branch');
  assert.deepEqual(t['Merge 2 approved PRs'].payload.branches.map(b => b.branch), ['m1', 'm2']);
  assert.equal(t['Unshipped work'].payload.branches[0].pr, 9);
  db.close();
});

test('one item per PR for its review threads, every drafted reply in the payload', () => {
  const db = load([
    me({ branch: 'r1', pr: { number: 42, state: 'OPEN', url: 'https://x/pull/42', unresolved_threads: 2, threads: [{ text: 'Why this width?', suggested: 'Because the panel is 240px.' }, { text: 'Rename this.' }] } }),
    me({ branch: 'r2', pr: { number: 43, threads: [{ text: 'One call here.' }] } }),
  ]);
  const list = branchItems(db);
  assert.equal(list.length, 2, 'one item per PR, not one per thread');
  const a = list.find(i => i.payload.pr === 42);
  assert.equal(a.title, 'Answer 2 review threads on ada #42');
  assert.equal(a.payload.count, 2);
  assert.deepEqual(a.payload.threads, [{ author: null, text: 'Why this width?', suggested: 'Because the panel is 240px.' }, { author: null, text: 'Rename this.', suggested: null }]);
  assert.equal(a.payload.suggested, 'Because the panel is 240px.', 'the first thread stays for an older reader');
  assert.equal(list.find(i => i.payload.pr === 43).title, 'Answer 1 review thread on ada #43');
  db.close();
});

test('thread_authors rows become author/comment/drafted reply, and the item names the card to send on', () => {
  const db = load([
    me({ branch: 'r1', effort: 'eff-a', pr: { number: 42, state: 'OPEN', thread_authors: [
      { author: 'ana', kind: 'reviewer', excerpt: 'Why this width?', suggested: 'Because the panel is 240px.' },
      { author: 'ada-auto-review', kind: 'bot', excerpt: 'Rename this.', suggested: null },
    ] } }),
  ]);
  db.prepare("INSERT INTO streams (id, name, status) VALUES ('eff-a', 'Eff A', 'active')").run();
  db.prepare("INSERT INTO tasks (id, stream_id, stage_id, title) VALUES ('card-1', 'eff-a', 'review', 'A card')").run();
  db.prepare("INSERT INTO prs (task_id, repo, n, state) VALUES ('card-1', 'ada', 42, 'open')").run();
  const item = branchItems(db).find(i => i.payload.kind === 'threads');
  assert.deepEqual(item.payload.threads, [
    { author: 'ana', text: 'Why this width?', suggested: 'Because the panel is 240px.' },
    { author: 'ada-auto-review', text: 'Rename this.', suggested: null },
  ]);
  assert.equal(item.payload.cardId, 'card-1', 'the card that carries the PR is where an approved reply goes');
  db.close();
});

test('the effort window: ada-* is live, another effort is today, no effort is today', () => {
  assert.equal(branchWindow('ada-byron-review'), 'live');
  assert.equal(branchWindow('dialtone-resizable'), 'today');
  assert.equal(branchWindow(null), 'today');
  assert.equal(branchWindow('some-stream', 'paused'), 'paused', 'a stream may still name its own window');
  const db = load([
    me({ branch: 'a', effort: 'ada-x', pr: { number: 1, threads: [{ text: 'a' }] } }),
    me({ branch: 'b', effort: 'other', pr: { number: 2, threads: [{ text: 'b' }] } }),
    me({ branch: 'c', effort: null, pr: { number: 3, threads: [{ text: 'c' }] } }),
  ]);
  const byThread = Object.fromEntries(branchItems(db).map(i => [i.payload.thread, i.payload.effectiveWindow]));
  assert.deepEqual(byThread, { a: 'live', b: 'today', c: 'today' });
  db.close();
});

test('a cross-effort batch is always today, even when one of its branches is in a live effort', () => {
  const db = load([
    me({ branch: 'm1', effort: 'ada-live', stage: 'approved', next: { action: 'queue it', who: 'me', batch: 'queue-approved' } }),
    me({ branch: 'm2', effort: 'other', stage: 'approved', next: { action: 'queue it', who: 'me', batch: 'queue-approved' } }),
  ]);
  const merge = branchItems(db).find(i => i.payload.kind === 'merge');
  assert.equal(merge.payload.window, 'today');
  assert.equal(merge.payload.effectiveWindow, 'today');
  db.close();
});

test('a stage change writes one branch_stage event; the same stage again writes none', () => {
  const db = openDb(':memory:');
  importBranches(db, [me({ branch: 's', effort: 'dialtone-resizable', stage: 'ready' })]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'branch_stage'").get().n, 0, 'the first import has nothing to compare');
  importBranches(db, [me({ branch: 's', effort: 'dialtone-resizable', stage: 'ready' })]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'branch_stage'").get().n, 0);
  importBranches(db, [me({ branch: 's', effort: 'dialtone-resizable', stage: 'approved' })]);
  const ev = db.prepare("SELECT kind, stream_id, facts FROM events WHERE kind = 'branch_stage'").all();
  assert.equal(ev.length, 1);
  assert.equal(ev[0].stream_id, 'dialtone-resizable');
  assert.equal(ev[0].facts, 'branch ada s: ready -> approved');
  importBranches(db, [me({ branch: 's', effort: 'dialtone-resizable', stage: 'approved' })]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'branch_stage'").get().n, 1, 'a re-import with the same stage adds nothing');
  db.close();
});

test('the combined queue mixes cards and branch items in one window order', () => {
  const efforts = [
    { id: 'today', name: 'Today', window: 'today', rank: 1, tasks: [] },
    { id: 'live', name: 'Live', window: 'live', rank: 0, tasks: [{ id: 'c1', title: 'Card one', required: 1, waitingSince: '2026-12-08T10:00:00Z', carriedOver: false, review: false }] },
  ];
  const branchItems = [
    { id: 7, source: 'branch', sourceId: 'ada:x', title: 'Merge 2 approved PRs', streamId: 'today', at: '2026-12-08T09:00:00Z', payload: { effectiveWindow: 'today', carriedOver: false } },
    { id: 8, source: 'branch', sourceId: 'ada:y', title: 'Review thread', streamId: 'live', at: '2026-12-08T10:30:00Z', payload: { effectiveWindow: 'live', carriedOver: false } },
  ];
  const q = combinedQueue(efforts, branchItems, { now: new Date('2026-12-08T12:00:00Z') });
  assert.deepEqual(q.map(r => r.kind), ['card', 'branch', 'branch']);
  assert.equal(q[1].title, 'Review thread', 'live branch before today branch');
  assert.deepEqual(q.map(r => r.rank), [0, 1, 2]);
});

// ---- live PR state gates the queue ----
const threadRow = (n, over = {}) => me({ branch: `t${n}`, pr: { number: n, state: 'OPEN', url: `https://github.com/AdaSupport/monorepo/pull/${n}`, unresolved_threads: 1, threads: [{ author: 'a', text: 'q' }] }, ...over });

test('a branch item whose live PR is merged or closed is left out of the queue input', async () => {
  const { liveGate } = await import('../lib/branches.mjs');
  const db = load([threadRow(1), threadRow(2), threadRow(3)]);
  const items = branchItems(db).map(i => ({ ...i, id: i.sourceId }));
  const live = { 'AdaSupport/monorepo#1': { state: 'merged' }, 'AdaSupport/monorepo#2': { state: 'closed' }, 'AdaSupport/monorepo#3': { state: 'open' } };
  const r = liveGate(items, live);
  assert.deepEqual(r.items.map(i => i.payload.pr), [3]);
  assert.deepEqual(r.dropped.map(d => d.pr).sort(), [1, 2]);
  db.close();
});

test('a branch item with no live entry or no url stays: it cannot be checked, so it is counted as unchecked', async () => {
  const { liveGate } = await import('../lib/branches.mjs');
  const db = load([threadRow(4), me({ branch: 'nourl', pr: { number: 9, state: 'OPEN', unresolved_threads: 1, threads: [{ author: 'a', text: 'q' }] } })]);
  const items = branchItems(db);
  const r = liveGate(items, {});
  assert.equal(r.items.length, 2);
  assert.equal(r.unchecked, 2);
  db.close();
});

test('a merge batch loses its merged members and is retitled; an emptied batch disappears', async () => {
  const { liveGate } = await import('../lib/branches.mjs');
  const q = n => me({ branch: `q${n}`, pr: { number: n, state: 'OPEN', url: `https://github.com/AdaSupport/monorepo/pull/${n}` }, next: { action: 'merge', who: 'me', batch: 'queue-approved' } });
  const db = load([q(10), q(11)]);
  const items = branchItems(db);
  const one = liveGate(items, { 'AdaSupport/monorepo#10': { state: 'merged' }, 'AdaSupport/monorepo#11': { state: 'approved' } });
  assert.equal(one.items.length, 1);
  assert.equal(one.items[0].title, 'Merge 1 approved PR');
  assert.equal(one.items[0].payload.count, 1);
  const none = liveGate(items, { 'AdaSupport/monorepo#10': { state: 'merged' }, 'AdaSupport/monorepo#11': { state: 'closed' } });
  assert.equal(none.items.length, 0);
  db.close();
});

test('a refetched PR updates the ledger row whose repo is an alias, matched by the PR url', async () => {
  const { updateBranchFromPr } = await import('../lib/branches.mjs');
  const db = load([threadRow(20)]);
  const r = updateBranchFromPr(db, { repo: 'AdaSupport/monorepo', branch: 'jh/other-name', number: 20, value: { state: 'merged', updatedAt: '2026-12-09T10:00:00Z' }, source: 'notifications' });
  assert.equal(r.updated, 1);
  const rows = db.prepare('SELECT repo, branch, stage FROM branches').all();
  assert.equal(rows.length, 1, 'no new row under the slug');
  assert.equal(rows[0].repo, 'ada');
  assert.equal(rows[0].stage, 'merged');
  db.close();
});

test('queuePrKeys names the PRs behind the queue rows: branch items, batch members, card links', async () => {
  const { queuePrKeys } = await import('../lib/branches.mjs');
  const items = [
    { sourceId: 's1', payload: { kind: 'threads', url: 'https://github.com/o/r/pull/1' } },
    { sourceId: 's2', payload: { kind: 'merge', branches: [{ url: 'https://github.com/o/r/pull/2' }, { url: 'https://github.com/o/r/pull/3' }, { url: null }] } },
  ];
  const cards = [{ id: 'c1', prs: [{ repo: 'o/r', n: 4 }, { n: 9 }] }, { id: 'c2', prs: [{ repo: 'o/q', n: 5 }] }];
  const queue = [{ kind: 'branch', sourceId: 's1' }, { kind: 'branch', sourceId: 's2' }, { kind: 'card', cardId: 'c1' }, { kind: 'batch', cards: [{ cardId: 'c2' }] }, { kind: 'card', cardId: 'gone' }];
  assert.deepEqual(queuePrKeys({ queue, items, cards }).sort(), ['o/q#5', 'o/r#1', 'o/r#2', 'o/r#3', 'o/r#4']);
});

test('an item the live check could not verify lists its ledger rows, and a verified one carries nothing extra', async () => {
  const { liveGate } = await import('../lib/branches.mjs');
  const q = n => me({ branch: `q${n}`, pr: n === 20 ? null : { number: n, state: 'OPEN', url: `https://github.com/AdaSupport/monorepo/pull/${n}` }, next: { action: 'merge', who: 'me', batch: 'queue-approved' } });
  const db = load([q(20), q(21)]);
  const r = liveGate(branchItems(db), { 'AdaSupport/monorepo#21': { state: 'open' } });
  assert.equal(r.items.length, 1);
  assert.deepEqual(r.items[0].payload.uncheckedRefs, [{ repo: 'ada', branch: 'q20' }]);
  const all = liveGate(branchItems(db), {});
  assert.equal(all.items[0].payload.uncheckedRefs.length, 2);
  const none = liveGate(branchItems(load([q(21)])), { 'AdaSupport/monorepo#21': { state: 'open' } });
  assert.equal(none.items[0].payload.uncheckedRefs, undefined);
  db.close();
});
