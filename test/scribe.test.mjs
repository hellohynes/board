import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendEvent, makeEvent } from '../lib/events.mjs';
import { applyFields, tick, gatherContext, cardInputs, parseModelText, validateModelOutput, canCall, buildPrompt, loadStyle } from '../lib/scribe.mjs';
import { loadState, saveState, scribeStatus, loadConfig } from '../lib/scribestate.mjs';
import { planSeed, applySeed, prCardId, legacyPrCardId, discoverRepos, listMyPrs } from '../lib/seed.mjs';
import { loadCardFiles } from '../lib/cardfiles.mjs';

const HERE = new URL('..', import.meta.url).pathname;
function board() {
  const dir = mkdtempSync(join(tmpdir(), 'board-scribe-t-')), streams = mkdtempSync(join(tmpdir(), 'board-scribe-s-'));
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 'other', group: 'X', name: 'Other' }, { id: 'dm', group: 'X', name: 'Data model' }], cards: [] }));
  copyFileSync(join(HERE, 'scribe-style.md'), join(dir, 'scribe-style.md'));
  return { dir, streams };
}
const ev = (dir, card, kind, facts, refs, at) => { const r = appendEvent(join(dir, 'events.jsonl'), makeEvent(card, kind, facts, refs, new Date(at))); assert.ok(r.event, r.error); };
const answer = o => JSON.stringify({ title: 'Round 3b chat records', need: 'Nothing needed from you.', line: 'Review is running', drawer: { changed: 'The builder pushed the chat records.', waitingOn: 'Review', next: 'Open the PR.' }, ...o });
function fakeModel(reply) { const calls = []; return { calls, callModel: async (cfg, prompt) => { calls.push(prompt); return { text: typeof reply === 'function' ? reply(calls.length) : reply, inTok: 900, outTok: 80, cost: 0.0003, ms: 5 }; } }; }
const T0 = Date.parse('2026-11-16T12:00:00Z');

test('model output: fenced JSON is read; each forbidden pattern, a ticket key, long text and a non-object are rejected; unknown keys are dropped', () => {
  assert.deepEqual(parseModelText('```json\n{"title":"a"}\n```'), { title: 'a' });
  assert.throws(() => parseModelText('no json here'), /no JSON/); assert.throws(() => parseModelText('{ nope }'), /invalid JSON/);
  const good = validateModelOutput({ title: 'A title', need: 'Decide.', drawer: { changed: 'x', next: 'y' }, status: 'Done', col: 'done', id: 'evil' });
  assert.deepEqual(good.fields, { title: 'A title', need: 'Decide.', 'drawer.changed': 'x', 'drawer.next': 'y' }, 'id, col and status are never taken from the model');
  for (const ok of ['Moves the design-claude-plugins repo into place', 'Claude Code setup is in claude-code-plugins', 'Codex CLI reads the config', 'Uses the Claude Code plugin']) assert.equal(validateModelOutput({ title: ok }).fields.title, ok, 'product, tool and repo names are allowed: ' + ok);
  const bads = { token: 'key ghp_abcdefghijklmnopqrstuvwxyz0123456789', coauthor: 'Co-Authored-By: someone', model: 'written by an AI', gen: 'Generated with Claude Code', gen2: 'drafted by Codex', robot: '\u{1F916} Generated', coauthor2: 'co-authored-by: x', jira: 'Fixes DDT-2613 today', path: 'see /Users/hynes/Projects/x', tilde: 'see ~/Projects/x', long: 'x'.repeat(161), newline: 'a\nb' };
  for (const [k, t] of Object.entries(bads)) assert.ok(validateModelOutput({ title: t }).error, k);
  // Over the soft target is reported, not refused: the server asks the model once more, then takes it if it is under the hard limit.
  const soft = validateModelOutput({ title: 'x'.repeat(81) });
  assert.equal(soft.error, undefined); assert.deepEqual(soft.over, [['title', 80]]);
  assert.ok(validateModelOutput({ drawer: { changed: 'x'.repeat(1201) } }).error); assert.ok(validateModelOutput([]).error); assert.ok(validateModelOutput({}).error); assert.ok(validateModelOutput({ title: 5 }).error);
  assert.match(validateModelOutput({ title: 'ok' }, 'ok but ghp_abcdefghijklmnopqrstuvwxyz0123456789 in an ignored key').error, /credential/, 'the whole reply is scanned, not just the used keys');
  assert.equal(validateModelOutput({ title: 'See ~/notes/sessions/x' }).fields.title, 'See ~/notes/sessions/x');
});

