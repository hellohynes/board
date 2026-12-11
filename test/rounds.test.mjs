import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildRounds } from '../lib/rounds.mjs';
import { validateAnswers } from '../lib/decisions.mjs';
import { moreInfoOnly, openQuestions } from '../lib/questions.mjs';

const opts = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }];
const q = (id, title, extra = {}) => ({ id, title, question: 'q', type: 'choice', supported: true, options: opts, ...extra });
const send = (recordId, at, answers, extra = {}) => ({ recordId, at, key: 'k', answers, ...extra });
const dec = (items, sends = [], extra = {}) => ({ key: 'k', questionIds: items.map(i => i.id), items, decidedIds: [], optionalIds: [], decidedItems: [], answered: { sends }, ...extra });

test('an answered question leaves the open set and becomes a history entry with its note', () => {
  const r = buildRounds(dec([q('q1', 'One?'), q('q2', 'Two?')], [send('r1', '2026-12-10T10:00:00Z', [{ id: 'q1', option: 'b', note: 'because' }])]));
  assert.deepEqual(r.open, ['q2']);
  assert.deepEqual(r.history.map(g => g.answers.map(a => [a.id, a.text, a.note, a.current])), [[['q1', 'Beta', 'because', true]]]);
  assert.deepEqual(r.current.q1, { text: 'Beta', note: 'because', at: '2026-12-10T10:00:00Z' });
});

test('a question that arrives after the last send goes first and is marked fresh; sends before the asked list gave no signal', () => {
  const items = [q('q1', 'One?'), q('q2', 'Two?'), q('q3', 'Clarifying?')];
  const answered = [{ id: 'q1', option: 'a' }];
  const r = buildRounds(dec(items, [send('r1', '2026-12-10T10:00:00Z', answered, { asked: ['q1', 'q2'] })]));
  assert.deepEqual(r.open, ['q3', 'q2']);
  assert.deepEqual(r.fresh, ['q3']);
  assert.deepEqual(buildRounds(dec(items, [send('r1', '2026-12-10T10:00:00Z', answered)])).open, ['q2', 'q3']);
});

test('a re-render that replaced the question keeps the old answer, titled from what the send recorded', () => {
  const r = buildRounds(dec([q('n1', 'Clearer?')], [send('r1', '2026-12-10T10:00:00Z', [{ id: 'q1', option: 'a', note: 'keep this' }], { asked: ['q1'], shown: { q1: { title: 'Old title?', text: 'Alpha' } } })]));
  assert.deepEqual(r.open, ['n1']);
  const row = r.history[0].answers[0];
  assert.deepEqual([row.title, row.text, row.note, row.askable], ['Old title?', 'Alpha', 'keep this', false]);
});

test('answering again keeps the older send in history, marked replaced, and the newest is the current answer', () => {
  const r = buildRounds(dec([q('q1', 'One?')], [
    send('r1', '2026-12-10T10:00:00Z', [{ id: 'q1', option: 'a', note: 'first' }]),
    send('r2', '2026-12-10T11:00:00Z', [{ id: 'q1', option: 'b' }]),
  ]));
  assert.deepEqual(r.history.map(g => g.id), ['r2', 'r1']);
  assert.deepEqual(r.history.map(g => [g.answers[0].current, g.answers[0].replaced]), [[true, false], [false, true]]);
  assert.equal(r.history[1].answers[0].note, 'first');
});

test('the file copy and the inbox copy of one send are one history entry', () => {
  const s = send('r1', '2026-12-10T10:00:00Z', [{ id: 'q1', option: 'a' }]);
  const r = buildRounds(dec([q('q1', 'One?')], [{ ...s, files: [{ name: 'x.png' }] }, { ...s }]));
  assert.equal(r.history.length, 1);
  assert.equal(r.history[0].files.length, 1);
  assert.equal(r.history[0].answers[0].current, true);
});

test('questions the agent already decided on the page are listed as decided on the page', () => {
  const r = buildRounds(dec([q('q2', 'Two?')], [], { questionIds: ['q1', 'q2'], decidedIds: ['q1'], decidedItems: [{ ...q('q1', 'One?'), answer: 'b', note: 'noted' }] }));
  assert.equal(r.history[0].page, true);
  assert.deepEqual([r.history[0].answers[0].text, r.history[0].answers[0].note], ['Beta', 'noted']);
});

test('a failed send is not history, and "None of these" keeps the question open', () => {
  const items = [q('q1', 'One?'), q('q2', 'Two?')];
  const r = buildRounds(dec(items, [
    send('r1', '2026-12-10T10:00:00Z', [{ id: 'q1', option: 'a' }], { delivery: { status: 'failed' } }),
    send('r2', '2026-12-10T11:00:00Z', [{ id: 'q2', escape: 'none', text: 'None of these: unclear' }]),
  ]));
  assert.deepEqual(r.open, ['q1', 'q2']);
  assert.deepEqual(r.history.map(g => g.id), ['r2']);
  assert.equal(r.history[0].answers[0].current, false);
  assert.equal(r.history[0].answers[0].text, 'None of these: unclear');
});

