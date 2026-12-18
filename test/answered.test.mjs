import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyAnswered, isAnswered } from '../lib/answered.mjs';
const WITH_CHIEF_COL = 'progress', WITH_CHIEF_STATUS = 'Chief replying'; // the answer-caused case of Chief replying: In Progress
import { applyResponding } from '../lib/responding.mjs';
import { readFolder, contentKey } from '../lib/decisions.mjs';

const T = h => `2026-11-30T${h}:00:00.000Z`;
const KEY = 'k1';
const opts = [{ id: 'a', label: 'Option A' }, { id: 'info', label: 'I need more information' }, { id: 'b', label: 'I need more information first' }];
const item = id => ({ id, type: 'choice', supported: true, options: opts });
// A decision card with questions q1, q2 (open) and q0 (decided by the chief earlier).
const card = (sends, extra = {}, dec = {}) => ({ id: 'decision:2026-11-30/x', auto: 'decision', col: 'waiting', status: 'Awaiting you', stream: 's', comments: [],
  decision: { key: KEY, questionIds: ['q0', 'q1', 'q2'], decidedIds: ['q0'], items: [item('q1'), item('q2')], answered: { sends }, ...dec }, ...extra });
const send = (at, answers, extra = {}) => ({ recordId: 'r' + at, at: T(at), key: KEY, answers, delivery: { status: 'sent' }, ...extra });
const both = [{ id: 'q1', option: 'a' }, { id: 'q2', option: 'a' }];
const reply = at => ({ who: 'Chief of staff', at: T(at), text: 'ok' });
const run = (c, records = []) => applyAnswered(applyResponding([c], records), records)[0];

test('all open questions answered and the chief has NOT replied -> With chief, in the one named column (the answer-caused Responding case)', () => {
  const w = run(card([send('09', both)]));
  assert.equal(w.col, WITH_CHIEF_COL); assert.equal(w.status, WITH_CHIEF_STATUS); assert.equal(w.status, 'Chief replying'); assert.equal(w.activity, 'chief-replying'); assert.equal(w.colHand, 'waiting');
  assert.deepEqual(w.decision.open, []); assert.equal(w.respond.kind, 'answer'); assert.equal(w.was.col, 'done', 'it goes to Done as Answered once the chief replies');
  assert.equal(run(card([send('11', both)], { comments: [reply('10')] })).col, WITH_CHIEF_COL, 'a reply older than the answer does not count');
});

test('answered AND the chief replied at or after the answer -> not With chief: Idle (no questions open), however the reply was written', () => {
  const w = run(card([send('09', both)], { comments: [reply('10')] }));
  assert.equal(w.col, 'done'); assert.equal(w.status, 'Answered'); assert.equal(w.nothingOwed, true); assert.equal(w.colHand, 'waiting'); assert.equal(w.respond, undefined);
  assert.equal(run(card([send('09', both)], { comments: [reply('09')] })).col, 'done', 'a reply at the same moment counts');
  // a reply written through replies.json is merged into comments before this runs (mergeReplies), so it counts the same
  const viaFile = applyAnswered(applyResponding([{ ...card([send('09', both)]), comments: [{ who: 'Chief of staff', at: T('09'), text: 'x' }] }], []), [])[0];
  assert.notEqual(viaFile.col, WITH_CHIEF_COL);
  // an open question brings it back to Waiting, never With chief
  assert.equal(run(card([send('09', [{ id: 'q1', option: 'a' }])], { comments: [reply('10')] })).col, 'waiting');
  // a live PR or terminal puts it where that evidence says
  const hand = { ...card([send('09', both)], { comments: [reply('10')], terminal: 't9' }) };
  const live = { agents: { t9: { state: 'working' } } };
  assert.equal(applyAnswered(applyResponding([hand], []), [], live)[0].col, 'progress');
});

test('With chief and Responding never disagree: With chief is exactly an answered card whose Responding came from an answer', () => {
  const c = card([send('09', both)]);
  const rec = { kind: 'comment', card: { id: c.id }, at: T('11'), text: 'one more thing', delivery: { status: 'sent' } };
  assert.equal(run(c).col, WITH_CHIEF_COL);
  assert.equal(run(c, [rec]).col, 'progress', 'a newer comment is Chief replying');
  const w = run(c); assert.ok(w.respond);
});

