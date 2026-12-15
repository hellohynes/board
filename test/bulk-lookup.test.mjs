import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';

const N = 500;
async function boot() {
  const dir = mkdtempSync(join(tmpdir(), 'board-bulk-lookup-')), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  const cards = Array.from({ length: N }, (_, i) => ({ id: `c${i}`, col: 'building', status: 'Working', title: `Card ${i}`, updatedAt: '2026-12-10T08:00:00.000Z', drawer: { summary: 'x' } }));
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T08:00:00.000Z', streams: [{ id: 'e', slug: 'e', group: 'Dialpad', name: 'E' }], cards }));
  writeFileSync(join(streams, 'e.md'), '---\ntype: stream\nname: e\nstatus: active\nnext: go\n---\n\n## Now\n');
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source) VALUES ('e', 'e', 'E', '2026-12-11', 'test')").run();
  db.close();
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: dbFile });
  const base = `http://127.0.0.1:${board.port}`, ok = { origin: base, 'x-board-request': '1' };
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...ok }, body: JSON.stringify(body) });
  const state = async () => (await fetch(`${base}/api/state`)).json();
  const rows = () => { const d = openDb(dbFile); try { return { archived: d.prepare('SELECT task_id FROM archive ORDER BY task_id').all().map(r => r.task_id), efforts: d.prepare("SELECT id FROM tasks WHERE effort_id = 'e' ORDER BY id").all().map(r => r.id) }; } finally { d.close(); } };
  return { board, post, state, rows };
}

test('a 500-card bulk request builds the board once, resolves ids and codes together, and a bad id still writes nothing', async () => {
  const { board, post, state, rows } = await boot();
  try {
    const st = await state();
    const code = id => st.board.cards.find(c => c.id === id).code;
    assert.match(code('c1'), /^C-[0-9A-Z]{4}$/);

    // 500 entries naming 499 distinct cards: c0 appears by id and by code, c498 once, c499 not at all, and one entry is an unknown id.
    const items = Array.from({ length: N }, (_, i) => ({ cardId: `c${i}`, effortId: 'e' }));
    items[N - 1] = { cardId: code('c0').toLowerCase(), effortId: 'e' };
    items[N - 2] = { cardId: 'nope', effortId: 'e' };
    const before = board.boardBuilds();
    const bad = await post('/api/effort-assign-bulk', { items });
    const builds = board.boardBuilds() - before;
    console.log(`board builds for a ${N}-item bulk request: ${builds}`);
    assert.equal(bad.status, 400);
    assert.deepEqual(rows().efforts, [], 'an unknown id writes nothing');
    assert.ok(builds <= 1, `one build for the whole request, saw ${builds}`);

    // The same batch with the bad id fixed: the id and the code of c0 are one placement.
    items[N - 2] = { cardId: `c${N - 2}`, effortId: 'e' };
    const good = await post('/api/effort-assign-bulk', { items });
    assert.equal(good.status, 200);
    const placed = (await good.json()).assigned.map(a => a.cardId);
    assert.equal(placed.length, N - 1);
    assert.equal(new Set(placed).size, N - 1);
    assert.equal(rows().efforts.length, N - 1);

    // Archive in bulk: id, code of the same card, another card.
    const arch = await post('/api/archive-bulk', { cardIds: ['c1', code('c1'), code('c2').toLowerCase()] });
    assert.equal(arch.status, 200);
    assert.deepEqual((await arch.json()).archived, ['c1', 'c2']);
    assert.deepEqual(rows().archived, ['c1', 'c2']);
  } finally { await board.close(); }
});