// ---------- the board's own escape answers ----------
const card = () => ({ decision: { items: [
  q('c1', 'C'), q('m1', 'M', { type: 'multi', min: 2, max: 2 }), { id: 't1', title: 'T', type: 'toggle', supported: true }, { id: 'x1', title: 'X', type: 'text', supported: true, maxLength: 10 }] } });

test('"None of these" and "Other" reach the agent as unambiguous text with no option', () => {
  const ok = validateAnswers(card(), [{ id: 'c1', escape: 'none', note: ' I do not get the question ' }, { id: 'm1', escape: 'other', text: ' something else ' }]);
  assert.deepEqual(ok.answers, [
    { id: 'c1', escape: 'none', text: 'None of these: I do not get the question' },
    { id: 'm1', escape: 'other', text: 'Other: something else' },
  ]);
  assert.deepEqual(validateAnswers(card(), [{ id: 'c1', escape: 'none' }]).answers, [{ id: 'c1', escape: 'none', text: 'None of these' }]);
});

test('an escape answer needs text for Other, and only choices and multi-selects offer it', () => {
  for (const bad of [[{ id: 'c1', escape: 'other' }], [{ id: 'c1', escape: 'other', text: '  ' }], [{ id: 't1', escape: 'none' }], [{ id: 'x1', escape: 'other', text: 'x' }], [{ id: 'c1', escape: 'maybe' }]])
    assert.ok(validateAnswers(card(), bad).error, JSON.stringify(bad));
});

test('"Other" answers the question, "None of these" leaves it open for the clarified question', () => {
  const d = answers => ({ key: 'k', questionIds: ['q1'], items: [q('q1', 'One?')], answered: { sends: [{ at: '2026-12-10T10:00:00Z', key: 'k', answers }] } });
  assert.deepEqual(openQuestions(d([{ id: 'q1', escape: 'other', text: 'Other: x' }])).required, []);
  assert.deepEqual(openQuestions(d([{ id: 'q1', escape: 'none', text: 'None of these' }])).required, ['q1']);
});

// ---------- partial sends: a note with no answer ----------
test('a note on a question with nothing picked reaches the agent as { id, note }, with no option', () => {
  const c = card();
  const ok = validateAnswers(c, [{ id: 'c1', note: ' not sure yet ' }, { id: 'm1', note: 'which ones?' }, { id: 't1', note: 'depends' }]);
  assert.deepEqual(ok.answers, [{ id: 'c1', note: 'not sure yet' }, { id: 'm1', note: 'which ones?' }, { id: 't1', note: 'depends' }]);
});

test('answers, notes, and escape answers can be mixed in one send; an empty or text-only entry still fails', () => {
  const ok = validateAnswers(card(), [{ id: 'c1', option: 'a' }, { id: 'm1', note: 'unsure' }, { id: 'x1', text: 'hi' }]);
  assert.deepEqual(ok.answers, [{ id: 'c1', option: 'a' }, { id: 'm1', note: 'unsure' }, { id: 'x1', text: 'hi' }]);
  const esc = validateAnswers(card(), [{ id: 'c1', escape: 'none', note: 'unclear' }, { id: 'm1', note: 'unsure' }]);
  assert.deepEqual(esc.answers, [{ id: 'c1', escape: 'none', text: 'None of these: unclear' }, { id: 'm1', note: 'unsure' }]);
  for (const bad of [[{ id: 'c1' }], [{ id: 'c1', note: '  ' }], [{ id: 'x1', note: 'a note' }]]) assert.ok(validateAnswers(card(), bad).error, JSON.stringify(bad));
});

test('a note on an open question is no answer: the question stays open, and History shows the note', () => {
  const items = [q('q1', 'One?'), q('q2', 'Two?')];
  const sends = [send('r1', '2026-12-10T10:00:00Z', [{ id: 'q1', note: 'thinking' }, { id: 'q2', option: 'a' }])];
  assert.deepEqual(openQuestions(dec(items, sends)).required, ['q1']);
  const r = buildRounds(dec(items, sends));
  assert.deepEqual(r.open, ['q1']);
  const row = r.history[0].answers.find(a => a.id === 'q1');
  assert.deepEqual([row.noteOnly, row.text, row.note, row.current, row.replaced], [true, '', 'thinking', false, false]);
  assert.equal(r.current.q1, undefined);
});

test('a note after an answer does not replace the answer, and a note-only send is not a "more information" send', () => {
  const items = [q('q1', 'One?')];
  const sends = [send('r1', '2026-12-10T10:00:00Z', [{ id: 'q1', option: 'a' }]), send('r2', '2026-12-10T11:00:00Z', [{ id: 'q1', note: 'also' }])];
  assert.deepEqual(openQuestions(dec(items, sends)).required, []);
  assert.equal(moreInfoOnly([{ id: 'q1', note: 'also' }], items), false);
  assert.equal(moreInfoOnly([{ id: 'q1', note: 'also' }, { id: 'q1', escape: 'none', text: 'None of these' }], items), true);
});
