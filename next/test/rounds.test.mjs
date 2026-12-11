import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countOpen, formItems, readAnswers } from '../src/lib/rounds.js';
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
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.answers, [{ id: 'c', escape: 'none', note: 'unclear' }, { id: 'm', escape: 'other', text: 'mine' }, { id: 'o', option: 'a', note: 'kept' }]);
});

test('"Other" with no text is an error, not a send', () => {
  const r = readAnswers([q('c')], () => blank({ pick: ESC.other }));
  assert.equal(r.answers.length, 0);
  assert.match(r.errors[0], /Write your answer/);
});

test('a saved "None of these" or "Other" survives the check against the card, and a gone option does not', () => {
  const items = [q('c'), q('m', { type: 'multi', min: 1, max: 2 })];
  const out = fitDec({ c: { pick: ESC.other, text: 'x' }, m: { picks: ['zz', ESC.none] } }, items);
  assert.deepEqual(out, { c: { pick: ESC.other, text: 'x' }, m: { picks: [ESC.none] } });
});
