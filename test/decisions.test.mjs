import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scanDecisions, validateAnswers, writeBoardAnswers, guessStream, hiddenHandCards } from '../lib/decisions.mjs';
import { writeRecord } from '../lib/record.mjs';
import { formatMessage } from '../lib/hc.mjs';

const STREAMS = [{ id: 'callout' }, { id: 'dttext-slide' }];
function folder(root, date, name, decisions, extra = {}) {
  const dir = join(root, date, 'decisions', name); mkdirSync(dir, { recursive: true });
  const dj = typeof decisions === 'string' ? decisions : JSON.stringify({ version: 1, title: `Title ${name}`, summary: 'S', decisions, ...extra.dj });
  writeFileSync(join(dir, 'decisions.json'), dj);
  if (extra.state !== null) writeFileSync(join(dir, 'state.json'), typeof extra.state === 'string' ? extra.state : JSON.stringify({ version: 1, updatedAt: '2026-11-16T10:00:00.000Z', decisions: { open: 1, decided: 0, total: 1 }, ...extra.state }));
  return dir;
}
const choice = (id, status = 'open') => ({ id, title: `Q ${id}`, question: 'Which?', type: 'choice', status, options: [{ id: 'a', label: 'A', detail: 'da' }, { id: 'b', label: 'B' }], recommended: 'a', ...(status === 'decided' ? { answer: 'a' } : {}) });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'board-dec-'));
  folder(root, '2026-11-15', 'callout-2b-review', [choice('x')], { dj: { blocks: [{ id: 'l', type: 'link', label: 'Demo', path: 'http://localhost:1/' }, { id: 'e', for: 'x', type: 'evidence', items: ['one'] }] } });
  folder(root, '2026-11-13', 'dlt-3825-recheck', [choice('y')]);
  folder(root, '2026-11-14', '_closed', [choice('z')]);                       // not a decision folder at all
  folder(root, '2026-11-14', 'already-decided', [choice('d', 'decided')], { state: { decisions: { open: 0, decided: 1, total: 1 } } });
  folder(root, '2026-11-14', 'state-says-done', [choice('s')], { state: { decisions: { open: 0, decided: 1, total: 1 } } });
  folder(root, '2026-11-12', 'broken', '{ not json');
  folder(root, '2026-11-12', 'broken-state', [choice('q')], { state: '{{' });
  mkdirSync(join(root, '2026-11-12', 'decisions', '_held', 'inner'), { recursive: true });
  folder(root, '2026-11-12', '_held', [choice('h')]);
  return root;
}

test('open decision folders become waiting cards; _closed, _held and decided ones are ignored', () => {
  const { cards, errors } = scanDecisions(fixture(), { streams: STREAMS, mapping: { 'dlt-3825-recheck': 'dttext-slide' } });
  assert.deepEqual(cards.map(c => c.id).sort(), ['decision:2026-11-13/dlt-3825-recheck', 'decision:2026-11-15/callout-2b-review']);
  const c = cards.find(x => x.id.endsWith('callout-2b-review'));
  assert.equal(c.col, 'blocked'); assert.equal(c.title, 'Title callout-2b-review'); assert.equal(c.need, 'Q x'); assert.equal(c.stream, 'callout');
  assert.equal(c.updatedAt, '2026-11-16T10:00:00.000Z');
  assert.equal(c.decision.blocks.length, 1, 'a block without "for" belongs to the page');
  assert.equal(c.decision.items[0].blocks.length, 1, 'a block with "for" belongs to its decision');
  assert.equal(cards.find(x => x.id.endsWith('dlt-3825-recheck')).stream, 'dttext-slide');
  assert.equal(errors.length, 2);
});

test('a malformed file is reported, the other cards still load', () => {
  const { cards, errors } = scanDecisions(fixture(), { streams: STREAMS });
  assert.ok(errors.some(e => /2026-11-12\/broken\/decisions\.json is not valid JSON/.test(e)));
  assert.ok(errors.some(e => /broken-state\/state\.json is not valid JSON/.test(e)));
  assert.ok(cards.length >= 2);
});

test('stream: decisions.json hint, then the board.json mapping, then the folder name, else other', () => {
  assert.equal(guessStream('d', 'x', 'callout', STREAMS), 'callout');
  assert.equal(guessStream('d', 'x', 'nope', STREAMS, { x: 'dttext-slide' }), 'dttext-slide');
  assert.equal(guessStream('d', 'callout-2b', undefined, STREAMS), 'callout');
  assert.equal(guessStream('d', 'callouts', undefined, STREAMS), 'other');
});

const card = () => scanDecisions(fixtureWith([
  choice('c1'), { id: 'm1', title: 'M', question: 'q', type: 'multi', status: 'open', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }], min: 1, max: 2 },
  { id: 't1', title: 'T', question: 'q', type: 'toggle', status: 'open' }, { id: 'x1', title: 'X', question: 'q', type: 'text', status: 'open', maxLength: 10 },
  { id: 's1', title: 'S', question: 'q', type: 'scale', status: 'open' }]), { streams: STREAMS }).cards[0];
function fixtureWith(decisions) { const r = mkdtempSync(join(tmpdir(), 'board-dec-')); folder(r, '2026-11-16', 'one', decisions); return r; }