test('inputs hash: the same facts give the same hash; a new event or a changed PR state changes it; the card\'s own text does not', () => {
  const { dir, streams } = board(); ev(dir, 'c1', 'pr', 'Opened PR.', { pr: 'o/r#5', jira: 'DDT-1' }, '2026-11-16T10:00:00Z');
  const h = ctx => cardInputs(ctx, 'c1').hash, g = () => gatherContext({ dir, streamsDir: streams });
  const h1 = h(g()); assert.equal(h(g()), h1);
  writeFileSync(join(dir, 'live.json'), JSON.stringify({ prs: { 'o/r#5': { state: 'approved', checks: { pass: 3, fail: 0, pending: 0 }, mergeable: true, at: 'T1' } }, jira: {}, agents: {} })); const h2 = h(g()); assert.notEqual(h2, h1);
  writeFileSync(join(dir, 'live.json'), JSON.stringify({ prs: { 'o/r#5': { state: 'approved', checks: { pass: 3, fail: 0, pending: 0 }, mergeable: true, at: 'T2-only-a-timestamp' } }, jira: {}, agents: {} })); assert.equal(h(g()), h2, 'timestamps are not inputs');
  ev(dir, 'c1', 'note', 'More.', {}, '2026-11-16T11:00:00Z'); assert.notEqual(h(g()), h2);
  mkdirSync(join(dir, 'cards')); writeFileSync(join(dir, 'cards', 'c1.json'), JSON.stringify({ id: 'c1', col: 'idle', title: 'hand edited', stream: 'other', status: 'Idle', updatedAt: '2026-11-16T10:00:00.000Z', drawer: { changed: 'hand edit' }, need: 'x' }));
  const before = h(g()); const c = JSON.parse(readFileSync(join(dir, 'cards', 'c1.json'), 'utf8')); c.title = 'edited again'; c.need = 'other'; c.drawer.changed = 'again'; writeFileSync(join(dir, 'cards', 'c1.json'), JSON.stringify(c));
  assert.equal(h(g()), before, 'its own text is shown to the model but not hashed (no loop, no overwrite of a hand edit)');
});

