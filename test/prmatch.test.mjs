import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchPr, keysIn } from '../lib/prmatch.mjs';
import { linksFromEvents, withLinkedPrs } from '../lib/prlinks.mjs';
import { planSeed } from '../lib/seed.mjs';
import { auditPrs } from '../lib/audit.mjs';

const pr = (n, title, branch, extra = {}) => ({ repo: 'AdaSupport/monorepo', number: n, state: 'open', title, headRefName: branch, ...extra });
const dec = (folder, title, extra = {}) => ({ id: `decision:2026-12-10/${folder}`, auto: 'decision', stream: 'ada-config-agent', title, ref: '', prs: [], updatedAt: '2026-12-10T12:00:00Z', decision: { updatedAt: '2026-12-10T12:00:00Z' }, ...extra });
const plan = dec('chat-record-plan', 'Chat record plan (LOOP-4819): where the list lives');

test('keys come from the title or the branch', () => {
  assert.deepEqual(keysIn('jh/LOOP-4819-chat-list-record', 'LOOP-4819: add it, AGI-8236 too'), ['LOOP-4819', 'AGI-8236']);
  assert.deepEqual(keysIn('feat/no-key-here', 'plain title'), []);
});

test('match table', () => {
  const cards = [plan, dec('other-effort', 'Something else (DDT-2623)'), { id: 'ddt-9', ref: 'DDT-9', title: 'Hand card', prs: [{ n: 5, repo: 'o/r', state: 'open' }] }];
  const t = [
    ['branch key joins the effort card', pr(16416, 'Add the per-person chat list record', 'jh/LOOP-4819-chat-list-record'), plan.id, 'key'],
    ['title key joins it', pr(16417, 'LOOP-4819: follow-up', 'jh/other'), plan.id, 'key'],
    ['no key falls back to the stream rule', pr(1, 'plain', 'feat/plain'), null, 'none'],
    ['a key no card carries falls back too', pr(2, 'LOOP-1: x', 'b'), null, 'none'],
    ['a card that already lists the PR wins', { repo: 'o/r', number: 5, title: 'x', headRefName: 'y' }, 'ddt-9', 'listed'],
    ['the key in a hand card ref', { repo: 'o/r', number: 6, title: 'DDT-9: more', headRefName: 'z' }, 'ddt-9', 'key'],
  ];
  for (const [name, p, id, how] of t) assert.deepEqual([matchPr(p, cards).id, matchPr(p, cards).how], [id, how], name);
});

test('two cards carrying the key is ambiguous: the PR is not guessed onto either', () => {
  const m = matchPr(pr(3, 'LOOP-4819: x', 'b'), [plan, dec('other-take', 'Another take (LOOP-4819)', { stream: 'ada-other' })]);
  assert.equal(m.how, 'ambiguous'); assert.equal(m.id, null); assert.equal(m.ids.length, 2);
});

test('an archived card is never joined; a card folded into an effort head attaches to the head', () => {
  assert.equal(matchPr(pr(4, 'LOOP-4819: x', 'b'), [{ ...plan, archived: true }]).how, 'none');
  assert.equal(matchPr(pr(4, 'LOOP-4819: x', 'b'), [plan], { archived: new Set([plan.id]) }).how, 'none');
  const r1 = dec('chat-record', 'Chat record (LOOP-4819)', { updatedAt: '2026-12-09T12:00:00Z' }), r2 = dec('chat-record-r2', 'Chat record round two', {});
  const m = matchPr(pr(4, 'LOOP-4819: x', 'b'), [{ ...r1, id: 'decision:2026-12-09/chat-record' }, r2]);
  assert.deepEqual([m.id, m.how], [r2.id, 'key'], 'the older round carries the key, the head gets the PR');
});

test('sweep plan: an effort card gets a link event (no card file), a card file gets the PR, an ambiguous or keyless PR keeps its own path', () => {
  const prs = [pr(16416, 'LOOP-4819: Add the record', 'jh/LOOP-4819-chat-list-record'), pr(16500, 'DDT-77: file card', 'b'), pr(16501, 'LOOP-4819 vs two', 'b2', { state: 'merged', mergedAt: '2026-12-10T10:00:00Z' })];
  const fileCards = [{ id: 'ddt-77-card', col: 'review', stream: 'dm', ref: 'DDT-77', title: 'File card', prs: [] }];
  const one = planSeed({ prs: prs.slice(0, 2), boardCards: [], fileCards, streams: [], streamCards: false, effortCards: [plan] });
  assert.deepEqual(one.items.map(i => [i.link ? 'link' : i.attach ? 'attach' : 'card', (i.link || i.attach || i.card).cardId || i.card.id]), [['link', plan.id], ['attach', 'ddt-77-card']]);
  assert.deepEqual(one.items[0].event.refs, { pr: 'AdaSupport/monorepo#16416', jira: 'LOOP-4819', stream: 'ada-config-agent' });
  const dup = dec('chat-record-take-2', 'Second take (LOOP-4819)', { stream: 'ada-other' });
  const amb = planSeed({ prs: [prs[2]], boardCards: [], fileCards, streams: [], streamCards: false, effortCards: [plan, dup] });
  assert.equal(amb.items.length, 1); assert.ok(amb.items[0].card, 'its own card'); assert.equal(amb.items[0].card.id, 'pr-adasupport-monorepo-16501');
});

