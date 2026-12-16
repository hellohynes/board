// The written Now-panel summary: what an answer must pass before it is stored, and when the writer runs. Only rules the user decided:
// a cited id that is not a card is dropped, text with a number, name or day that is not in the facts is rejected, one run per input hash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { inputFromFacts, validateAnswer, factProblem, NoteRejected } from '../lib/briefing/summary.mjs';
import { createSummaryWriter } from '../lib/briefing/writer.mjs';

const facts = (over = {}) => ({
  day: 'Wednesday', total: 2,
  waiting: [{ h: 'c1', id: 'card-a', title: 'Pick the default sort order', effort: 'Ledger kit', kind: 'decision' }, { h: 'c2', id: 'card-b', title: 'Fix list scroll position', effort: 'Orchard app', kind: 'review' }],
  events: [{ h: 'c1', id: 'card-a', title: 'Pick the default sort order', kind: 'answered', when: 'today' }],
  meeting: { title: 'Orchard Sync', when: 'tomorrow', time: '10:30 AM', project: 'Orchard app' }, ...over,
});
const input = inputFromFacts(facts());

test('a cited id that is not a card is dropped, never stored', () => {
  const answer = { headlines: ['Two cards need you'], summary: [{ t: 'Two cards need you', cites: ['c1', 'c9', 'card-zzz'] }, { t: 'and one is a review', cites: ['c2'] }] };
  const real = new Set(['card-a', 'card-b']);
  const out = validateAnswer(answer, input, { cardExists: id => real.has(id) });
  assert.deepEqual(out.summary.map(s => s.cites), [['card-a'], ['card-b']]);
  assert.equal(out.dropped, 2, 'c9 (no such handle) and card-zzz (not in the input) are both dropped');
  const gone = validateAnswer(answer, input, { cardExists: id => id === 'card-b' }); // a handle whose card was deleted meanwhile
  assert.deepEqual(gone.summary.map(s => s.cites), [[], ['card-b']]);
  assert.throws(() => validateAnswer({ ...answer, summary: [{ t: 'Two cards need you', cites: ['c9'] }] }, input, { cardExists: () => true }), NoteRejected, 'cards wait, so a summary that cites none is rejected');
});

test('text with a number, name or day that is not in the facts is rejected', () => {
  assert.equal(factProblem('Two cards need you, and Orchard Sync is tomorrow at 10:30 AM', input), null);
  assert.match(factProblem('Seven cards need you', input), /seven/);
  assert.match(factProblem('3 cards need you', input), /number 3/);
  assert.match(factProblem('Priya asked about the sort order', input), /Priya/);
  assert.match(factProblem('Orchard Sync moved to Friday', input), /Friday/);
  assert.match(factProblem('Your 11:45 is next', input), /number 11/);
  assert.match(factProblem('See [1] for the sort order', input), /markup/);
  const wrong = { headlines: ['Two cards need you'], summary: [{ t: 'Priya needs a decision on the sort order', cites: ['c1'] }] };
  assert.throws(() => validateAnswer(wrong, input), /Priya/);
  const mixed = validateAnswer({ headlines: ['Nine cards need you', 'Two cards need you'], summary: [{ t: 'Two cards need you', cites: ['c1'] }] }, input);
  assert.deepEqual(mixed.headlines.map(h => h[0].t), ['Two cards need you'], 'a headline that invents a fact is left out, a good one stays');
});

// The writer, with its clock, timers and model stubbed: nothing waits, nothing reaches a real model.
function harness(over = {}) {
  const db = openDb(':memory:');
  let cur = input, calls = 0, t = Date.parse('2026-12-16T12:00:00Z');
  const timers = [];
  const answer = () => ({ headlines: ['Two cards need you'], summary: [{ t: 'Two cards need you', cites: ['c1'] }] });
  const w = createSummaryWriter({
    db, getInput: () => cur, config: () => ({ model: 'm' }), now: () => t, debounceMs: 60e3,
    setTimer: (fn, ms) => { const x = { fn, ms }; timers.push(x); return x; }, clearTimer: x => { x.cleared = true; },
    callModel: async () => { calls++; return { text: JSON.stringify((over.answer || answer)()) }; }, ...over.writer,
  });
  return { db, w, timers, calls: () => calls, set: i => { cur = i; }, tick: ms => { t += ms; }, fire: async () => { const x = timers.filter(y => !y.cleared).pop(); x.cleared = true; await x.fn(); await new Promise(r => setImmediate(r)); } };
}

test('one run per input hash: stored, running, queued and failed hashes are not started again; a changed hash is debounced', async () => {
  const h = harness();
  h.w.request('open'); // nothing was ever written: the first run does not wait
  assert.equal(h.timers[0].ms, 0);
  await h.fire();
  assert.equal(h.calls(), 1);
  assert.equal(h.w.view(input.hash).written.current, true);
  assert.equal(h.w.request('open').action, 'stored');
  assert.equal(h.w.request('event').action, 'stored');
  assert.equal(h.timers.length, 1, 'an unchanged hash starts nothing, however many polls or events ask');
  // the facts change: one 60 s wait, and a second event inside it is the same run
  h.set(inputFromFacts(facts({ total: 3 })));
  assert.equal(h.w.request('event').wait, 60e3);
  assert.equal(h.w.request('event').action, 'queued');
  assert.equal(h.timers.filter(x => !x.cleared).length, 1);
  assert.deepEqual(h.w.view('x').writing, [{ kind: 'summary', state: 'queued' }]);
  await h.fire();
  assert.equal(h.calls(), 2);
  assert.equal(h.w.request('open').action, 'stored');
});

test('a run that fails leaves the template (nothing written) and is not retried for the same hash', async () => {
  const h = harness({ writer: { callModel: async () => { throw new Error('model unreachable'); } } });
  h.w.request('open');
  await h.fire();
  const v = h.w.view(input.hash);
  assert.equal(v.written, null, 'nothing stored: the page keeps the template headline');
  assert.equal(v.failed.hash, input.hash);
  assert.equal(h.w.request('open').action, 'failed');
  assert.equal(h.timers.length, 1);
  const changed = inputFromFacts(facts({ total: 4 }));
  h.set(changed);
  assert.equal(h.w.view(changed.hash).failed, null, 'new facts: the old failure is no longer shown');
});

test('an answer that invents a fact gets one second try with the reason, then falls back', async () => {
  const prompts = [];
  const h = harness({ writer: { callModel: async (_c, p) => { prompts.push(p); return { text: JSON.stringify({ headlines: ['Priya sent two cards'], summary: [{ t: 'Two cards need you', cites: ['c1'] }] }) }; } } });
  h.w.request('open');
  await h.fire();
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /rejected: the name "Priya"/);
  assert.equal(h.w.view(input.hash).written, null);
});
