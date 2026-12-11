import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { callTool } from '../lib/mcp.mjs';
import { readFolder } from '../lib/decisions.mjs';
import { buildRounds } from '../lib/rounds.mjs';
import { readEvents } from '../lib/events.mjs';
import { setArchived } from '../lib/archive.mjs';

const DATE = '2026-12-10', ID = `decision:${DATE}/chat-record`;
const SUMMARY = '**Two questions wait on you.**\n- **Where:** where the chat record lives.\n- **How long:** how long we keep it.';
const choice = (id, extra = {}) => ({ id, title: `Question ${id}`, question: 'Pick one.', type: 'choice', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], ...extra });

// A real decision folder: q1 answered by a board send, q2 still open.
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-ask-')), sessions = mkdtempSync(join(tmpdir(), 'board-ask-sessions-'));
  const folder = join(sessions, DATE, 'decisions', 'chat-record');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'decisions.json'), JSON.stringify({ version: 1, title: 'Chat record', summary: SUMMARY, stream: 'chat', decisions: [{ ...choice('q1'), status: 'open' }, { ...choice('q2'), status: 'open' }] }, null, 2));
  writeFileSync(join(folder, 'board-answers.json'), JSON.stringify({ version: 1, sends: [{ recordId: 'r1', at: '2026-12-10T09:00:00.000Z', answers: [{ id: 'q1', option: 'a' }], asked: ['q1', 'q2'], shown: { q1: { title: 'Question q1', text: 'A' } }, delivery: { status: 'sent' } }] }));
  return { dir, sessions, folder, db: openDb(':memory:') };
}
const ask = (f, args, extra = {}) => { const r = callTool({ db: f.db, rw: f.db, dir: f.dir, sessions: f.sessions, ...extra }, 'board_ask', { cardId: ID, ...args }); return { ...r, text: r.content[0].text }; };
const decisions = f => JSON.parse(readFileSync(join(f.folder, 'decisions.json'), 'utf8'));
const card = f => readFolder(f.sessions, DATE, 'chat-record').card;

test('board_ask appends the new questions as round 2, keeps the old file, and the card shows them first as new', () => {
  const f = fixture();
  const before = readFileSync(join(f.folder, 'decisions.json'), 'utf8');
  const r = ask(f, { questions: [choice('q3', { title: 'Question three' })] });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /Agent opened round 2: 1 question/);
  assert.equal(readFileSync(join(f.folder, 'decisions.prev.json'), 'utf8'), before, 'the previous file is kept');
  const dj = decisions(f);
  assert.equal(dj.round, 2);
  assert.deepEqual(dj.decisions.map(d => [d.id, d.status]), [['q1', 'open'], ['q2', 'open'], ['q3', 'open']]);
  // The board's own reader and rounds code: q1 stays answered (History), q2 and q3 are open, q3 is new since the send.
  const rounds = buildRounds(card(f).decision);
  assert.deepEqual(rounds.open, ['q3', 'q2']);
  assert.deepEqual(rounds.fresh, ['q3']);
  assert.equal(rounds.history[0].answers[0].id, 'q1');
  // The timeline line.
  const ev = readEvents(join(f.dir, 'events.jsonl')).events;
  assert.deepEqual(ev.map(e => [e.kind, e.card, e.facts, e.refs && e.refs.stream]), [['card_round', ID, 'Agent opened round 2: 1 question', 'chat']]);
  // Another ask is the next round.
  assert.match(ask(f, { questions: [choice('q4')] }).text, /round 3/);
});

test('board_ask refuses a duplicate id, and writes nothing', () => {
  const f = fixture();
  const before = readFileSync(join(f.folder, 'decisions.json'), 'utf8');
  const r = ask(f, { questions: [choice('q2')] });
  assert.equal(r.isError, true);
  assert.match(r.text, /"q2" is already used on this card/);
  const twice = ask(f, { questions: [choice('n1'), choice('n1')] });
  assert.match(twice.text, /"n1" is already used/);
  assert.equal(readFileSync(join(f.folder, 'decisions.json'), 'utf8'), before);
  assert.equal(existsSync(join(f.folder, 'decisions.prev.json')), false);
});

test('board_ask refuses a card that is archived, not a decision card, or has no folder', () => {
  const f = fixture();
  setArchived({ dir: f.dir, id: ID, title: 'Chat record', archived: true });
  assert.match(ask(f, { questions: [choice('q3')] }).text, /archived/);
  assert.match(ask(f, { cardId: 'pr-dialtone-1', questions: [choice('q3')] }).text, /not a decision card/);
  assert.match(ask(f, { cardId: `decision:${DATE}/nope`, questions: [choice('q3')] }).text, /folder for .* is missing/);
  assert.match(ask(f, { cardId: `decision:${DATE}/_closed`, questions: [choice('q3')] }).text, /closed or held/);
  assert.match(ask(f, { cardId: `decision:${DATE}/..`, questions: [choice('q3')] }).text, /not a decision card/);
});