test('a send for an earlier page key still answers the questions that exist unchanged; a changed question opens again', () => {
  const r = run(card([send('09', both, { key: 'old' })], { comments: [reply('10')] }));
  assert.equal(r.col, 'done'); assert.deepEqual(r.decision.open, []); assert.equal(r.decision.answered.sends[0].counts, true);
  const changed = run(card([send('09', both, { key: 'old' })], { comments: [reply('10')] }, { items: [{ ...item('q1'), options: [{ id: 'z', label: 'Z' }] }, item('q2')] }));
  assert.equal(changed.col, 'waiting'); assert.deepEqual(changed.decision.open, ['q1']);
  const ok = run(card([send('09', [{ id: 'q1', option: 'a' }])], { comments: [reply('10')] }));
  assert.deepEqual(ok.decision.open, ['q2'], 'a partly answered card lists what is left'); assert.equal(ok.decision.answered.sends[0].counts, true); assert.equal(ok.col, 'waiting');
});

test('a card with options is With chief once its answer went out until the chief replies; an information request or a failed send is not an answer', () => {
  const hand = (extra = {}) => ({ id: 'h', col: 'waiting', status: 'Awaiting you', stream: 's', comments: [reply('10')], drawer: { options: [{ id: 'now', label: 'A. Now' }, { id: 'more', label: 'I need more information' }] }, ...extra });
  const rec = (option, extra = {}) => ({ kind: 'answer', card: { id: 'h' }, at: T('09'), option, delivery: { status: 'sent' }, ...extra });
  const go = (c, records) => applyAnswered(applyResponding([c], records), records)[0];
  assert.equal(go(hand(), [rec('now')]).col, 'done', 'answered and replied: nothing is owed');
  assert.equal(go(hand({ comments: [] }), [rec('now')]).col, WITH_CHIEF_COL, 'answered, no reply yet: with the chief');
  assert.equal(go(hand(), [rec('more')]).col, 'waiting');
  assert.equal(go(hand(), [rec('now', { delivery: { status: 'failed' } })]).col, 'waiting');
  assert.equal(go(hand(), []).col, 'waiting', 'no answer, nothing to be with the chief');
});

test('answers can be split across sends and inbox records; the newest per question wins', () => {
  const c = card([send('08', [{ id: 'q1', option: 'info' }])], { comments: [reply('10')] });
  const rec = { kind: 'answer', card: { id: c.id }, at: T('09'), key: KEY, answers: [{ id: 'q1', option: 'a' }, { id: 'q2', option: 'a' }], delivery: { status: 'sent' } };
  assert.equal(isAnswered(c, [rec]), true);
  assert.equal(isAnswered(c, [{ ...rec, delivery: { status: 'failed' } }]), false, 'a failed send never counts');
  const later = card([send('08', both), send('09', [{ id: 'q2', option: 'info' }])], { comments: [reply('10')] });
  assert.equal(isAnswered(later, []), false, 'a newer information request replaces the earlier answer');
});

test('an information request is not an answer (by id or by label)', () => {
  for (const option of ['info', 'more-info', 'b']) {
    const c = card([send('09', [{ id: 'q1', option: 'a' }, { id: 'q2', option }])], { comments: [reply('10')] });
    assert.equal(run(c).col, 'waiting', option);
  }
});

test('a partly answered card with no reply after the send stays Responding; a fully answered one is With chief', () => {
  const part = [{ id: 'q1', option: 'a' }];
  const r = run(card([send('11', part)], { comments: [reply('10')] }));
  assert.equal(r.col, 'progress'); assert.equal(r.status, 'Chief replying');
  assert.equal(run(card([send('09', part)])).col, 'progress', 'no reply at all');
  assert.equal(run(card([send('11', both)], { comments: [reply('10')] })).col, WITH_CHIEF_COL);
});

test('a new comment after the reply sends it back to Responding', () => {
  const c = card([send('09', both)], { comments: [reply('10')] });
  const rec = { kind: 'comment', card: { id: c.id }, at: T('11'), text: 'one more thing', delivery: { status: 'sent' } };
  assert.equal(run(c, [rec]).col, 'progress');
});

test('a page key change keeps answers that still fit; a send without a key is trusted', () => {
  assert.equal(run(card([send('09', both, { key: 'old' })], { comments: [reply('10')] })).col, 'done');
  assert.equal(run(card([send('09', both, { key: null })], { comments: [reply('10')] })).col, 'done', 'a send without a key is trusted');
});