test('a PR already linked by an event is not linked again on the next sweep', () => {
  const links = linksFromEvents([{ card: plan.id, kind: 'pr', refs: { pr: 'AdaSupport/monorepo#16416' } }, { card: plan.id, kind: 'note', refs: { pr: 'AdaSupport/monorepo#9' } }]);
  assert.deepEqual(links.get(plan.id), [{ repo: 'AdaSupport/monorepo', n: 16416 }]);
  const again = planSeed({ prs: [pr(16416, 'LOOP-4819: x', 'jh/LOOP-4819-x')], boardCards: [], fileCards: [], streams: [], streamCards: false, effortCards: [plan], links });
  assert.equal(again.items.length, 0);
});

test('payload overlay: a link adds the PR chip with its live state; a collapsed older round hands it to the head; a duplicate adds nothing', () => {
  const head = { id: 'h', prs: [] }, old = { id: 'o', collapsedInto: 'h', prs: [] }, own = { id: 'c', prs: [{ n: 7, repo: 'a/b', state: 'open' }] };
  const links = linksFromEvents([{ card: 'o', kind: 'pr', refs: { pr: 'a/b#1' } }, { card: 'c', kind: 'pr', refs: { pr: 'a/b#7' } }, { card: 'gone', kind: 'pr', refs: { pr: 'a/b#2' } }]);
  const out = withLinkedPrs([head, old, own], links, { prs: { 'a/b#1': { state: 'approved' } } });
  assert.deepEqual(out[0].prs, [{ n: 1, repo: 'a/b', state: 'approved' }]);
  assert.deepEqual(out[1].prs, []); assert.equal(out[2], own);
});

test('audit: a PR whose key matches a card that does not list it is reported; one the card lists is not', () => {
  const cards = [{ id: 'c1', ref: 'LOOP-1', title: 'T', col: 'building', prs: [] }, { id: 'c2', ref: 'LOOP-2', title: 'T2', col: 'building', prs: [{ n: 2, repo: 'o/r', state: 'open' }] }];
  const r = auditPrs([pr(1, 'LOOP-1: a', 'b', { repo: 'o/r' }), pr(2, 'LOOP-2: b', 'b', { repo: 'o/r' })], cards);
  assert.deepEqual(r.unlinked.map(u => [u.pr.number, u.card]), [[1, 'c1']]);
});

test('applying a link writes one pr event on the effort card and no card file', async () => {
  const { mkdtempSync, readFileSync, existsSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path'), { applySeed } = await import('../lib/seed.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'prlink-'));
  const items = planSeed({ prs: [pr(16416, 'LOOP-4819: x', 'jh/LOOP-4819-x')], boardCards: [], fileCards: [], streams: [], streamCards: false, effortCards: [plan] }).items;
  assert.equal(applySeed(dir, items, new Date('2026-12-10T12:00:00Z')), 1);
  const e = JSON.parse(readFileSync(join(dir, 'events.jsonl'), 'utf8').trim());
  assert.deepEqual([e.card, e.kind, e.refs.pr], [plan.id, 'pr', 'AdaSupport/monorepo#16416']);
  assert.equal(existsSync(join(dir, 'cards')), false);
});

test('a merged PR with no matching card gets no card when mergedCards is off, but still joins a matching one', () => {
  const merged = { ...pr(16417, 'LOOP-9999: old work', 'jh/LOOP-9999-old'), state: 'merged', mergedAt: '2026-12-09T10:00:00Z' };
  const none = planSeed({ prs: [merged], boardCards: [], fileCards: [], streams: [], streamCards: false, effortCards: [], mergedCards: false });
  assert.deepEqual(none.items, []);
  assert.equal(planSeed({ prs: [merged], boardCards: [], fileCards: [], streams: [], streamCards: false, effortCards: [] }).items.length, 1, 'default keeps the old behavior');
});
