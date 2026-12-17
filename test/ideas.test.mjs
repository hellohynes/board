import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { runOp } from '../lib/ops.mjs';
import { addIdeaAndAsk, ideasForEffort } from '../lib/ideas.mjs';
import { checkInbox } from '../lib/contract.mjs';
import { register } from '../lib/agents.mjs';

const CHIEF = { role: 'chief:dialpad', address: 't1' };
function seed() {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO efforts (id, title, created_at, source, state, state_at) VALUES ('board', 'The board', '2026-12-01', 'test', 'open', '2026-12-01'), ('ada-config', 'Config agent', '2026-12-01', 'test', 'open', '2026-12-01')").run();
  register(db, { role: 'chief:dialpad', address: 't1', name: 'chief' });
  register(db, { role: 'chief:ada', address: 't5', name: 'ada chief' });
  return db;
}
const as = (db, actorKind, op, args, extra = {}) => runOp(db, { op, args, actorKind, actor: actorKind === 'human' ? 'user' : extra.chief ? extra.chief.address : 't9', ...extra });
const idea = (db, id) => db.prepare('SELECT * FROM ideas WHERE id = ?').get(id);
const addIdea = (db, kind = 'human', title = 'Stream columns view') => as(db, kind, 'add_item', { effort: 'board', kind: 'idea', title, note: 'one column per stream' });

test('add_item kind idea works for a person, an agent and a rule, makes no card, and the other kinds still work', () => {
  const db = seed();
  for (const kind of ['human', 'agent', 'rule']) {
    const r = addIdea(db, kind, `Idea from ${kind}`);
    assert.equal(r.ok, true, r.error);
    assert.deepEqual([idea(db, r.itemId).status, idea(db, r.itemId).effort_id], ['potential', 'board']);
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tasks').get().n, 0, 'an idea is not a card');
  assert.equal(as(db, 'agent', 'add_item', { effort: 'board', kind: 'todo', title: 'Send the note' }).ok, true);
  assert.equal(db.prepare("SELECT item_kind k FROM tasks").get().k, 'todo');
  const bad = as(db, 'agent', 'add_item', { effort: 'board', kind: 'wish', title: 'x' });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /idea/);
});

test('an agent cannot set accepted or dropped; a person can set any status; a chief marks evaluating only', () => {
  const db = seed();
  const { itemId } = addIdea(db);
  for (const status of ['accepted', 'dropped', 'evaluating']) {
    const r = as(db, 'agent', 'set_idea_status', { item: itemId, status });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'refused');
  }
  assert.equal(idea(db, itemId).status, 'potential');
  const chief = (status) => as(db, 'agent', 'set_idea_status', { item: itemId, status }, { chief: CHIEF });
  assert.equal(chief('accepted').code, 'refused', 'a chief never accepts');
  assert.equal(chief('evaluating').ok, true);
  assert.equal(idea(db, itemId).status, 'evaluating');
  assert.equal(as(db, 'agent', 'set_idea_status', { item: itemId, status: 'evaluating' }, { chief: { role: 'chief:dialpad', address: 'not-me' } }).code, 'refused', 'the registration must match');
  for (const status of ['accepted', 'dropped', 'potential']) assert.equal(as(db, 'human', 'set_idea_status', { item: itemId, status }).ok, true);
  assert.equal(idea(db, itemId).status, 'potential');
  assert.equal(as(db, 'human', 'set_idea_status', { item: itemId, status: 'evaluated' }).code, 'invalid', 'evaluated needs the write-up');
});

test('evaluate_idea stores the text, sets evaluated, is recorded on the effort, and undoes', () => {
  const db = seed();
  const { itemId } = addIdea(db);
  assert.equal(as(db, 'agent', 'evaluate_idea', { item: itemId, evaluation: 'x' }).code, 'refused', 'an agent that is not a registered chief is refused');
  assert.equal(as(db, 'agent', 'evaluate_idea', { item: itemId, evaluation: '  ' }, { chief: CHIEF }).code, 'invalid');
  const r = as(db, 'agent', 'evaluate_idea', { item: itemId, evaluation: 'Add a stream filter to the Efforts view; about a day.' }, { chief: CHIEF });
  assert.equal(r.ok, true, r.error);
  const row = idea(db, itemId);
  assert.deepEqual([row.status, row.evaluation, row.evaluated_by], ['evaluated', 'Add a stream filter to the Efforts view; about a day.', 't1']);
  const ev = db.prepare("SELECT op, actor_kind, refs FROM events WHERE op = 'evaluate_idea'").get();
  assert.equal(JSON.parse(ev.refs).effort, 'board');
  as(db, 'human', 'set_idea_status', { item: itemId, status: 'dropped' });
  assert.equal(as(db, 'agent', 'evaluate_idea', { item: itemId, evaluation: 'again' }, { chief: CHIEF }).code, 'refused', 'the user already decided');
  const undo = as(db, 'human', 'undo', { seq: r.seq });
  assert.equal(undo.code, 'conflict', 'a later status change blocks the undo');
});

test('Send to chief: the idea and exactly one message for the right chief; the delivery shows once the chief reads it', () => {
  const db = seed();
  const dp = addIdeaAndAsk(db, { effort: 'board', title: 'Digest in the Now panel', note: 'what changed since I looked' });
  assert.equal(dp.ok, true, dp.error);
  const ada = addIdeaAndAsk(db, { effort: 'ada-config', title: 'Show the eval score' });
  assert.equal(ada.to, 'chief:ada');
  const msgs = db.prepare("SELECT role, data FROM inbox WHERE kind = 'message' ORDER BY at").all();
  assert.deepEqual(msgs.map(m => m.role), ['chief:dialpad', 'chief:ada']);
  assert.match(JSON.parse(msgs[0].data).text, /^Idea on The board: Digest in the Now panel\. Evaluate how it could be done and reply on the idea\./);
  assert.equal(ideasForEffort(db, 'board')[0].delivery, 'held');
  checkInbox(db, { role: 'chief:dialpad', address: 't1' });
  assert.equal(ideasForEffort(db, 'board')[0].delivery, 'sent');
  assert.equal(ideasForEffort(db, 'ada-config')[0].delivery, 'held');
});

test('Send to chief keeps nothing when the message cannot be stored', () => {
  const db = seed();
  const r = addIdeaAndAsk(db, { effort: 'board', title: 'Long note', note: 'x'.repeat(3900) });
  assert.equal(r.ok, false);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM ideas').get().n, 0);
  assert.equal(addIdeaAndAsk(db, { effort: 'nope', title: 'x' }).ok, false);
});
