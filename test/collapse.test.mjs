import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collapseEfforts, collapsedMap, collapsedTaskIds, effortBase, effortGroups } from '../lib/collapse.mjs';

// Folder names as they exist under ~/notes/sessions/*/decisions.
const card = (date, folder, extra = {}) => ({
  id: `decision:${date}/${folder}`, auto: 'decision', stream: extra.stream === undefined ? 'ada-config-agent' : extra.stream, title: folder, updatedAt: `${date}T12:00:00.000Z`,
  decision: { updatedAt: `${date}T12:00:00.000Z`, items: [{ id: 'q1', title: `Question of ${folder}` }], open: [], rounds: { open: [], fresh: [], current: {}, history: [{ id: `h-${folder}`, at: `${date}T13:00:00.000Z`, answers: [{ id: 'q1', title: 'Q', text: 'A' }] }] } },
  ...extra.card,
});

test('effortBase strips a round marker and nothing else', () => {
  const same = [
    ['chat-organization', 'chat-organization'], ['chat-organization-r11', 'chat-organization'], ['kpis-meetings-r2', 'kpis-meetings'], ['layout-r5', 'layout'],
    ['resizable-1798-r3', 'resizable-1798'], ['loop-4558-r2', 'loop-4558'], ['pr-15706-round2', 'pr-15706'], ['x-r2b', 'x'], ['onboarding-rev3', 'onboarding'],
    ['ask-ada-surface-proposal-3', 'ask-ada-surface-proposal'], ['dm-5-2d-review-3', 'dm-5-2d-review'],
  ];
  for (const [folder, base] of same) assert.equal(effortBase(folder), base, folder);
  // different work stays different: a descriptive suffix, a PR or ticket number
  for (const folder of ['onboarding-spike', 'onboarding-tickets', 'usage-bar-15629', 'loop-4555-4558', 'pr-15706-push', 'dm-6r-drafts']) assert.equal(effortBase(folder), folder, folder);
});

test('rounds in different folders and on different days form one effort; the newest open round is the head', () => {
  const cards = [
    card('2026-12-04', 'chat-organization'), card('2026-12-05', 'chat-organization-r2'), card('2026-12-08', 'chat-organization-r6'), card('2026-12-08', 'chat-organization-r7'),
    card('2026-12-09', 'chat-organization-r9'), card('2026-12-09', 'chat-organization-r10'), card('2026-12-10', 'chat-organization-r11'),
  ].map(c => ({ id: c.id, stream: c.stream, at: c.updatedAt, archived: false }));
  const [g, ...rest] = effortGroups(cards);
  assert.equal(rest.length, 0);
  assert.equal(g.headId, 'decision:2026-12-10/chat-organization-r11');
  assert.deepEqual(g.ids.map(i => i.split('/')[1]), ['chat-organization', 'chat-organization-r2', 'chat-organization-r6', 'chat-organization-r7', 'chat-organization-r9', 'chat-organization-r10', 'chat-organization-r11']);
});

test('the round number orders two rounds of one day, whatever their file times say', () => {
  const a = { id: 'decision:2026-12-08/chat-organization-r7', stream: 's', at: '2026-12-08T09:00:00Z' }, b = { id: 'decision:2026-12-08/chat-organization-r6', stream: 's', at: '2026-12-08T18:00:00Z' };
  assert.equal(effortGroups([a, b])[0].headId, a.id);
});

test('different streams, single cards and non-decision cards never group', () => {
  const groups = effortGroups([
    { id: 'decision:2026-12-04/onboarding-r9', stream: 'ada-config-agent' }, { id: 'decision:2026-12-04/onboarding-r10', stream: 'other' },
    { id: 'decision:2026-12-04/onboarding-spike', stream: 'ada-config-agent' }, { id: 'chat-organization-r2', stream: 'ada-config-agent' }, { id: 'chat-organization-r6', stream: 'ada-config-agent' },
  ]);
  assert.deepEqual(groups, []);
});

test('an archived newest round does not hide an open older one: the newest open round is the head', () => {
  const [g] = effortGroups([
    { id: 'decision:2026-12-01/composer-review-2', stream: 's', archived: false }, { id: 'decision:2026-12-02/composer-review-3', stream: 's', archived: true },
  ]);
  assert.equal(g.headId, 'decision:2026-12-01/composer-review-2');
  const [all] = effortGroups([{ id: 'decision:2026-12-01/composer-r2', stream: 's', archived: true }, { id: 'decision:2026-12-02/composer-r3', stream: 's', archived: true }]);
  assert.equal(all.headId, 'decision:2026-12-02/composer-r3', 'all archived: the newest');
});

test('collapseEfforts flags the older cards and puts their rounds on the head', () => {
  const r1 = card('2026-12-04', 'chat-organization'), r2 = card('2026-12-05', 'chat-organization-r2'), r3 = card('2026-12-06', 'chat-organization-r6'), solo = card('2026-12-06', 'usage-notice-copy');
  r2.decision.rounds.history = []; r2.decision.rounds.open = ['q1']; // replaced by the next round before it was answered
  const out = collapseEfforts([r1, r2, r3, solo]);
  const by = Object.fromEntries(out.map(c => [c.id, c]));
  assert.equal(by[r1.id].collapsedInto, r3.id); assert.equal(by[r2.id].collapsedInto, r3.id);
  assert.equal(by[r3.id].collapsedInto, undefined); assert.deepEqual(by[r3.id].effort, { rounds: 3, round: 3, key: 'ada-config-agent|chat-organization' });
  const earlier = by[r3.id].decision.rounds.earlier;
  assert.deepEqual(earlier.map(e => [e.id, e.round]), [[r2.id, 2], [r1.id, 1]], 'newest first, numbered by position');
  assert.equal(earlier[1].history[0].answers[0].text, 'A', 'the older round carries its answers');
  assert.deepEqual(earlier[0].unanswered, [{ id: 'q1', title: 'Question of chat-organization-r2' }]);
  assert.equal(by[solo.id], solo, 'a group of one is untouched');
  assert.equal(r3.decision.rounds.earlier, undefined, 'the input is not changed');
});

test('collapsedMap and collapsedTaskIds agree on the same effort', () => {
  const rows = [['2026-12-09', 'chat-organization-r10'], ['2026-12-10', 'chat-organization-r11']].map(([d, f]) => ({ id: `decision:${d}/${f}`, stream_id: 'ada-config-agent', data: JSON.stringify({ decision: { updatedAt: `${d}T10:00:00Z` } }), updated_at: null, archived_at: null }));
  const m = collapsedTaskIds(rows);
  assert.deepEqual([...m], [[rows[0].id, rows[1].id]]);
  assert.deepEqual([...collapsedMap(rows.map(r => ({ id: r.id, stream: r.stream_id })))], [...m]);
});
