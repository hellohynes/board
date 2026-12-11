import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { creatingPath, upsertTask } from '../lib/storewrites.mjs';

const card = (id, o = {}) => ({ id, col: 'building', title: id, ...o });
const notes = (db, id) => db.prepare("SELECT actor, refs, facts FROM events WHERE task_id = ? AND kind = 'note'").all(id).map(e => ({ ...e, refs: JSON.parse(e.refs) }));
function store() {
  const db = openDb();
  db.prepare("INSERT INTO streams (id, name) VALUES ('tooltip', 'Tooltip')").run();
  db.prepare("INSERT INTO efforts (id, stream_id, title) VALUES ('tooltip', 'tooltip', 'Tooltip')").run();
  return db;
}

test('a card created on no effort writes one note naming the path that made it; one that names an effort writes none', () => {
  const db = store();
  upsertTask(db, card('s1'), { source: 'scribe' });
  upsertTask(db, card('d1'), { source: 'decision' });
  upsertTask(db, card('pr-x-1'), { source: 'card-file' });
  upsertTask(db, card('h1'), { source: 'card-file' });
  upsertTask(db, card('m1', { stream: 'other' }), { source: 'mcp' });
  upsertTask(db, card('onEffort', { stream: 'tooltip' }), { source: 'scribe', streamId: null });
  upsertTask(db, card('byColumn'), { source: 'scribe', streamId: 'tooltip' });
  assert.deepEqual(['s1', 'd1', 'pr-x-1', 'h1', 'm1'].map(id => notes(db, id)[0].refs.path), ['scribe', 'ask', 'sweep', 'hand', 'agent']);
  assert.match(notes(db, 's1')[0].facts, /no effort \(path: scribe\)/);
  assert.deepEqual(notes(db, 'onEffort').concat(notes(db, 'byColumn')), []);
  db.close();
});

test('a card is noted once, when it is created: a later write of the same card adds nothing, and nothing is noted before efforts exist', () => {
  const db = store();
  upsertTask(db, card('s1'), { source: 'scribe' });
  upsertTask(db, card('s1', { title: 'renamed' }), { source: 'scribe' });
  assert.equal(notes(db, 's1').length, 1);
  const bare = openDb();
  upsertTask(bare, card('s1'), { source: 'scribe' });
  assert.equal(notes(bare, 's1').length, 0);
  db.close(); bare.close();
});

test('the paths are sweep, scribe, ask, hand and agent', () => {
  assert.deepEqual([['scribe', 'x'], ['decision', 'x'], ['card-file', 'pr-a-1'], ['card-file', 'x'], ['board.json', 'x'], ['effort', 'x'], ['mcp', 'x'], ['store', 'x']].map(a => creatingPath(...a)),
    ['scribe', 'ask', 'sweep', 'hand', 'hand', 'hand', 'agent', 'agent']);
});

test('a placed card keeps its stream column when a file import names another, and a write never empties a stream a card has', () => {
  const db = store();
  db.prepare("INSERT INTO streams (id, name) VALUES ('lint', 'Lint')").run();
  upsertTask(db, card('c', { stream: 'tooltip' }), { source: 'decision', streamId: 'tooltip' });
  db.prepare("UPDATE tasks SET effort_id = 'tooltip' WHERE id = 'c'").run();
  upsertTask(db, card('c', { stream: 'lint' }), { source: 'decision', streamId: 'lint' });
  assert.equal(db.prepare("SELECT stream_id FROM tasks WHERE id = 'c'").get().stream_id, 'tooltip', 'placed: the column is the source');
  upsertTask(db, card('free', { stream: 'tooltip' }), { source: 'decision', streamId: 'tooltip' });
  upsertTask(db, card('free', { stream: 'lint' }), { source: 'decision', streamId: 'lint' });
  assert.equal(db.prepare("SELECT stream_id FROM tasks WHERE id = 'free'").get().stream_id, 'lint', 'not placed: the file still moves it');
  upsertTask(db, card('free'), { source: 'scribe' });
  assert.equal(db.prepare("SELECT stream_id FROM tasks WHERE id = 'free'").get().stream_id, 'lint', 'a write with no stream does not clear it');
  db.close();
});
