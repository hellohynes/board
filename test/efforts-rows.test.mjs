import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { buildEfforts, cardQueue, effortOptions, unassignedCards } from '../lib/efforts.mjs';
import { effortLinks } from '../lib/effortlink.mjs';

const now = new Date('2026-12-11T12:00:00.000Z');
function store() {
  const db = openDb(':memory:');
  for (const [id, name] of [['board', 'Board'], ['tooltip', 'Tooltip']]) db.prepare("INSERT INTO streams (id, name, status) VALUES (?, ?, 'active')").run(id, name);
  const t = db.prepare('INSERT INTO tasks (id, stream_id, effort_id, stage_id, title, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)');
  t.run('a', 'tooltip', null, 'building', 'Tooltip card', '2026-12-10T10:00:00.000Z', '{}');
  t.run('b', null, null, 'building', 'A card with only a stream field', '2026-12-10T10:00:00.000Z', JSON.stringify({ stream: 'tooltip' }));
  t.run('c', null, null, 'waiting', 'Nobody holds me', '2026-12-10T10:00:00.000Z', JSON.stringify({ stream: 'other' }));
  return db;
}
const addEfforts = db => {
  const e = db.prepare('INSERT INTO efforts (id, stream_id, title, status, created_at, source, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
  e.run('board', 'board', 'Board', null, '2026-12-11', 'test', null);
  e.run('tooltip', 'tooltip', 'Tooltip', null, '2026-12-11', 'test', null);
  e.run('board-rebuild', 'board', 'Board rebuild', null, '2026-12-11', 'test', null);
  e.run('board-rebuild-2', 'board', 'Make efforts real', 'active', '2026-12-11', 'test', 'board-rebuild');
  e.run('board-rebuild-1', 'board', 'Run the PR sweep', 'done', '2026-12-11', 'test', 'board-rebuild');
};

test('with no efforts rows the list is the streams, as before, and carries no sub-efforts', () => {
  const db = store();
  const list = buildEfforts(db, { now });
  assert.deepEqual(list.map(e => e.id).sort(), ['board', 'tooltip']);
  assert.deepEqual(list.find(e => e.id === 'tooltip').tasks.map(t => t.id).sort(), ['a', 'b'], 'a card joins the stream its field names');
  assert.equal('subEfforts' in list[0], false);
  assert.deepEqual(unassignedCards(db), [], 'nothing is unassigned before efforts exist');
  db.close();
});

test('with efforts rows the list is the efforts; a stored link wins and a later card joins the effort its stream names', () => {
  const db = store(); addEfforts(db);
  db.prepare("UPDATE tasks SET effort_id = 'board' WHERE id = 'a'").run();
  const by = Object.fromEntries(buildEfforts(db, { now }).map(e => [e.id, e]));
  assert.deepEqual(by.board.tasks.map(t => t.id), ['a'], 'the stored link moved it off its stream');
  assert.deepEqual(by.tooltip.tasks.map(t => t.id), ['b']);
  db.close();
});

test('a sub-effort nests one level under its parent, in step order, and its cards queue under the parent', () => {
  const db = store(); addEfforts(db);
  db.prepare("UPDATE tasks SET effort_id = 'board-rebuild-2', stage_id = 'waiting', owner = 'you' WHERE id = 'a'").run();
  const list = buildEfforts(db, { now });
  assert.ok(!list.some(e => e.id.startsWith('board-rebuild-')), 'sub-efforts are not top-level rows');
  const parent = list.find(e => e.id === 'board-rebuild');
  assert.deepEqual(parent.subEfforts.map(s => [s.id, s.status]), [['board-rebuild-1', 'done'], ['board-rebuild-2', 'active']]);
  assert.deepEqual(parent.subEfforts[1].tasks.map(t => t.id), ['a']);
  assert.ok(!parent.tasks.some(t => t.id === 'a'));
  assert.equal('parentId' in parent, false);
  db.prepare("UPDATE tasks SET data = '{\"review\":true}' WHERE id = 'a'").run();
  assert.ok(cardQueue(buildEfforts(db, { now }), { now }).some(r => r.cardId === 'a' && r.effortId === 'board-rebuild-2'));
  db.close();
});

test('the unassigned list holds live cards no effort holds, and Assign and Archive take them off it', () => {
  const db = store(); addEfforts(db);
  assert.deepEqual(unassignedCards(db).map(u => u.cardId), ['c']);
  db.prepare("UPDATE tasks SET effort_id = 'tooltip' WHERE id = 'c'").run();
  assert.deepEqual(unassignedCards(db), []);
  db.prepare("UPDATE tasks SET effort_id = NULL WHERE id = 'c'").run();
  db.prepare("UPDATE tasks SET archived_at = '2026-12-11' WHERE id = 'c'").run();
  assert.deepEqual(unassignedCards(db), []);
  db.close();
});

test('card links for the payload follow the same rule, and sub-efforts show as options under their parent', () => {
  const db = store(); addEfforts(db);
  const links = effortLinks(db);
  assert.equal(links.get('a'), 'tooltip'); assert.equal(links.get('b'), 'tooltip'); assert.equal(links.has('c'), false);
  assert.equal(effortOptions(db).find(o => o.id === 'board-rebuild-2').parentId, 'board-rebuild');
  db.close();
});

test('a conflict card is held by no effort: it is in Unassigned with both candidates, and an alias card counts for its canonical effort', () => {
  const db = store(); addEfforts(db);
  db.prepare("INSERT INTO streams (id, name, status) VALUES ('lint', 'Lint', 'active')").run();
  db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source) VALUES ('lint', 'lint', 'Lint', '2026-12-11', 'test')").run();
  db.prepare("INSERT INTO effort_aliases (alias, effort_id) VALUES ('dialtone-lint-burndown', 'lint')").run();
  const t = db.prepare('INSERT INTO tasks (id, stream_id, effort_id, stage_id, title, updated_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)');
  t.run('x', 'lint', null, 'building', 'Lint card sharing a tooltip PR', '2026-12-10T10:00:00.000Z', '{}');
  t.run('y', null, null, 'building', 'Card of the old lint id', '2026-12-10T10:00:00.000Z', JSON.stringify({ stream: 'dialtone-lint-burndown' }));
  db.prepare("INSERT INTO prs (task_id, repo, n, state) VALUES ('a', 'o/r', 5, 'open'), ('x', 'o/r', 5, 'open'), ('y', 'o/r', 6, 'open')").run();
  const by = Object.fromEntries(buildEfforts(db, { now }).map(e => [e.id, e]));
  assert.deepEqual(by.lint.tasks.map(u => u.id), ['y'], 'x is not on lint; y names the alias');
  assert.equal(by.tooltip.tasks.some(u => u.id === 'x'), false, 'and not on tooltip either');
  const row = unassignedCards(db).find(u => u.cardId === 'x');
  assert.deepEqual([row.group, row.conflict.stream.effortId, row.conflict.fact.effortId], ['other', 'lint', 'tooltip']);
  assert.equal(effortLinks(db).has('x'), false);
  db.close();
});