test('tick: one model call for a new event, none when nothing changed, one more for a new fact; the code sets refs and columns, the model only the text', async () => {
  const { dir, streams } = board(); const m = fakeModel(answer()); let now = T0;
  ev(dir, 'ddt-2616', 'agent', 'Builder t185 is on round 3b.', { terminal: 't185', jira: 'DDT-2616', stream: 'dm' }, '2026-11-16T11:00:00Z');
  const run = () => tick({ dir, streamsDir: streams, callModel: m.callModel, now: () => now, sleep: async () => {} });
  let r = await run(); assert.deepEqual(r.called, ['ddt-2616']); assert.equal(m.calls.length, 1);
  const card = JSON.parse(readFileSync(join(dir, 'cards', 'ddt-2616.json'), 'utf8'));
  assert.equal(card.title, 'Round 3b chat records'); assert.equal(card.drawer.waitingOn, 'Review'); assert.equal(card.ref, 'DDT-2616'); assert.equal(card.terminal, 't185'); assert.equal(card.stream, 'dm'); assert.equal(card.col, 'building'); assert.equal(card.status, 'Working');
  assert.equal(card.updatedAt, '2026-11-16T11:00:00.000Z'); assert.equal(card.scribed.at, new Date(T0).toISOString());
  assert.ok(m.calls[0].includes('Builder t185 is on round 3b.') && m.calls[0].includes('Never invent a fact'), 'facts and the style rules are in the prompt');
  now += 3600e3; r = await run(); assert.equal(r.called.length, 0); assert.equal(m.calls.length, 1, 'inputs unchanged: no call');
  ev(dir, 'ddt-2616', 'blocked', 'Waiting on review.', {}, '2026-11-16T12:30:00Z'); r = await run(); assert.equal(m.calls.length, 2);
  const c2 = JSON.parse(readFileSync(join(dir, 'cards', 'ddt-2616.json'), 'utf8')); assert.equal(c2.col, 'idle'); assert.equal(c2.status, 'Blocked');
  const st = loadState(dir); assert.equal(st.calls.length, 2); assert.equal(st.calls[0].inTok, 900); assert.equal(st.calls[0].ok, true);
});
test('tick: invalid model output keeps the old card, is logged, and shows up for the banner; a retry is held back by the per-card limit', async () => {
  const { dir, streams } = board(); let now = T0; ev(dir, 'c1', 'note', 'Fact.', {}, '2026-11-16T11:00:00Z');
  mkdirSync(join(dir, 'cards')); const old = { id: 'c1', col: 'idle', title: 'Old title', stream: 'other', status: 'Idle', updatedAt: '2026-11-16T10:00:00.000Z', drawer: { changed: 'old' } }; writeFileSync(join(dir, 'cards', 'c1.json'), JSON.stringify(old));
  const m = fakeModel(answer({ title: 'Written by Claude' })); const run = () => tick({ dir, streamsDir: streams, callModel: m.callModel, now: () => now, sleep: async () => {} });
  let r = await run(); assert.equal(m.calls.length, 2, 'one retry'); assert.equal(r.failed.length, 1); assert.deepEqual(JSON.parse(readFileSync(join(dir, 'cards', 'c1.json'), 'utf8')), old);
  const s = scribeStatus(dir, now); assert.match(s.warnings[0], /could not update "c1".*AI authorship/); assert.equal(s.callsLastHour, 2, 'the retry counts toward the hourly limit');
  now += 60e3; r = await run(); assert.equal(m.calls.length, 2); assert.match(r.skipped[0][1], /min ago/);
  now += 5 * 60e3; const good = fakeModel(answer()); r = await tick({ dir, streamsDir: streams, callModel: good.callModel, now: () => now }); assert.equal(r.called.length, 1); assert.equal(JSON.parse(readFileSync(join(dir, 'cards', 'c1.json'), 'utf8')).title, 'Round 3b chat records');
  assert.equal(scribeStatus(dir, now).warnings.length, 0, 'a later successful write clears the banner');
  for (const bad of ['not json at all', '{"title":"ok"', JSON.stringify({ title: 5 })]) { const mm = fakeModel(bad); ev(dir, 'c1', 'note', 'again ' + bad.length, {}, new Date(now).toISOString()); now += 6 * 60e3; const rr = await tick({ dir, streamsDir: streams, callModel: mm.callModel, now: () => now, sleep: async () => {} }); assert.equal(rr.failed.length, 1, bad); }
});
test('rate limits: at most N calls an hour overall, one per card per 5 minutes; the kill switch stops every call', async () => {
  const { dir, streams } = board(); let now = T0; writeFileSync(join(dir, 'scribe.config.json'), JSON.stringify({ provider: 'claude', model: 'm', effort: 'low', maxCallsPerHour: 2, perCardMinutes: 5 }));
  for (const c of ['a', 'b', 'c']) ev(dir, 'card-' + c, 'note', 'Fact ' + c, {}, '2026-11-16T11:00:00Z');
  const m = fakeModel(answer()); let r = await tick({ dir, streamsDir: streams, callModel: m.callModel, now: () => now });
  assert.equal(r.called.length, 2); assert.equal(r.skipped.length, 1); assert.match(r.skipped[0][1], /hourly limit of 2/);
  now += 61 * 60e3; r = await tick({ dir, streamsDir: streams, callModel: m.callModel, now: () => now }); assert.equal(r.called.length, 1, 'the third waits for the next hour and is then written');
  assert.deepEqual(canCall({ calls: [] }, { maxCallsPerHour: 1, perCardMinutes: 5 }, 'x', now), { ok: true });
  writeFileSync(join(dir, 'scribe.off'), ''); ev(dir, 'card-a', 'note', 'New fact', {}, '2026-11-16T14:00:00Z'); const calls = m.calls.length;
  r = await tick({ dir, streamsDir: streams, callModel: m.callModel, now: () => now + 3600e3 }); assert.equal(r.off, true); assert.equal(m.calls.length, calls); assert.equal(scribeStatus(dir).on, false);
});
test('config: defaults, a valid file, a bad file falls back to the defaults with a message', () => {
  const { dir } = board(); assert.equal(loadConfig(dir).config.model, 'claude-haiku-5-5');
  writeFileSync(join(dir, 'scribe.config.json'), JSON.stringify({ provider: 'codex', model: 'gpt-6-luna', effort: 'low' })); assert.equal(loadConfig(dir).config.provider, 'codex');
  writeFileSync(join(dir, 'scribe.config.json'), JSON.stringify({ provider: 'openai', model: 'x' })); const bad = loadConfig(dir); assert.match(bad.error, /provider/); assert.equal(bad.config.provider, 'claude');
  writeFileSync(join(dir, 'scribe.config.json'), '{{'); assert.match(loadConfig(dir).error, /not valid JSON/);
});

