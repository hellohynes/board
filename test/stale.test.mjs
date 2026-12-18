import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendEvent, makeEvent } from '../lib/events.mjs';
import { tick, gatherContext, cardInputs, writeCardFile } from '../lib/scribe.mjs';
import { loadState, saveState } from '../lib/scribestate.mjs';
import { planSeed, applySeed } from '../lib/seed.mjs';
import { auditPrs } from '../lib/audit.mjs';

const HERE = new URL('..', import.meta.url).pathname, T0 = Date.parse('2026-11-25T12:00:00Z');
function board(cfg) {
  const dir = mkdtempSync(join(tmpdir(), 'board-stale-')), streams = mkdtempSync(join(tmpdir(), 'board-stale-s-'));
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 'other', group: 'X', name: 'Other' }, { id: 'dm', group: 'X', name: 'Data model' }], cards: [] }));
  copyFileSync(join(HERE, 'scribe-style.md'), join(dir, 'scribe-style.md'));
  if (cfg) writeFileSync(join(dir, 'scribe.config.json'), JSON.stringify(cfg));
  return { dir, streams };
}
const live = (dir, prs) => writeFileSync(join(dir, 'live.json'), JSON.stringify({ prs: Object.fromEntries(Object.entries(prs).map(([k, v]) => [k, typeof v === 'string' ? { state: v, checks: { pass: 1, fail: 0, pending: 0 } } : v])), jira: {}, agents: {} }));
const card = (dir, id, prs, extra = {}) => writeCardFile(dir, { id, col: 'review', title: 'T ' + id, stream: 'dm', status: 'Awaiting review', ref: '', branch: '', prs, need: '', drawer: { changed: 'c' }, updatedAt: '2026-11-20T10:00:00.000Z', ...extra });
const ev = (dir, c, at, refs = {}) => { const r = appendEvent(join(dir, 'events.jsonl'), makeEvent(c, 'note', 'something happened', refs, new Date(at))); assert.ok(r.event, r.error); };
const reply = JSON.stringify({ title: 'Rewritten', need: 'Nothing needed from you.', line: 'The PR merged', drawer: { changed: 'Merged.' } });
const fake = () => { const calls = []; return { calls, callModel: async (cfg, prompt) => { calls.push(prompt); return { text: reply, inTok: 1, outTok: 1, cost: 0, ms: 1 }; } }; };
const run = (dir, streams, m, now, extra = {}) => tick({ dir, streamsDir: streams, callModel: m.callModel, now: () => now, sleep: async () => {}, ...extra });

