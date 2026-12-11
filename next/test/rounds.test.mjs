import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countOpen, describeSend, formItems, readAnswers } from '../src/lib/rounds.js';
import { ESC } from '../src/lib/escape.js';
import { fitDec } from '../src/lib/drafts.js';

const opts = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }];
const q = (id, extra = {}) => ({ id, title: id, type: 'choice', supported: true, options: opts, ...extra });
const decision = (items, rounds) => ({ items, optionalIds: [], rounds });
const blank = (d = {}) => ({ pick: '', picks: [], text: '', note: '', ...d });

test('the form shows the open questions in the server order, so a new question is on top', () => {
  const d = decision([q('q1'), q('q2'), q('q3')], { open: ['q3', 'q2'], fresh: ['q3'], current: {}, history: [] });
  assert.deepEqual(formItems(d).map(i => i.id), ['q3', 'q2']); // q1 is answered and left for History
});

test('changing an answer puts that question back on top; a draft for an answered question keeps it in the form after a reload', () => {
  const d = decision([q('q1'), q('q2')], { open: ['q2'], fresh: [], current: {}, history: [] });
  assert.deepEqual(formItems(d, { reopened: { q1: true } }).map(i => i.id), ['q1', 'q2']);
  assert.deepEqual(formItems(d, { drafted: { q1: true } }).map(i => i.id), ['q1', 'q2']);
});

test('the count covers only open questions, so answered ones in History do not inflate it', () => {
  const d = decision([q('q1'), q('q2'), q('q3')], { open: ['q2', 'q3'], fresh: [], current: {}, history: [] });
  const items = formItems(d);
  const c = countOpen(items, { q2: blank({ pick: 'a' }), q3: blank() }, []);
  assert.deepEqual([c.n, c.m], [1, 2]);
});

test('"None of these" counts as answered on its own, "Other" only with its text', () => {
  const items = [q('c'), q('m', { type: 'multi', min: 1, max: 2 })];
  const n = drafts => countOpen(items, drafts, []).n;
  assert.equal(n({ c: blank({ pick: ESC.none }), m: blank({ picks: [ESC.none] }) }), 2);
  assert.equal(n({ c: blank({ pick: ESC.other }), m: blank({ picks: [ESC.other] }) }), 0);
  assert.equal(n({ c: blank({ pick: ESC.other, text: 'x' }), m: blank({ picks: [ESC.other], text: 'y' }) }), 2);
});

test('the answers sent for an escape carry escape, not an option, and a note only for "None of these"', () => {
  const items = [q('c'), q('m', { type: 'multi', min: 2, max: 2 }), q('o')];
  const d = { c: blank({ pick: ESC.none, note: ' unclear ' }), m: blank({ picks: [ESC.other], text: ' mine ', note: 'ignored' }), o: blank({ pick: 'a', note: 'kept' }) };
  const r = readAnswers(items, id => d[id]);
  assert.deepEqual(r.unfinished, []);
  assert.deepEqual(r.answers, [{ id: 'c', escape: 'none', note: 'unclear' }, { id: 'm', escape: 'other', text: 'mine' }, { id: 'o', option: 'a', note: 'kept' }]);
});

test('"Other" with no text is not sent and stays in the form, it never blocks the rest', () => {
  const items = [q('c'), q('o')];
  const d = { c: blank({ pick: ESC.other }), o: blank({ pick: 'b' }) };
  const r = readAnswers(items, id => d[id]);
  assert.deepEqual(r.answers, [{ id: 'o', option: 'b' }]);
  assert.deepEqual(r.unfinished, ['c']);
});

// ---------- partial sends: any mix of answers and notes ----------
const form = [q('q1'), q('q2'), q('q3'), q('m', { type: 'multi', min: 2, max: 3 }), { id: 'notes', title: 'Anything else?', type: 'text', supported: true, maxLength: 4000 }];
const read = d => readAnswers(form, id => d[id] || blank());

test('a note on a question with nothing picked is sent as { id, note } and the question stays open', () => {
  const d = { q2: blank({ note: ' not sure yet ' }) };
  const r = read(d);
  assert.deepEqual(r.answers, [{ id: 'q2', note: 'not sure yet' }]);
  assert.deepEqual(describeSend(r, ['q1', 'q2', 'q3', 'm', 'notes'], ['notes']), { empty: false, text: '1 note; 4 questions stay open' });
});

test('only some questions answered: the rest are simply left out', () => {
  const r = read({ q1: blank({ pick: 'a' }), q3: blank({ pick: 'b', note: 'why' }) });
  assert.deepEqual(r.answers, [{ id: 'q1', option: 'a' }, { id: 'q3', option: 'b', note: 'why' }]);
});

test('answers, notes on open questions and the card-level note in one send are counted plainly', () => {
  const d = { q1: blank({ pick: 'a' }), q2: blank({ pick: 'b' }), m: blank({ picks: ['a', 'b'] }), q3: blank({ note: 'later' }), notes: blank({ text: 'one more thing' }) };
  const r = read(d);
  assert.deepEqual(r.answers.map(a => a.id), ['q1', 'q2', 'q3', 'm', 'notes']);
  assert.equal(describeSend(r, ['q1', 'q2', 'q3', 'm', 'notes'], ['notes']).text, '3 answers and 2 notes; 1 question stays open');
});

test('a multi outside its range is not sent as an answer, keeps its picks, and its note still goes', () => {
  const r = read({ m: blank({ picks: ['a'], note: 'which others?' }) });
  assert.deepEqual(r.answers, [{ id: 'm', note: 'which others?' }]);
  assert.deepEqual(r.unfinished, ['m']);
  assert.equal(describeSend(r, ['m'], []).text, '1 note; 1 question stays open; 1 unfinished pick not sent');
});

test('"None of these" with a note answers nothing but is still sent, and its question stays open', () => {
  const r = read({ q1: blank({ pick: ESC.none, note: 'unclear' }) });
  assert.deepEqual(r.answers, [{ id: 'q1', escape: 'none', note: 'unclear' }]);
  assert.equal(describeSend(r, ['q1', 'q2'], []).text, '1 answer; 2 questions stay open');
});

test('an empty form says there is nothing to send', () => {
  assert.deepEqual(describeSend(read({}), ['q1'], []), { empty: true, text: 'Nothing to send yet' });
});

test('a saved "None of these" or "Other" survives the check against the card, and a gone option does not', () => {
  const items = [q('c'), q('m', { type: 'multi', min: 1, max: 2 })];
  const out = fitDec({ c: { pick: ESC.other, text: 'x' }, m: { picks: ['zz', ESC.none] } }, items);
  assert.deepEqual(out, { c: { pick: ESC.other, text: 'x' }, m: { picks: [ESC.none] } });
});