test('seeding: open PRs with no card get one (existing cards dedupe by PR), active streams with no open card get one, and running it twice adds nothing', () => {
  const { dir } = board();
  const prs = [{ repo: 'dialpad/firespotter', number: 86801, title: 'fix(DP-217941): decline timer', headRefName: 'fix/DP-217941-decline', reviewDecision: 'REVIEW_REQUIRED', isDraft: false, updatedAt: '2026-11-16T09:00:00Z', checks: { pass: 4, fail: 1, pending: 0 } },
    { repo: 'dialpad/dialtone', number: 1584, title: 'shared pr-prep', headRefName: 'feat/pr-prep', reviewDecision: '', isDraft: true, updatedAt: '2026-11-16T08:00:00Z', checks: { pass: 0, fail: 0, pending: 2 } },
    { repo: 'dialpad/design', number: 433, title: 'already on a card', headRefName: 'b', reviewDecision: 'APPROVED', isDraft: false, updatedAt: '2026-11-16T08:00:00Z', checks: { pass: 1, fail: 0, pending: 0 } }];
  const boardCards = [{ id: 'ddt-2614', col: 'building', stream: 'skills', ref: 'DDT-2614', prs: [{ n: 433, repo: 'dialpad/design', state: 'open' }] }, { id: 'old', col: 'done', stream: 'dm', prs: [] }];
  const streams = [{ id: 'skills', name: 'Skills', status: 'active', stand: 'PR 1584 is open', next: 'x' }, { id: 'dm', name: 'Data model', status: 'active', next: 'Do round 3b', stand: '', tickets: '' }, { id: 'p', name: 'Paused', status: 'paused' }];
  const plan = planSeed({ prs, boardCards, fileCards: [], streams });
  assert.deepEqual(plan.items.map(i => i.card.id), [prCardId('dialpad/firespotter', 86801), prCardId('dialpad/dialtone', 1584), 'stream-dm']);
  assert.deepEqual(plan.skipped.map(s => s[0]), ['pr-dialpad-design-433']);
  const fs = plan.items[0]; assert.equal(fs.card.ref, 'DP-217941'); assert.equal(fs.card.prs[0].n, 86801); assert.match(fs.event.facts, /1 failing/); assert.equal(plan.items[1].card.stream, 'skills', 'stream found by the stream file naming the PR');
  assert.equal(applySeed(dir, plan.items), 3); assert.equal(applySeed(dir, plan.items), 0, 'existing files are never overwritten');
  assert.equal(loadCardFiles(join(dir, 'cards')).cards.size, 3); assert.equal(readFileSync(join(dir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).length, 3);
  const again = planSeed({ prs, boardCards, fileCards: [...loadCardFiles(join(dir, 'cards')).cards.values()], streams }); assert.equal(again.items.length, 0);
});

test('ticket keys are masked in what the model sees (the card keeps them in ref), so it cannot copy one into a sentence', () => {
  const { dir, streams } = board(); ev(dir, 'c1', 'ticket', 'DDT-2613 is waiting; see DP-217941 too.', { jira: 'DDT-2613' }, '2026-11-16T10:00:00Z');
  const inp = cardInputs(gatherContext({ dir, streamsDir: streams }), 'c1'), prompt = buildPrompt(loadStyle(dir), inp);
  assert.ok(!/DDT-2613|DP-217941/.test(JSON.stringify(inp.facts)) && prompt.includes('the ticket is waiting'));
});

test('tick: a timeout is retried once and the card is written, with nothing on the banner; two timeouts show the banner, and the next sweep retries without a new input', async () => {
  const { dir, streams } = board(); let now = T0; ev(dir, 'c2', 'note', 'Fact.', {}, '2026-11-16T11:00:00Z');
  const slept = []; const sleep = async ms => { slept.push(ms); };
  const flaky = fakeModel(n => { if (n === 1) throw new Error('timed out'); return answer(); });
  let r = await tick({ dir, streamsDir: streams, callModel: flaky.callModel, now: () => now, sleep });
  assert.equal(flaky.calls.length, 2); assert.equal(r.failed.length, 0); assert.deepEqual(slept, [4000], 'a short pause before the retry'); assert.equal(scribeStatus(dir, now).warnings.length, 0);
  assert.equal(JSON.parse(readFileSync(join(dir, 'cards', 'c2.json'), 'utf8')).title, 'Round 3b chat records');
  // two timeouts: shown; the inputs did not change, yet the next sweep (after the per-card wait) calls again and the banner clears itself
  ev(dir, 'c2', 'note', 'More.', {}, new Date(now).toISOString()); now += 6 * 60e3;
  const dead = fakeModel(() => { throw new Error('timed out'); });
  r = await tick({ dir, streamsDir: streams, callModel: dead.callModel, now: () => now, sleep }); assert.equal(dead.calls.length, 2); assert.equal(r.failed.length, 1);
  assert.match(scribeStatus(dir, now).warnings[0], /could not update "c2": timed out/);
  now += 6 * 60e3; const good = fakeModel(answer({ title: 'Back again' }));
  r = await tick({ dir, streamsDir: streams, callModel: good.callModel, now: () => now, sleep }); assert.equal(good.calls.length, 1, 'no new input needed'); assert.equal(r.failed.length, 0);
  assert.equal(JSON.parse(readFileSync(join(dir, 'cards', 'c2.json'), 'utf8')).title, 'Back again'); assert.deepEqual(scribeStatus(dir, now).warnings, []);
  assert.equal(loadConfig(dir).config.timeoutSeconds, 90);
});

test('failures: a success removes the card\'s stored failures (file and banner); a failure stored before a restart is retried with no new input and old resolved ones are dropped', async () => {
  const { dir, streams } = board(); let now = T0; ev(dir, 'c3', 'note', 'Fact.', {}, '2026-11-16T11:00:00Z'); ev(dir, 'c4', 'note', 'Fact.', {}, '2026-11-16T11:00:00Z');
  const sleep = async () => {}, run = m => tick({ dir, streamsDir: streams, callModel: m.callModel, now: () => now, sleep });
  const dead = fakeModel(() => { throw new Error('timed out'); }); await run(dead);
  assert.equal(loadState(dir).failures.length, 2); assert.equal(scribeStatus(dir, now).warnings.length, 2);
  // "restart": nothing but the files on disk; the failed cards are still pending, and the log shows no later success
  now += 6 * 60e3; const good = fakeModel(answer()); const r = await run(good);
  assert.equal(r.called.length, 2, 'both persisted failures are retried with no new input'); assert.deepEqual(loadState(dir).failures, []); assert.deepEqual(scribeStatus(dir, now).warnings, []);
  // an old stored failure whose card was written later (state from before failures were cleared on success) is dropped at the next pass and never shown
  const st = loadState(dir); st.failures.push({ at: new Date(T0 - 1000).toISOString(), card: 'c3', error: 'output contains the name Claude' }); saveState(dir, st, now);
  assert.deepEqual(scribeStatus(dir, now).warnings, []); await run(good); assert.deepEqual(loadState(dir).failures, []);
});

test('a decision card cannot be a card file: an event on one is never scribed, and a stored failure for one is not retried or shown', async () => {
  const { dir, streams } = board(); const now = T0, id = 'decision:2026-12-02/skills-dlt3960-block-positions';
  ev(dir, id, 'decision', 'The user decided to block positions.', {}, '2026-11-16T11:00:00Z');
  const st = loadState(dir); st.failures.push({ at: new Date(T0 - 1000).toISOString(), card: id, error: 'card would not validate' }); saveState(dir, st, now);
  assert.deepEqual(scribeStatus(dir, now).warnings, [], 'a failure for a card that cannot be written is never shown');
  const m = fakeModel(answer()); const r = await tick({ dir, streamsDir: streams, callModel: m.callModel, now: () => now });
  assert.equal(m.calls.length, 0, 'no model call for a card that can never be written'); assert.deepEqual(r.failed, []);
  assert.equal(existsSync(join(dir, 'cards')), false, 'no card file is written');
  assert.deepEqual(loadState(dir).failures, [], 'the next pass drops it from the file'); assert.deepEqual(scribeStatus(dir, now).warnings, []);
});

test('failures: one entry per card with the raw answer kept, however many sweeps fail', async () => {
  const { dir, streams } = board(); let now = T0; ev(dir, 'c5', 'note', 'Fact.', {}, '2026-11-16T11:00:00Z');
  const dead = fakeModel('{"status":"nope"}'); // parses, but every key is unknown: no usable field
  const run = () => tick({ dir, streamsDir: streams, callModel: dead.callModel, now: () => now, sleep: async () => {} });
  await run();
  const st = loadState(dir);
  assert.equal(st.failures.length, 1); assert.match(st.failures[0].raw, /status/); assert.match(st.failures[0].error, /no usable fields/);
  now += 6 * 60e3; await run();
  assert.equal(loadState(dir).failures.length, 1, 'a later sweep does not renew or duplicate the entry');
});

test('a rejected answer is retried with the error and the answer itself, so the model can fix it', async () => {
  const { dir, streams } = board(); const now = T0; ev(dir, 'c7', 'note', 'Fact.', {}, '2026-11-16T11:00:00Z');
  const m = fakeModel(n => (n === 1 ? answer({ need: 'x'.repeat(130) }) : answer()));
  const r = await tick({ dir, streamsDir: streams, callModel: m.callModel, now: () => now, sleep: async () => {} });
  assert.equal(m.calls.length, 2);
  assert.match(m.calls[1], /YOUR LAST ANSWER WAS REJECTED/);
  assert.match(m.calls[1], /need is over 120 characters/);
  assert.match(m.calls[1], /x{130}/, 'the model sees what it wrote');
  assert.deepEqual(r.failed, []);
  assert.equal(JSON.parse(readFileSync(join(dir, 'cards', 'c7.json'), 'utf8')).title, 'Round 3b chat records');
});

test('after the retry a value under the hard limit is kept, over it the card stays as it was', async () => {
  const { dir, streams } = board(); const now = T0; ev(dir, 'c8', 'note', 'Fact.', {}, '2026-11-16T11:00:00Z');
  const stubborn = fakeModel(answer({ need: 'y'.repeat(180) }));
  const r = await tick({ dir, streamsDir: streams, callModel: stubborn.callModel, now: () => now, sleep: async () => {} });
  assert.equal(stubborn.calls.length, 2, 'the soft target was tried once');
  assert.deepEqual(r.failed, []);
  assert.equal(JSON.parse(readFileSync(join(dir, 'cards', 'c8.json'), 'utf8')).need, 'y'.repeat(180), 'under the hard limit it is kept');

  ev(dir, 'c9', 'note', 'Fact.', {}, '2026-11-16T11:05:00Z');
  const tooLong = fakeModel(answer({ need: 'z'.repeat(500) }));
  const r2 = await tick({ dir, streamsDir: streams, callModel: tooLong.callModel, now: () => now + 10 * 60e3, sleep: async () => {} });
  assert.equal(r2.failed.length, 1);
  assert.match(r2.failed[0][1], /over 400 characters/);
  assert.equal(existsSync(join(dir, 'cards', 'c9.json')), false);
});

test('a noop answer keeps the card text and marks the inputs seen: no failure, no call next time', async () => {
  const { dir, streams } = board(); let now = T0; ev(dir, 'c6', 'note', 'Fact.', {}, '2026-11-16T11:00:00Z');
  const m = fakeModel('{"noop": true}'), run = () => tick({ dir, streamsDir: streams, callModel: m.callModel, now: () => now });
  assert.deepEqual(validateModelOutput({ noop: true }).noop, true);
  assert.deepEqual(validateModelOutput({ noop: true, title: 'A title' }).fields, { title: 'A title' }, 'a real field wins over noop');
  const r = await run();
  assert.deepEqual(r.called, ['c6']); assert.deepEqual(r.failed, []);
  assert.equal(existsSync(join(dir, 'cards', 'c6.json')), false, 'nothing written');
  assert.equal(loadState(dir).failures.length, 0, 'no failure');
  now += 3600e3; await run(); assert.equal(m.calls.length, 1, 'inputs unchanged: no call');
});

test('the scribe never writes col for a card with a PR; a card without one still gets the hint from its last event', () => {
  const ev = (kind) => ({ id: 'e', at: '2026-11-17T10:00:00.000Z', card: 'c', kind, facts: 'f', refs: {} });
  const meta = { at: '2026-11-17T10:01:00.000Z', model: 'm' };
  const withPr = { id: 'c', col: 'review', status: 'Awaiting review', prs: [{ n: 1, repo: 'o/r', state: 'open' }], drawer: {} };
  const a = applyFields({ events: [ev('done')] }, 'c', withPr, {}, meta);
  assert.equal(a.col, 'review'); assert.equal(a.status, 'Awaiting review');
  const b = applyFields({ events: [{ ...ev('pr'), refs: { pr: 'o/r#7' } }] }, 'c', { ...withPr, prs: [], col: 'idle', status: 'Idle' }, {}, meta);
  assert.equal(b.col, 'idle', 'an event that adds the first PR does not move the card either');
  const c = applyFields({ events: [ev('done')] }, 'c', { id: 'c', col: 'building', status: 'Working', prs: [], drawer: {} }, {}, meta);
  assert.equal(c.col, 'done');
  const d = applyFields({ events: [ev('decision')] }, 'c', { id: 'c', col: 'idle', status: 'Idle', prs: [], drawer: {} }, {}, meta);
  assert.equal(d.col, 'idle', 'a decision event says one was made: it never puts a card on your list');
});

test('an event with no card never makes the scribe write a card called null', async () => {
  const { isCardFileId } = await import('../lib/cardfiles.mjs');
  const { candidateIds } = await import('../lib/scribe.mjs');
  assert.equal(isCardFileId(null), false);
  assert.equal(isCardFileId(undefined), false);
  assert.equal(isCardFileId('a-card'), true);
  assert.deepEqual(candidateIds({ files: new Map([['x', {}]]), events: [{ card: null }, { card: undefined }, { card: 'y' }] }), ['x', 'y']);
});

test('the PR scan finds every repo with an open PR of yours, plus the fixed list, and reads only', async () => {
  const calls = [];
  const runner = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] === 'search') return { ok: true, stdout: JSON.stringify([{ repository: { nameWithOwner: 'dialpad/some-new-repo' } }, { repository: { nameWithOwner: 'dialpad/design' } }, { repository: { nameWithOwner: 'bad name' } }]) };
    return { ok: true, stdout: '[]' };
  };
  const d = await discoverRepos(runner);
  assert.ok(d.repos.includes('dialpad/some-new-repo'), 'a repo no list names is found');
  assert.ok(d.repos.includes('AdaSupport/monorepo'), 'the Ada repo stays');
  assert.equal(d.repos.filter(r => r === 'dialpad/design').length, 1);
  assert.ok(!d.repos.includes('bad name'));
  const out = await listMyPrs(runner);
  assert.deepEqual(out.errors, []);
  assert.ok(calls.every(([cmd, sub, verb]) => cmd === 'gh' && ['search', 'pr'].includes(sub) && ['prs', 'list'].includes(verb)), 'only gh search prs and gh pr list');
  assert.ok(calls.some(c => c.includes('dialpad/some-new-repo') && c.includes('--author')), 'the new repo is listed for its PRs');
  // a failed search falls back to the fixed list and says so
  const down = await discoverRepos(async () => ({ ok: false, error: 'no network' }));
  assert.ok(down.repos.includes('AdaSupport/monorepo')); assert.match(down.errors[0], /search dialpad: no network/);
});