test('scribe: a PR merging rewrites the card text; check-count churn does not call the model', async () => {
  const { dir, streams } = board(); const m = fake(); let now = T0;
  card(dir, 'c1', [{ n: 5, repo: 'o/r', state: 'open' }]); ev(dir, 'c1', '2026-11-25T10:00:00Z'); live(dir, { 'o/r#5': 'open' });
  assert.equal((await run(dir, streams, m, now)).called.length, 1);
  now += 10 * 60e3; live(dir, { 'o/r#5': { state: 'open', checks: { pass: 3, fail: 1, pending: 2 }, mergeable: false, title: 'renamed' } });
  assert.equal((await run(dir, streams, m, now)).called.length, 0, 'checks, mergeable and title are not part of the hash');
  now += 10 * 60e3; live(dir, { 'o/r#5': 'merged' });
  const r = await run(dir, streams, m, now); assert.deepEqual(r.called, ['c1']); assert.equal(m.calls.length, 2);
  assert.match(m.calls[1], /"state": "merged"/);
  assert.deepEqual(loadState(dir).hashes.c1.prs, { 'o/r#5': 'merged' });
});
test('scribe: with the hourly limit nearly spent, a merged PR is written before a card that only has a newer event', async () => {
  const { dir, streams } = board({ maxCallsPerHour: 1 }); const m = fake(); const now = T0;
  card(dir, 'merged-card', [{ n: 7, repo: 'o/r', state: 'open' }]); live(dir, { 'o/r#7': 'open' }); ev(dir, 'merged-card', '2026-11-25T09:00:00Z');
  card(dir, 'event-card', []); ev(dir, 'event-card', '2026-11-25T09:30:00Z');
  const st0 = loadState(dir); // both written once, as the daemon would have
  const g = gatherContext({ dir, streamsDir: streams }); for (const id of ['merged-card', 'event-card']) { const i = cardInputs(g, id); st0.hashes[id] = { hash: i.hash, at: '2026-11-25T09:40:00Z', prs: i.prStates }; } saveState(dir, st0, now);
  ev(dir, 'event-card', '2026-11-25T11:00:00Z'); live(dir, { 'o/r#7': 'merged' });
  const r = await run(dir, streams, m, now); assert.deepEqual(r.called, ['merged-card']); assert.deepEqual(r.skipped.map(s => s[0]), ['event-card']);
});
test('scribe: hashes written before PR states were kept are adopted without a model call unless a PR changed or an event is newer', async () => {
  const { dir, streams } = board(); const m = fake(); const now = T0;
  card(dir, 'quiet', [{ n: 1, repo: 'o/r', state: 'open' }]); card(dir, 'merged', [{ n: 2, repo: 'o/r', state: 'open' }]); card(dir, 'newer', [{ n: 3, repo: 'o/r', state: 'open' }]);
  live(dir, { 'o/r#1': 'open', 'o/r#2': 'merged', 'o/r#3': 'open' }); ev(dir, 'newer', '2026-11-25T11:30:00Z');
  const st = loadState(dir), g = gatherContext({ dir, streamsDir: streams });
  st.hashes.quiet = { hash: 'old-format-hash', at: '2026-11-25T11:00:00Z' }; st.hashes.merged = { hash: 'old', at: '2026-11-25T11:00:00Z' }; st.hashes.newer = { hash: 'old', at: '2026-11-25T11:00:00Z' };
  saveState(dir, st, now);
  const r = await run(dir, streams, m, now); assert.deepEqual(r.called.sort(), ['merged', 'newer']);
  assert.ok(loadState(dir).hashes.quiet.prs, 'adopted with a PR-state snapshot');
});

