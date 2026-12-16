import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { roundBase, supersededCards, supersededMap } from '../lib/supersede.mjs';
import { deriveItems, listItems } from '../lib/items.mjs';

test('roundBase strips an explicit round marker and nothing else', () => {
  assert.equal(roundBase('decision:2026-12-08/onboarding-rev1'), 'decision:2026-12-08/onboarding');
  assert.equal(roundBase('decision:2026-12-08/onboarding-rev4'), 'decision:2026-12-08/onboarding');
  assert.equal(roundBase('pr-15706-round2'), 'pr-15706');
  assert.equal(roundBase('pageshell-chat-r2'), 'pageshell-chat');
  assert.equal(roundBase('ask-ada-surface-proposal-3'), 'ask-ada-surface-proposal');
  assert.equal(roundBase('onboarding-spike'), 'onboarding-spike', 'a different word is different work');
  assert.equal(roundBase('onboarding-tickets'), 'onboarding-tickets');
});

test('the newest round of the same work supersedes the older open ones, in the same stream only', () => {
  const card = (id, stream, at, extra = {}) => ({ id, stream, title: id, at, ...extra });
  const list = [
    card('onboarding-rev1', 'ada', '2026-12-08T10:00:00Z'),
    card('onboarding-rev4', 'ada', '2026-12-08T14:00:00Z'),
    card('onboarding-rev2', 'ada', '2026-12-08T11:00:00Z'),
    card('onboarding-rev1', 'other', '2026-12-08T09:00:00Z'), // same id, another stream: its own group
    card('onboarding-spike', 'ada', '2026-12-08T08:00:00Z'),
    card('onboarding-rev0', 'ada', '2026-12-08T07:00:00Z', { archived: true }),
    card('onboarding-rev0b', 'ada', '2026-12-08T06:00:00Z', { done: true }),
  ];
  const out = supersededCards(list);
  // The other stream's rev1 is alone in its group, so only the ada rev1 is listed. rev0 is archived (ignored)
  // and rev0b is done (already out of the way).
  assert.deepEqual(out.map(s => [s.id, s.byId]).sort(), [
    ['onboarding-rev1', 'onboarding-rev4'],
    ['onboarding-rev2', 'onboarding-rev4'],
  ]);
  const m = supersededMap(list);
  assert.equal(m.get('onboarding-rev2'), 'onboarding-rev4');
  assert.equal(m.has('onboarding-spike'), false);
});

test('a superseded card never becomes an item', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO streams (id, name, status) VALUES ('ada', 'Ada', 'active')").run();
  const ins = db.prepare('INSERT INTO tasks (id, stream_id, stage_id, title, status, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const dec = (title, at) => JSON.stringify({ title, updatedAt: at, decision: { items: [{ id: 'q1', title: 'Which?' }], questionIds: ['q1'] } });
  ins.run('onboarding-rev1', 'ada', 'waiting', 'Onboarding', 'Awaiting you', '2026-12-08T10:00:00Z', dec('Onboarding', '2026-12-08T10:00:00Z'));
  ins.run('onboarding-rev4', 'ada', 'waiting', 'Onboarding', 'Awaiting you', '2026-12-08T14:00:00Z', dec('Onboarding', '2026-12-08T14:00:00Z'));
  deriveItems(db);
  const ids = listItems(db).map(i => i.taskId);
  assert.deepEqual(ids, ['onboarding-rev4'], 'only the newest round is on the panel');
  db.close();
});

test('cards for different PR numbers or ticket keys never supersede each other', () => {
  assert.equal(roundBase('pr-ada-17140'), 'pr-ada-17140');
  assert.equal(roundBase('pr-design-12'), 'pr-design-12');
  assert.equal(roundBase('ddt-1234'), 'ddt-1234');
  assert.equal(roundBase('decision:2026-12-08/dp-12'), 'decision:2026-12-08/dp-12');
  assert.equal(roundBase('onboarding-2'), 'onboarding', 'a trailing small number on a plain id is still a round');
  const card = (id, at) => ({ id, stream: 'ada', title: id, at });
  const out = supersededCards([card('pr-ada-17140', '2026-12-10T10:00:00Z'), card('pr-ada-17150', '2026-12-10T11:00:00Z'), card('pr-ada-17160', '2026-12-10T12:00:00Z'), card('pr-ada-17194', '2026-12-10T13:00:00Z'), card('pr-design-12', '2026-12-10T09:00:00Z'), card('pr-design-13', '2026-12-10T09:30:00Z')]);
  assert.deepEqual(out, []);
  const rounds = supersededCards([card('pr-ada-17140-r1', '2026-12-10T10:00:00Z'), card('pr-ada-17140-r2', '2026-12-10T11:00:00Z')]);
  assert.deepEqual(rounds.map(s => [s.id, s.byId]), [['pr-ada-17140-r1', 'pr-ada-17140-r2']], 'a named round marker still collapses');
});
