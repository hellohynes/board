import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';
import { DatabaseSync } from 'node:sqlite';
import { townEffort, townEffortResponse, townEffortsFromDb } from '../lib/townapi.mjs';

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

// A temp board with efforts, cards and PRs, and a small draft-areas file, for the efforts list.
function effortsBoard() {
  const dir = mkdtempSync(join(tmpdir(), 'board-town-efforts-')), file = join(dir, 'board.db'), areas = join(dir, 'areas.json');
  writeFileSync(areas, JSON.stringify({ unsortedArea: 'misc', areas: [{ id: 'a1', name: 'Area One', efforts: [{ id: 'e-one' }, { id: 'e-closed' }] }, { id: 'misc', name: 'Misc', efforts: [] }] }));
  const db = openDb(file);
  const eff = db.prepare('INSERT INTO efforts (id, title, state, parent_id, created_at, merged_into) VALUES (?, ?, ?, ?, ?, ?)');
  eff.run('e-one', 'Effort one', 'open', null, '2026-12-01', null);
  eff.run('e-sub', 'Sub effort', 'parked', 'e-one', '2026-12-02', null);
  eff.run('e-closed', 'Closed and shipped', 'archived', null, '2026-11-01', null);
  eff.run('e-empty', 'Closed, nothing shipped', 'done', null, '2026-11-02', null);
  eff.run('e-gone', 'Merged away', 'merged', null, '2026-11-03', 'e-one');
  const task = db.prepare('INSERT INTO tasks (id, title, effort_id, archived_at) VALUES (?, ?, ?, ?)');
  task.run('t1', 'one', 'e-one', null); task.run('t2', 'two', 'e-one', null); task.run('t3', 'old', 'e-one', '2026-12-05'); task.run('t4', 'sub task', 'e-sub', null); task.run('t5', 'shipped', 'e-closed', '2026-12-05');
  const pr = db.prepare('INSERT INTO prs (task_id, repo, n, state) VALUES (?, ?, ?, ?)');
  pr.run('t1', 'o/r', 1, 'merged'); pr.run('t2', 'o/r', 1, 'merged'); pr.run('t2', 'o/r', 2, 'merged'); pr.run('t3', 'o/r', 3, 'merged'); pr.run('t2', 'o/r', 4, 'open'); pr.run('t2', 'o/r', 5, 'closed');
  pr.run('t4', 'o/r', 6, 'merged'); pr.run('t5', 'o/r', 7, 'merged'); pr.run('t5', 'o/r', 8, 'merged');
  db.close();
  return { dir, file, areas };
}

test('the efforts list carries each effort with its area, state, distinct merged PRs and live task count', () => {
  const { file, areas } = effortsBoard(), db = new DatabaseSync(file, { readOnly: true });
  const r = townEffortsFromDb(db, areas), by = Object.fromEntries(r.efforts.map(e => [e.id, e]));
  db.close();
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r.efforts[0]), ['id', 'title', 'code', 'area', 'areaName', 'state', 'mergedPrs', 'tasks', 'parentId', 'createdAt']);
  assert.deepEqual(r.efforts.map(e => e.id), ['e-closed', 'e-empty', 'e-one', 'e-sub'], 'the effort merged into another is not listed');
  assert.equal(by['e-one'].mergedPrs, 3, 'one PR linked from two cards counts once; open and closed PRs do not count; an archived card keeps its merged PR');
  assert.equal(by['e-one'].tasks, 2, 'the archived card is not a live task');
  assert.deepEqual([by['e-one'].state, by['e-sub'].state, by['e-closed'].state, by['e-empty'].state], ['active', 'paused', 'closed', 'closed']);
  assert.equal(by['e-closed'].mergedPrs, 2); assert.equal(by['e-closed'].tasks, 0); assert.equal(by['e-empty'].mergedPrs, 0);
  assert.equal(by['e-sub'].parentId, 'e-one'); assert.equal(by['e-one'].parentId, null);
  assert.deepEqual([by['e-one'].area, by['e-one'].areaName, by['e-sub'].area, by['e-empty'].area], ['a1', 'Area One', 'a1', 'misc'], 'a sub-effort takes its parent area; an unlisted effort is unsorted');
});

test('reading the efforts list writes nothing', () => {
  const { file, areas } = effortsBoard(), db = new DatabaseSync(file, { readOnly: true });
  assert.doesNotThrow(() => townEffortsFromDb(db, areas));
  db.close();
});