test('the PR scan gives one card per PR, never a second for a PR a hand or agent card already links, and ids never collide', () => {
  const pr = (repo, number, extra = {}) => ({ repo, number, title: `t ${number}`, headRefName: `b${number}`, reviewDecision: '', isDraft: false, updatedAt: '2026-12-14T09:00:00Z', checks: { pass: 1, fail: 0, pending: 0 }, ...extra });
  assert.equal(prCardId('dialpad/design', 553), 'pr-dialpad-design-553');
  assert.equal(prCardId('AdaSupport/monorepo', 17140), 'pr-adasupport-monorepo-17140');
  assert.notEqual(prCardId('dialpad/design', 5), prCardId('other/design', 5));
  const prs = [pr('dialpad/design', 553), pr('dialpad/firespotter', 553), pr('AdaSupport/monorepo', 17140), pr('dialpad/dialtone', 1800), pr('dialpad/uikits', 7, { isDraft: true }), pr('dialpad/dialtone', 1801, { title: 'fix(DLT-9): x' })];
  const boardCards = [
    { id: 'hand-17140', col: 'review', stream: 'ada', prs: [{ n: 17140, repo: 'AdaSupport/monorepo', state: 'open' }] }, // a hand card with the PR
    { id: 'agent-card', col: 'building', stream: 'skills', prs: [{ n: 1800, repo: 'dialpad/dialtone', state: 'open' }] },
    { id: 'pr-uikits-7', col: 'review', stream: 'other', prs: [] }, // made before the owner joined the id
    { id: 'dlt-9', col: 'building', stream: 'skills', ref: 'DLT-9', prs: [] },
  ];
  const plan = planSeed({ prs, boardCards, fileCards: [], streams: [{ id: 'skills', name: 'Skills', status: 'active' }, { id: 'ada', name: 'Ada', status: 'active' }], streamCards: false });
  assert.deepEqual(plan.items.filter(i => i.card).map(i => i.card.id).sort(), ['pr-dialpad-design-553', 'pr-dialpad-firespotter-553'], 'two repos, same number: two cards');
  assert.deepEqual(plan.skipped.map(s => s[0]).sort(), [prCardId('AdaSupport/monorepo', 17140), prCardId('dialpad/dialtone', 1800), prCardId('dialpad/uikits', 7)].sort());
  const link = plan.items.find(i => i.link || i.attach);
  assert.equal((link.link || link.attach).cardId, 'dlt-9', 'a PR whose branch names the ticket joins that effort card instead of getting its own');
  assert.equal(legacyPrCardId('dialpad/uikits', 7), 'pr-uikits-7');
});
