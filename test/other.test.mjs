import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { otherSuggestions, suggestEffort } from '../lib/other.mjs';

const streams = [{ id: 'dialtone', name: 'Dialtone' }, { id: 'dm', name: 'Data model' }];

test('suggestEffort prefers the stream of a PR, then a ticket, then the best topic match', () => {
  const prStreams = new Map([['o/r#1', 'dialtone']]);
  assert.deepEqual(suggestEffort({ id: 'c', prs: [{ repo: 'o/r', n: 1 }] }, { streams, prStreams }),
    { effortId: 'dialtone', name: 'Dialtone', reason: 'the stream of its PRs' });
  const ticketStreams = new Map([['DT-9', 'dm']]);
  assert.equal(suggestEffort({ id: 'c', ref: 'DT-9' }, { streams, ticketStreams }).effortId, 'dm');
  const topics = [{ id: 'stream:dialtone', name: 'Dialtone', kind: 'stream', weight: 1 }];
  assert.equal(suggestEffort({ id: 'c', title: 'Dialtone combobox fix' }, { streams, topics }).effortId, 'dialtone');
  assert.equal(suggestEffort({ id: 'c', title: 'nothing in common' }, { streams, topics }), null);
});

test('otherSuggestions lists each card filed under Other with where it may belong, and moves none', () => {
  const db = openDb(':memory:');
  const stream = db.prepare('INSERT INTO streams (id, name, status) VALUES (?, ?, ?)');
  stream.run('dialtone', 'Dialtone', 'active'); stream.run('dm', 'Data model', 'active'); stream.run('other', 'Other', 'active');
  const task = db.prepare('INSERT INTO tasks (id, stream_id, stage_id, title, ref, data) VALUES (?, ?, ?, ?, ?, ?)');
  task.run('owner-pr', 'dialtone', 'review', 'Owner PR', null, JSON.stringify({ id: 'owner-pr', stream: 'dialtone', title: 'Owner PR' }));
  db.prepare("INSERT INTO prs (task_id, repo, n, state) VALUES ('owner-pr', 'o/r', 1, 'open')").run();
  task.run('owner-ticket', 'dm', 'waiting', 'Owner ticket', 'DT-9', JSON.stringify({ id: 'owner-ticket', stream: 'dm', title: 'Owner ticket', ref: 'DT-9' }));
  task.run('other-pr', 'other', 'review', 'Other PR card', null, JSON.stringify({ id: 'other-pr', stream: 'other', title: 'Other PR card', prs: [{ repo: 'o/r', n: 1, state: 'open' }] }));
  task.run('other-ticket', 'other', 'idle', 'Other ticket card', null, JSON.stringify({ id: 'other-ticket', stream: 'other', title: 'Other ticket card', ref: 'DT-9' }));
  task.run('other-topic', 'other', 'idle', 'Dialtone combobox fix', null, JSON.stringify({ id: 'other-topic', stream: 'other', title: 'Dialtone combobox fix' }));
  task.run('other-none', 'other', 'idle', 'Untitled mystery', null, JSON.stringify({ id: 'other-none', stream: 'other', title: 'Untitled mystery' }));

  const list = otherSuggestions(db);
  const by = Object.fromEntries(list.map(s => [s.cardId, s]));
  assert.equal(by['other-pr'].suggestedEffort.id, 'dialtone');
  assert.equal(by['other-ticket'].suggestedEffort.id, 'dm');
  assert.equal(by['other-topic'].suggestedEffort.id, 'dialtone');
  assert.equal(by['other-none'].suggestedEffort, null, 'nothing to go on: say no match, do not guess');
  assert.equal(db.prepare("SELECT stream_id FROM tasks WHERE id = 'other-pr'").get().stream_id, 'other', 'a suggestion never moves the card');
  db.close();
});