test('pinned cards are untouched; questions the chief already decided are skipped; no sends stays waiting', () => {
  assert.equal(run(card([send('09', both)], { comments: [reply('10')], pin: true })).col, 'waiting');
  const onlyOne = card([send('09', [{ id: 'q1', option: 'a' }])], { comments: [reply('10')] }, { decidedIds: ['q0', 'q2'] });
  assert.equal(run(onlyOne).col, 'done');
  assert.equal(run(card([send('09', [{ id: 'q1', option: 'a' }])], { comments: [reply('10')] })).col, 'waiting', 'q2 is still open');
  assert.equal(run(card([], { comments: [reply('10')] })).col, 'waiting');
  assert.equal(run({ ...card([send('09', both)], { comments: [reply('10')] }), auto: undefined }).col, 'waiting', 'only decision cards');
});

test('a text question counts as answered with its text', () => {
  const c = card([send('09', [{ id: 'q1', option: 'a' }, { id: 'q2', text: 'free words' }])]);
  assert.equal(run(c).col, WITH_CHIEF_COL);
});

test('the optional free-text notes question does not need an answer', () => {
  const c = card([send('09', both)], {}, { questionIds: ['q0', 'q1', 'q2', 'notes'], optionalIds: ['notes'] });
  assert.equal(run(c).col, WITH_CHIEF_COL);
  assert.equal(run(card([send('09', both)], { comments: [reply('10')] }, { questionIds: ['q0', 'q1', 'q2', 'notes'] })).col, 'done', 'the notes id is optional even without the marker');
});

test('only optional questions open (or none) does not hold a card in Waiting, even with no send', () => {
  const optional = card([], {}, { questionIds: ['notes'], optionalIds: ['notes'], items: [item('notes')] });
  assert.equal(run(optional).col, 'done');
  const empty = card([], {}, { questionIds: [], items: [], decidedIds: [] });
  assert.equal(run(empty).col, 'done');
  // a required question still does
  assert.equal(run(card([], {}, { questionIds: ['q1'], items: [item('q1')] })).col, 'waiting');
});

test('readFolder exposes question ids, decided ids and the send key', () => {
  const root = mkdtempSync(join(tmpdir(), 'board-ans-')), dir = join(root, '2026-11-30', 'decisions', 'x');
  mkdirSync(dir, { recursive: true });
  const decisions = [{ id: 'q0', question: 'a?', status: 'decided' }, { id: 'q1', question: 'b?', options: [{ id: 'a', label: 'A' }] }, { id: 'notes', type: 'text', question: 'more?' }];
  writeFileSync(join(dir, 'decisions.json'), JSON.stringify({ title: 'T', decisions }));
  writeFileSync(join(dir, 'board-answers.json'), JSON.stringify({ sends: [{ recordId: 'r', at: T('09'), key: contentKey(decisions), answers: [{ id: 'q1', option: 'a' }] }] }));
  const { card: c } = readFolder(join(root), '2026-11-30', 'x');
  assert.deepEqual(c.decision.questionIds, ['q0', 'q1', 'notes']); assert.deepEqual(c.decision.optionalIds, ['notes']); assert.deepEqual(c.decision.decidedIds, ['q0']);
  assert.equal(c.decision.answered.sends[0].key, c.decision.key);
});

test('a send that only asks for more information waits With chief, and the chief\'s reply brings it back to Waiting', () => {
  const info = [{ id: 'q1', option: 'info' }];
  const w = run(card([send('09', info)]));
  assert.equal(w.col, WITH_CHIEF_COL); assert.equal(w.status, WITH_CHIEF_STATUS);
  assert.deepEqual(w.decision.open, ['q1', 'q2'], 'more-info is not an answer: the questions stay open');
  const afterReply = run(card([send('09', info)], { comments: [reply('10')] }));
  assert.equal(afterReply.col, 'waiting', 'the follow-up reply returns it to Waiting for the next round');
  // a send with a real answer is not an information request: it stays Responding while q2 is open
  assert.equal(run(card([send('09', [{ id: 'q1', option: 'a' }, { id: 'q2', option: 'info' }])])).col, 'progress');
  // a failed information request never moves it
  assert.equal(run(card([send('09', info, { delivery: { status: 'failed' } })])).col, 'waiting');
});