test('board_ask refuses a summary that is long prose, and takes a bold lead with bullets', () => {
  const f = fixture();
  const prose = 'We looked at where the chat record could live and there are several ways to do it. '.repeat(6);
  const bad = ask(f, { summary: prose, questions: [choice('q3')] });
  assert.equal(bad.isError, true);
  assert.match(bad.text, /bold lead line/);
  assert.match(ask(f, { summary: '**Lead.**\nNot a bullet.', questions: [choice('q3')] }).text, /not bullets that start with a bold label/);
  assert.equal(decisions(f).round, undefined, 'a refused round writes nothing');
  const good = ask(f, { summary: '**One more choice.**\n- **Storage:** how to store it.', questions: [choice('q3')] });
  assert.ok(!good.isError, good.text);
  assert.equal(card(f).drawer.summary, '**One more choice.**\n- **Storage:** how to store it.');
});

test('replaceOpen marks the still-open questions superseded only when asked', () => {
  const f = fixture();
  ask(f, { questions: [choice('q3')] });
  assert.deepEqual(decisions(f).decisions.filter(d => d.status === 'decided'), [], 'without replaceOpen the open ones stay open');
  const r = ask(f, { replaceOpen: true, questions: [choice('q5')] });
  assert.match(r.text, /replacing 3 open questions/);
  const dj = decisions(f);
  assert.deepEqual(dj.decisions.map(d => [d.id, d.status, d.answer]), [['q1', 'decided', 'superseded'], ['q2', 'decided', 'superseded'], ['q3', 'decided', 'superseded'], ['q5', 'open', undefined]]);
  const c = card(f);
  assert.deepEqual(c.decision.open, ['q5']);
  assert.equal(c.decision.decidedItems.length, 3);
});

test('a state.json that says nothing is open is brought up to date, so the card does not vanish', () => {
  const f = fixture();
  writeFileSync(join(f.folder, 'state.json'), JSON.stringify({ version: 1, decisions: { open: 0, decided: 2, total: 2 }, updatedAt: '2026-12-10T09:00:00.000Z' }));
  const d = decisions(f); d.decisions.forEach(x => { x.status = 'decided'; x.answer = 'a'; }); writeFileSync(join(f.folder, 'decisions.json'), JSON.stringify(d));
  assert.ok(!ask(f, { questions: [choice('q3')] }).isError);
  assert.deepEqual(JSON.parse(readFileSync(join(f.folder, 'state.json'), 'utf8')).decisions, { open: 1, decided: 2, total: 3 });
  assert.deepEqual(card(f).decision.open, ['q3']);
});

test('oneClick: kept on the question, choice only, and only as the single open question', () => {
  const f = fixture();
  assert.match(ask(f, { questions: [choice('plan', { oneClick: true })] }).text, /only open question/); // q1 and q2 are still open
  assert.match(ask(f, { replaceOpen: true, questions: [choice('plan', { oneClick: true }), choice('other')] }).text, /only open question/);
  assert.match(ask(f, { replaceOpen: true, questions: [{ id: 'free', title: 'Why', question: 'Why?', type: 'text', oneClick: true }] }).text, /only a choice question/);
  assert.ok(!ask(f, { replaceOpen: true, questions: [choice('plan', { oneClick: true })] }).isError);
  const it = card(f).decision.items.find(i => i.id === 'plan');
  assert.equal(it.oneClick, true);
  assert.equal(card(f).decision.items.find(i => i.id !== 'plan'), undefined);
});

test('board_ask in store mode writes the event to the store and refuses an archived card from the store', () => {
  const f = fixture();
  f.db.prepare("INSERT INTO streams (id, name, status) VALUES ('chat', 'Chat', 'active')").run();
  f.db.prepare("INSERT INTO tasks (id, stream_id, stage_id, title, updated_at) VALUES (?, 'chat', 'waiting', 'Chat record', '2026-12-10T09:00:00.000Z')").run(ID);
  const r = ask(f, { questions: [choice('q3')] }, { store: true });
  assert.ok(!r.isError, r.text);
  const row = f.db.prepare("SELECT kind, facts, task_id FROM events WHERE kind = 'card_round'").get();
  assert.deepEqual({ ...row }, { kind: 'card_round', facts: 'Agent opened round 2: 1 question', task_id: ID });
  f.db.prepare('UPDATE tasks SET archived_at = ? WHERE id = ?').run('2026-12-10T10:00:00.000Z', ID);
  assert.match(ask(f, { questions: [choice('q4')] }, { store: true }).text, /archived/);
});
