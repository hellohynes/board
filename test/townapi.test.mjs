import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';
import { townEffort, townEffortResponse } from '../lib/townapi.mjs';

process.env.HC_BIN = '/usr/bin/false';

// A trimmed copy of a real GET /api/state payload: one effort with four cards (one id that no longer exists), and an empty effort.
const state = JSON.parse(readFileSync(new URL('./fixtures/town-state.json', import.meta.url), 'utf8'));

test('an effort comes back with its facts and its tasks in column order, newest first inside a column', () => {
  const r = townEffort(state, 'board');
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.effort), ['id', 'title', 'area', 'state', 'code', 'since']);
  assert.equal(r.effort.id, 'board');
  assert.equal(r.tasks.length, 4, 'the card that no longer exists is skipped');
  assert.deepEqual(r.tasks.map(t => t.stage), ['Parked', 'Parked', 'Done', 'Done']);
  assert.ok(r.tasks[0].since > r.tasks[1].since && r.tasks[2].since > r.tasks[3].since);
  assert.deepEqual(Object.keys(r.tasks[0]), ['id', 'title', 'stage', 'label', 'since']);
});

test('label is the card status, or the stage name when the card has none', () => {
  const r = townEffort(state, 'board');
  const bare = r.tasks.find(t => t.id.startsWith('worker:'));
  assert.equal(bare.label, 'Parked');
  assert.equal(r.tasks.find(t => t.id === 'board-maintenance').label, 'Parked');
  assert.equal(r.tasks.find(t => t.id.startsWith('decision:')).label, 'Answered');
});

test('an effort with no cards has an empty task list; an unknown id is a 404; a bad escape is a 400', () => {
  const empty = state.effortCards.find(e => !e.itemIds.length);
  assert.deepEqual(townEffort(state, empty.id).tasks, []);
  assert.deepEqual(townEffortResponse(state, 'nope'), { code: 404, body: { ok: false, error: 'no such effort' } });
  assert.equal(townEffortResponse(state, '%E0%A4%A').code, 400);
  assert.equal(townEffortResponse(state, 'board').code, 200);
});

test('it reads the payload and changes nothing in it', () => {
  const before = JSON.stringify(state);
  townEffort(state, 'board');
  assert.equal(JSON.stringify(state), before);
});

test('the board server answers GET /api/town/effort/<id> from its own state, in a temp board', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-town-')), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T08:00:00.000Z', streams: [{ id: 'tooltip', slug: 'tooltip', group: 'Dialpad', name: 'Tooltip' }], cards: [{ id: 'tip-card', stream: 'tooltip', col: 'building', status: 'Working', title: 'Tip card', updatedAt: '2026-12-10T08:00:00.000Z', drawer: { summary: 'x' } }] }));
  writeFileSync(join(streams, 'tooltip.md'), '---\ntype: stream\nname: tooltip\nstatus: active\nnext: go\n---\n\n## Now\n');
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source) VALUES ('tooltip', 'tooltip', 'Tooltip', '2026-12-11', 'test')").run();
  db.close();
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: dbFile, chief: 't-test-chief', adaChief: 't-test-ada' });
  try {
    const base = `http://127.0.0.1:${board.port}`;
    const ok = await fetch(`${base}/api/town/effort/tooltip`), body = await ok.json();
    assert.equal(ok.status, 200);
    assert.equal(body.effort.id, 'tooltip');
    assert.deepEqual(body.tasks.map(t => t.id), ['tip-card']);
    assert.ok(body.tasks[0].stage && body.tasks[0].label, 'the board rules pick the column, so only that both are set is fixed');
    const missing = await fetch(`${base}/api/town/effort/nope`);
    assert.equal(missing.status, 404);
  } finally { await board.close(); }
});