test('answers are checked against the open decisions and cleaned', () => {
  const c = card();
  const ok = validateAnswers(c, [{ id: 'c1', option: 'b', note: ' hi ' }, { id: 'm1', options: ['c', 'a'] }, { id: 't1', value: false }, { id: 'x1', text: '  yes  ' }]);
  assert.deepEqual(ok.answers, [{ id: 'c1', option: 'b', note: 'hi' }, { id: 'm1', options: ['a', 'c'] }, { id: 't1', value: false }, { id: 'x1', text: 'yes' }]);
  for (const bad of [[], [{ id: 'nope', option: 'a' }], [{ id: 'c1', option: 'zz' }], [{ id: 'c1', option: 'a' }, { id: 'c1', option: 'b' }], [{ id: 'm1', options: ['a', 'b', 'c'] }], [{ id: 'm1', options: [] }],
    [{ id: 't1', value: 'yes' }], [{ id: 'x1', text: 'x'.repeat(11) }], [{ id: 's1', value: 3 }], [{ id: 'c1', option: 'a', note: 'n'.repeat(4001) }]]) assert.ok(validateAnswers(c, bad).error, JSON.stringify(bad));
  assert.equal(c.decision.items.find(i => i.id === 's1').supported, false);
});

test('board-answers.json is written beside the page, never touches decisions.json or state.json, and keeps every send', () => {
  const root = fixtureWith([choice('c1')]);
  const c = scanDecisions(root, { streams: STREAMS }).cards[0], dir = c.decision.dir;
  const before = ['decisions.json', 'state.json'].map(f => readFileSync(join(dir, f), 'utf8'));
  const file = writeBoardAnswers(c, { recordId: 'r1', at: '2026-11-16T11:00:00Z', answers: [{ id: 'c1', option: 'a' }], files: [{ name: 'a.png', path: '/x/a.png', size: 1, type: 'image/png' }], delivery: { status: 'pending' } });
  writeBoardAnswers(c, { recordId: 'r1', delivery: { status: 'sent' } });
  writeBoardAnswers(c, { recordId: 'r2', at: '2026-11-16T12:00:00Z', answers: [{ id: 'c1', option: 'b' }], files: [], delivery: { status: 'sent' } });
  assert.equal(file, join(dir, 'board-answers.json'));
  const j = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(j.card, '2026-11-16/one'); assert.deepEqual(j.sends.map(s => s.recordId), ['r1', 'r2']);
  assert.equal(j.sends[0].delivery.status, 'sent'); assert.equal(j.sends[0].answers[0].option, 'a', 'a delivery update keeps the answers');
  assert.deepEqual(['decisions.json', 'state.json'].map(f => readFileSync(join(dir, f), 'utf8')), before);
  const again = scanDecisions(root, { streams: STREAMS }).cards[0];
  assert.equal(again.decision.answered.sends.length, 2);
  assert.equal(again.decision.answered.sends[0].files[0].url, '/inbox/r1/a.png');
  assert.ok(!JSON.stringify(again.decision.answered).includes('/x/a.png'), 'no absolute paths go to the page');
});

test('the inbox record for a decision card has a safe file name; the message carries the answers as one line of JSON', () => {
  const inbox = mkdtempSync(join(tmpdir(), 'board-inbox-'));
  const answers = [{ id: 'c1', option: 'a', note: 'line one\nline two' }];
  const { record, file } = writeRecord(inbox, { kind: 'answer', clientId: 'c-1', text: '', card: { id: 'decision:2026-11-16/one', title: 'T', stream: 'other' }, answers, delivery: { status: 'pending' } }, [], new Date('2026-11-16T10:00:00.000Z'));
  assert.equal(record.id, '20261116-100000-000-2026-11-16-one');
  const msg = formatMessage({ ...record, file, answersFile: '/s/board-answers.json' });
  assert.ok(msg.startsWith('BOARD ANSWER card=2026-11-16/one title=T answers=[{"id":"c1","option":"a","note":"line one\\nline two"}]'));
  assert.ok(!msg.includes('\n') && msg.includes('answers-file=/s/board-answers.json') && msg.includes('record='));
});

test('need is the first required open question, never an optional one; the open list is the required ones', () => {
  const root = fixtureWith([
    { id: 'notes', title: 'Notes (optional)', question: 'more?', type: 'text', status: 'open' },
    { id: 'q1', title: 'First real?', question: 'q', type: 'choice', status: 'open', options: [{ id: 'a', label: 'A' }] },
    { id: 'q2', title: 'Anything else?', question: 'q', type: 'text', status: 'open' },
    { id: 'q3', title: 'Second real?', question: 'q', type: 'choice', status: 'open', options: [{ id: 'b', label: 'B' }] },
  ]);
  const c = scanDecisions(root, { streams: STREAMS }).cards[0];
  assert.equal(c.need, 'First real?');
  assert.deepEqual(c.decision.open, ['q1', 'q3']);
  assert.deepEqual(c.decision.optionalIds.sort(), ['notes', 'q2']);
});

test('a hand Waiting card that is the same thing as a decision card is hidden; pinned and unrelated ones stay', () => {
  const auto = scanDecisions(fixture(), { streams: STREAMS }).cards;
  const hand = [{ id: 'callout-2b-review', col: 'waiting' }, { id: 'dlt-3825', col: 'waiting' }, { id: 'dlt-3825', col: 'done' }, { id: 'callout', col: 'waiting', pin: true }, { id: 'c2', col: 'waiting' }];
  assert.deepEqual([...hiddenHandCards(hand, auto)].sort(), ['callout-2b-review', 'dlt-3825']);
  assert.equal(hiddenHandCards([{ id: 'dlt-3825', col: 'done' }], auto).size, 0);
});