test('sweep plan: merged PRs with no card get a Done card with text from the title; one joins its stream\'s single card; open PRs still get cards; nothing is planned twice', () => {
  const pr = (n, extra = {}) => ({ repo: 'dialpad/design', number: n, state: 'merged', title: `feat(x): DDT-${n}, DDT-${n + 1} do thing ${n}`, headRefName: `b${n}`, mergedAt: '2026-11-24T10:00:00Z', ...extra });
  const prs = [pr(10), pr(11, { title: 'feat: DDT-2600 joins the stream card' }), pr(12, { state: 'open', reviewDecision: '', isDraft: false, updatedAt: '2026-11-25T08:00:00Z', checks: { pass: 1, fail: 0, pending: 0 } }), pr(13)];
  const streams = [{ id: 'dm', name: 'DM', status: 'active', stand: 'PR 11 merged', tickets: '', next: '' }];
  const fileCards = [{ id: 'dm-main', col: 'review', stream: 'dm', prs: [{ n: 99, repo: 'dialpad/design', state: 'open' }] }, { id: 'covered', col: 'done', stream: 'other', prs: [{ n: 13, repo: 'dialpad/design', state: 'merged' }] }];
  const plan = planSeed({ prs, boardCards: [], fileCards, streams, streamCards: false });
  const by = Object.fromEntries(plan.items.map(i => [i.attach ? 'attach:' + i.attach.pr.n : i.card.id, i]));
  assert.deepEqual(Object.keys(by).sort(), ['attach:11', 'pr-dialpad-design-10', 'pr-dialpad-design-12']);
  const c = by['pr-dialpad-design-10'].card; assert.equal(c.col, 'done'); assert.equal(c.status, 'Done'); assert.deepEqual(c.prs, [{ n: 10, repo: 'dialpad/design', state: 'merged' }]); assert.equal(c.title, 'Do thing 10'); assert.equal(c.line, 'Merged 2026-11-24'); assert.equal(c.updatedAt, '2026-11-24T10:00:00Z');
  assert.equal(by['attach:11'].attach.cardId, 'dm-main'); assert.equal(by['pr-dialpad-design-12'].card.col, 'review');
  assert.deepEqual(plan.skipped.map(s => s[0]), ['pr-dialpad-design-13']);
});
test('sweep apply: a swept merged card is written without spending a model call, the attach adds the PR to the card file, and a second sweep adds nothing', async () => {
  const { dir, streams } = board(); const m = fake();
  card(dir, 'dm-main', [{ n: 99, repo: 'dialpad/design', state: 'open' }]); live(dir, { 'dialpad/design#99': 'open', 'dialpad/design#10': 'merged', 'dialpad/design#11': 'merged' });
  const prs = [{ repo: 'dialpad/design', number: 10, state: 'merged', title: 'a thing', headRefName: 'b', mergedAt: '2026-11-24T10:00:00Z' }, { repo: 'dialpad/design', number: 11, state: 'merged', title: 'DDT-5 joins', headRefName: 'b2', mergedAt: '2026-11-24T11:00:00Z' }];
  const streamsList = [{ id: 'dm', name: 'DM', status: 'active', stand: 'PR 11 merged', tickets: '', next: '' }];
  const plan = () => planSeed({ prs, boardCards: [], fileCards: [...gatherContext({ dir, streamsDir: streams }).files.values()].map(f => f.card), streams: streamsList, streamCards: false });
  assert.equal(applySeed(dir, plan().items, new Date(T0), { streamsDir: streams }), 2);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'cards', 'dm-main.json'), 'utf8')).prs.map(p => [p.n, p.state]), [[99, 'open'], [11, 'merged']]);
  assert.equal(JSON.parse(readFileSync(join(dir, 'cards', 'pr-dialpad-design-10.json'), 'utf8')).col, 'done');
  const r = await run(dir, streams, m, T0 + 60e3); assert.deepEqual(r.called, ['dm-main'], 'only the card that gained a PR is rewritten; the swept merged card keeps its title text');
  assert.equal(plan().items.length, 0); assert.equal(applySeed(dir, plan().items, new Date(T0), { streamsDir: streams }), 0);
});

test('audit: an open PR with no card (a merged one needs none), a chip that live contradicts, and a merged PR on a card that is not Done are all reported; Responding and open-decision cards are not', () => {
  const prs = [{ repo: 'o/r', number: 1, state: 'merged' }, { repo: 'o/r', number: 2, state: 'merged' }, { repo: 'o/r', number: 3, state: 'merged' }, { repo: 'o/r', number: 4, state: 'open' }, { repo: 'o/r', number: 5, state: 'merged' }];
  const cards = [
    { id: 'ok', col: 'done', prs: [{ n: 1, repo: 'o/r', state: 'merged' }] },
    { id: 'stale-chip', col: 'done', prs: [{ n: 2, repo: 'o/r', state: 'open' }] },
    { id: 'waiting', col: 'blocked', prs: [{ n: 3, repo: 'o/r', state: 'merged' }] },
    { id: 'open-in-review', col: 'review', prs: [{ n: 4, repo: 'o/r', state: 'approved' }] },
    { id: 'answering', col: 'progress', activity: 'chief-replying', prs: [{ n: 5, repo: 'o/r', state: 'merged' }] },
  ];
  const r = auditPrs([...prs, { repo: 'o/r', number: 6, state: 'merged', title: 'swept without a card' }, { repo: 'o/r', number: 7, state: 'open', title: 'nobody has this' }], cards);
  assert.deepEqual(r.missing.map(p => p.number), [7]);
  assert.deepEqual(r.disagree.map(d => d.card).sort(), ['stale-chip', 'waiting']);
});