test('the board server answers GET /api/town/efforts from its database', async () => {
  const { dir, file } = effortsBoard(), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T08:00:00.000Z', streams: [], cards: [] }));
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: file, chief: 't-test-chief', adaChief: 't-test-ada' });
  try {
    const res = await fetch(`http://127.0.0.1:${board.port}/api/town/efforts`), body = await res.json();
    assert.equal(res.status, 200); assert.equal(body.ok, true);
    const one = body.efforts.find(e => e.id === 'e-one');
    assert.equal(one.mergedPrs, 3); assert.equal(one.tasks, 2);
    assert.equal(body.efforts.some(e => e.id === 'e-gone'), false);
  } finally { await board.close(); }
});

test('/town/ is the Denver page, the region map is /town/region.html, and every link and script on both pages resolves', async () => {
  const { dir, file } = effortsBoard(), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T08:00:00.000Z', streams: [], cards: [] }));
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: file, chief: 't-test-chief', adaChief: 't-test-ada' });
  try {
    const base = `http://127.0.0.1:${board.port}`;
    const redirect = await fetch(`${base}/town`, { redirect: 'manual' });
    assert.equal(redirect.status, 302); assert.equal(redirect.headers.get('location'), '/town/');
    const pages = {};
    for (const [path, mark] of [['/town/', 'data-layout="denver"'], ['/town/region.html', 'id="regions"']]) {
      const res = await fetch(base + path), html = await res.text();
      assert.equal(res.status, 200, path); assert.ok(html.includes(mark), `${path} should hold ${mark}`);
      assert.match(res.headers.get('content-security-policy') || '', /default-src 'self'/, `${path} carries the page policy`);
      pages[path] = html;
    }
    // every relative href and src, resolved the way the browser does (the page is under /town/)
    for (const [path, html] of Object.entries(pages)) for (const m of html.matchAll(/(?:href|src)="(\.\/[^"#]*)(?:#[^"]*)?"/g)) {
      const res = await fetch(new URL(m[1], base + path)); assert.equal(res.status, 200, `${path} links to ${m[1]}`);
    }
    // the Denver page and the region map point at each other
    assert.ok(pages['/town/'].includes('href="./region.html"')); assert.ok(pages['/town/region.html'].includes('href="./"'));
    assert.equal((await fetch(`${base}/town/frontier.html`)).status, 200);
  } finally { await board.close(); }
});

// The review proxy (tools/town-serve.mjs) answers the efforts list in the board's own shape, from a database copy or from nothing (502, which the page turns into its sample-data note).
async function serveTown(...args) {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../tools/town-serve.mjs', import.meta.url)), ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
  const port = await new Promise((ok, no) => { let buf = ''; child.stdout.on('data', d => { buf += d; const m = /127\.0\.0\.1:(\d+)\/town/.exec(buf); if (m) ok(Number(m[1])); }); child.on('exit', () => no(new Error('town-serve exited'))); });
  return { port, stop: () => child.kill('SIGKILL') };
}
test('tools/town-serve.mjs serves /api/town/efforts in the board route\'s shape from a database, and a 502 with no source', async () => {
  const { file, areas } = effortsBoard(), db = new DatabaseSync(file, { readOnly: true }), want = townEffortsFromDb(db, areas); db.close();
  const withDb = await serveTown('0', 'http://127.0.0.1:1', file);
  try {
    const res = await fetch(`http://127.0.0.1:${withDb.port}/api/town/efforts`), body = await res.json();
    assert.equal(res.status, 200); assert.equal(body.ok, true);
    assert.deepEqual(body.efforts.map(e => Object.keys(e)), want.efforts.map(e => Object.keys(e)), 'the same keys, in the same order, as the board route');
    assert.ok(body.efforts.some(e => e.id === 'e-one' && e.mergedPrs === 3));
    assert.equal((await fetch(`http://127.0.0.1:${withDb.port}/town/`)).status, 200);
  } finally { withDb.stop(); }
  const none = await serveTown('0', 'http://127.0.0.1:1');
  try {
    const res = await fetch(`http://127.0.0.1:${none.port}/api/town/efforts`), body = await res.json();
    assert.equal(res.status, 502); assert.equal(body.ok, false); assert.match(body.error, /not reachable/);
  } finally { none.stop(); }
});
