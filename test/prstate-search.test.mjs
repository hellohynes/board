import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, searchEvents, searchTasks, searchMemory, addEvent, addMemory } from '../lib/db.mjs';
import { searchReports } from '../lib/reports.mjs';
import { putDocument, searchDocuments } from '../lib/documents.mjs';
import { ftsQuery } from '../lib/fts.mjs';
import { callTool } from '../lib/mcp.mjs';
import { migratePrState } from '../lib/prstate.mjs';

const memDb = () => openDb(':memory:');

test('ftsQuery: a ticket key, a PR written three ways, a branch and a phrase become safe text; nothing searchable gives an empty query', () => {
  assert.equal(ftsQuery('DLT-4053'), '"DLT"* "4053"*');
  assert.equal(ftsQuery('#1918'), '"1918"*');
  assert.equal(ftsQuery('pr-1918 PR1918'), '"1918"* "1918"*');
  assert.equal(ftsQuery('feature/foo'), '"feature"* "foo"*');
  assert.equal(ftsQuery('"exact phrase" x'), '"exact phrase" "x"*');
  assert.equal(ftsQuery('*** "" ()'), '');
});

test('search_history, memory_search and the other searches return hits for DLT-4053, #1918, pr-1918 and feature/foo instead of throwing', () => {
  const db = memDb();
  db.prepare("INSERT INTO tasks (id, stage_id, title) VALUES ('c1', 'waiting', 'Tooltip review DLT-4053')").run();
  addEvent(db, { at: '2026-12-01T10:00:00.000Z', kind: 'pr', card: 'c1', facts: 'PR #1918 opened for DLT-4053 on branch feature/foo' });
  addMemory(db, { kind: 'learning', scope: 'x', text: 'Branch feature/foo carried DLT-4053 and pr 1918' });
  for (const q of ['DLT-4053', '#1918', 'pr-1918', 'feature/foo']) {
    assert.equal(searchEvents(db, q).length, 1, q);
    assert.doesNotThrow(() => { searchTasks(db, q); searchReports(db, q); searchDocuments(db, q); searchMemory(db, q); }, q);
  }
  assert.equal(searchTasks(db, 'DLT-4053')[0].id, 'c1');
  assert.equal(searchMemory(db, 'feature/foo').length, 1);
  for (const q of ['DLT-4053', '#1918', 'pr-1918', 'feature/foo', '"quoted text', 'a:b ( )']) {
    for (const tool of ['search_history', 'board_search', 'memory_search']) {
      const r = callTool({ db, store: true }, tool, { query: q });
      assert.equal(!!r.isError, false, `${tool} ${q}: ${r.content[0].text}`);
    }
  }
  assert.match(callTool({ db, store: true }, 'search_history', { query: 'DLT-4053' }).content[0].text, /Tooltip review DLT-4053/);
});

test('documents: a ticket key and a branch find the document that names them', () => {
  const db = memDb();
  putDocument(db, { kind: 'note', title: 'Tooltip plan', body: 'Work on DLT-4053 lives on feature/foo.', day: '2026-12-01' });
  assert.equal(searchDocuments(db, 'DLT-4053').length, 1);
  assert.equal(searchDocuments(db, 'feature/foo').length, 1);
});

const addPr = (db, task, repo, n, state = 'open') => db.prepare('INSERT INTO prs (task_id, repo, n, state) VALUES (?, ?, ?, ?)').run(task, repo, n, state);
const states = db => db.prepare('SELECT n, state FROM prs ORDER BY n').all().map(r => [r.n, r.state]);

test('prs.state follows pr_final: a PR that finishes later, one linked after it finished, and rows already wrong when the store opens', () => {
  const db = memDb();
  db.prepare("INSERT INTO tasks (id, stage_id, title) VALUES ('c1', 'review', 'A card')").run();
  addPr(db, 'c1', 'o/r', 1); addPr(db, 'c1', 'o/r', 2); addPr(db, 'c1', 'o/r', 3);
  db.prepare("INSERT INTO pr_final (key, state, value, at) VALUES ('o/r#1', 'merged', '{}', 'now')").run(); // finishes after it was linked
  assert.deepEqual(states(db), [[1, 'merged'], [2, 'open'], [3, 'open']]);
  db.prepare("INSERT INTO pr_final (key, state, value, at) VALUES ('o/r#4', 'closed', '{}', 'now')").run(); // finished before it was linked
  addPr(db, 'c1', 'o/r', 4);
  assert.equal(states(db)[3][1], 'closed');
  db.prepare("UPDATE pr_final SET state = 'closed' WHERE key = 'o/r#1'").run();
  assert.equal(states(db)[0][1], 'closed', 'a changed final state follows');
  // the stale rows the live store has: written open, finished long ago
  db.exec('DROP TRIGGER pr_final_state_insert; DROP TRIGGER pr_final_state_update; DROP TRIGGER prs_state_from_final');
  db.prepare("INSERT INTO pr_final (key, state, value, at) VALUES ('o/r#2', 'merged', '{}', 'now')").run();
  assert.equal(states(db)[1][1], 'open');
  // opening the store again (migrate) puts the truth back and the triggers return
  migratePrState(db);
  assert.deepEqual(states(db), [[1, 'closed'], [2, 'merged'], [3, 'open'], [4, 'closed']]);
});

test('board_task lists a PR with its final state', () => {
  const db = memDb();
  db.prepare("INSERT INTO tasks (id, stage_id, title) VALUES ('c1', 'review', 'A card')").run();
  addPr(db, 'c1', 'o/r', 1);
  db.prepare("INSERT INTO pr_final (key, state, value, at) VALUES ('o/r#1', 'merged', '{}', 'now')").run();
  const task = JSON.parse(callTool({ db, rw: db, store: true }, 'board_task', { id: 'c1' }).content[0].text);
  assert.deepEqual(task.prs.map(p => [p.n, p.state]), [[1, 'merged']]);
});
