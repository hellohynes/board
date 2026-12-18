import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { buildEfforts, cardQueue, reviewSession } from '../lib/efforts.mjs';
import { isUmbrellaCard, UMBRELLA_MIN_PRS } from '../lib/umbrella.mjs';

test('an umbrella is an explicit flag, or a high PR count on the effort id card', () => {
  assert.equal(UMBRELLA_MIN_PRS, 5);
  assert.equal(isUmbrellaCard({ id: 'x', umbrella: true }, 0, 's'), true, 'the explicit flag needs no PRs');
  assert.equal(isUmbrellaCard({ id: 's' }, 5, 's'), true);
  assert.equal(isUmbrellaCard({ id: 'dialtone-lint-burndown' }, 7, 'lint', 'Dialtone lint burndown'), true, 'the id may be the slug of the effort name');
  assert.equal(isUmbrellaCard({ id: 's' }, 4, 's'), false, 'below the count it is a normal card');
  assert.equal(isUmbrellaCard({ id: 'pr-1' }, 9, 's'), false, 'a high count on another id is not the effort card');
  assert.equal(isUmbrellaCard({ id: 's' }, 9, null), false, 'no effort to be the umbrella of');
});

test('an umbrella never enters the queue or the review session; a review card finished by its stored PRs leaves both', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO streams (id, name, status, window) VALUES ('s1', 'One', 'active', 'today')").run();
  const task = db.prepare('INSERT INTO tasks (id, stream_id, stage_id, title, updated_at, data) VALUES (?, ?, ?, ?, ?, ?)');
  const pr = db.prepare('INSERT INTO prs (task_id, repo, n, state) VALUES (?, ?, ?, ?)');
  task.run('s1', 's1', 'review', 'Effort index', '2026-12-08T10:00:00Z', JSON.stringify({ id: 's1', stream: 's1', title: 'Effort index', review: true }));
  for (let n = 1; n <= 5; n++) pr.run('s1', 'o/r', n, 'open');
  task.run('r-finish', 's1', 'review', 'Finished review', '2026-12-08T11:00:00Z', JSON.stringify({ id: 'r-finish', stream: 's1', title: 'Try the page', review: true }));
  pr.run('r-finish', 'o/r', 11, 'merged'); pr.run('r-finish', 'o/r', 12, 'closed');
  task.run('r-open', 's1', 'review', 'Open review', '2026-12-08T12:00:00Z', JSON.stringify({ id: 'r-open', stream: 's1', title: 'Visual review', review: true }));
  pr.run('r-open', 'o/r', 13, 'open');

  const efforts = buildEfforts(db, { now: new Date('2026-12-08T13:00:00Z') });
  const by = Object.fromEntries(efforts[0].tasks.map(t => [t.id, t]));
  assert.equal(by['s1'].umbrella, true);
  assert.equal(by['s1'].review, false, 'an umbrella is never a review card');
  assert.equal(by['r-finish'].review, false, 'every stored PR merged or closed: the review is finished without a live read');
  assert.equal(by['r-open'].review, true);
  assert.deepEqual(reviewSession(efforts).map(r => r.cardId), ['r-open']);
  assert.deepEqual(cardQueue(efforts).map(r => r.cardId), ['r-open']);
  db.close();
});

test('an umbrella in In review is moved to Parked; a normal card and an umbrella in another column are left alone', async () => {
  const { umbrellaOutOfReview } = await import('../lib/umbrella.mjs');
  const moved = umbrellaOutOfReview({ id: 'e', col: 'review', status: 'Awaiting review' }, true);
  assert.equal(moved.col, 'todo'); assert.equal(moved.status, 'Parked'); assert.equal(moved.colHand, 'review');
  const normal = { id: 'c', col: 'review', status: 'Awaiting review' };
  assert.equal(umbrellaOutOfReview(normal, false), normal);
  const waiting = { id: 'e', col: 'waiting' };
  assert.equal(umbrellaOutOfReview(waiting, true), waiting);
});
