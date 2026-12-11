import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';

// Two efforts (tooltip, and skills with the alias skills-and-plugins). Cards: placed (tooltip, PR 5), sug (no stream, shares PR 5), fin (no stream, its only PR merged),
// loose (nothing), skillsCard (names the alias in its card file).
async function boot() {
  const dir = mkdtempSync(join(tmpdir(), 'board-bulk-')), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  const card = (id, o = {}) => ({ id, col: 'building', status: 'Working', title: `Card ${id}`, updatedAt: '2026-12-10T08:00:00.000Z', drawer: { summary: 'x' }, ...o });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({
    version: 1, asOf: '2026-12-10T08:00:00.000Z',
    streams: [{ id: 'tooltip', slug: 'tooltip', group: 'Dialpad', name: 'Tooltip' }, { id: 'skills', slug: 'skills', group: 'Dialpad', name: 'Skills' }],
    cards: [card('placed', { stream: 'tooltip', prs: [{ repo: 'o/r', n: 5, state: 'open' }] }), card('sug', { prs: [{ repo: 'o/r', n: 5, state: 'open' }] }),
      card('fin', { col: 'review', prs: [{ repo: 'o/r', n: 9, state: 'merged' }] }), card('loose'), card('skillsCard', { stream: 'skills-and-plugins' })],
  }));
  for (const s of ['tooltip', 'skills']) writeFileSync(join(streams, `${s}.md`), `---\ntype: stream\nname: ${s}\nstatus: active\nnext: go\n---\n\n## Now\n`);
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  for (const id of ['tooltip', 'skills']) db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source) VALUES (?, ?, ?, '2026-12-11', 'test')").run(id, id, id);
  db.prepare("INSERT INTO effort_aliases (alias, effort_id) VALUES ('skills-and-plugins', 'skills')").run();
  db.close();
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: dbFile });
  const base = `http://127.0.0.1:${board.port}`;
  const ok = { origin: base, 'x-board-request': '1' };
  const post = (path, body, headers = ok) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const state = async () => (await fetch(`${base}/api/state`)).json();
  const rows = () => { const d = openDb(dbFile); try { return { tasks: d.prepare('SELECT id, effort_id, stream_id, archived_at FROM tasks ORDER BY id').all(), archive: d.prepare('SELECT task_id, reason, by FROM archive ORDER BY task_id').all(), events: d.prepare("SELECT task_id, actor, kind, facts FROM events WHERE actor = 'user' OR kind = 'card_resolved' ORDER BY seq").all() }; } finally { d.close(); } };
  return { board, post, state, rows };
}
const group = (st, g) => st.unassigned.filter(u => u.group === g).map(u => u.cardId).sort();

test('the state groups Unassigned into suggested, likely done and everything else, with the path that made each card', async () => {
  const { board, state } = await boot();
  try {
    const st = await state();
    assert.deepEqual(group(st, 'suggested'), ['sug']);
    assert.deepEqual(group(st, 'done'), ['fin']);
    assert.deepEqual(group(st, 'other'), ['loose']);
    const sug = st.unassigned.find(u => u.cardId === 'sug');
    assert.equal(sug.suggestion.effortId, 'tooltip');
    assert.match(sug.suggestion.reason, /PR o\/r#5/);
    assert.equal(sug.source, 'board.json');
    assert.equal(st.unassigned.find(u => u.cardId === 'fin').finished, 'finished: every linked PR is merged');
    assert.equal(st.board.cards.find(c => c.id === 'sug').effortId, null, 'a suggestion is not a link');
    assert.equal(st.board.cards.find(c => c.id === 'skillsCard').effortId, 'skills', 'a card that names the alias is on the canonical effort');
    assert.deepEqual(st.effortAliases, { 'skills-and-plugins': 'skills' });
  } finally { await board.close(); }
});

test('assign-bulk places every item, stores the canonical id for an alias, and writes one user event per card', async () => {
  const { board, post, state, rows } = await boot();
  try {
    const r = await post('/api/effort-assign-bulk', { items: [{ cardId: 'sug', effortId: 'tooltip' }, { cardId: 'loose', effortId: 'skills-and-plugins' }] });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, assigned: [{ cardId: 'sug', effortId: 'tooltip' }, { cardId: 'loose', effortId: 'skills' }] });
    const got = rows();
    assert.deepEqual(got.tasks.filter(t => ['sug', 'loose'].includes(t.id)).map(t => [t.id, t.effort_id, t.stream_id]), [['loose', 'skills', 'skills'], ['sug', 'tooltip', 'tooltip']], 'the empty stream column is filled');
    assert.deepEqual(got.events.filter(e => e.actor === 'user').map(e => e.task_id).sort(), ['loose', 'sug']);
    assert.deepEqual(group(await state(), 'suggested'), []);
  } finally { await board.close(); }
});

test('assign-bulk with one bad item writes nothing: an unknown card, an unknown effort, an empty list', async () => {
  const { board, post, rows } = await boot();
  try {
    const before = JSON.stringify(rows());
    const a = await post('/api/effort-assign-bulk', { items: [{ cardId: 'sug', effortId: 'tooltip' }, { cardId: 'nope', effortId: 'tooltip' }] });
    assert.equal(a.status, 400);
    const aj = await a.json(); assert.equal(aj.ok, false); assert.deepEqual(aj.errors.map(e => e.cardId), ['nope']);
    const b = await post('/api/effort-assign-bulk', { items: [{ cardId: 'sug', effortId: 'tooltip' }, { cardId: 'loose', effortId: 'nowhere' }] });
    assert.equal(b.status, 400);
    assert.deepEqual((await b.json()).errors, [{ cardId: 'loose', error: 'unknown effort' }]);
    assert.equal((await post('/api/effort-assign-bulk', { items: [] })).status, 400);
    assert.equal((await post('/api/effort-assign-bulk', {})).status, 400);
    assert.equal(JSON.stringify(rows()), before, 'the valid first item was not placed');
  } finally { await board.close(); }
});

test('the bulk routes are for the page only: no Origin, no X-Board-Request, or a foreign Origin is refused and nothing changes', async () => {
  const { board, post, rows } = await boot();
  try {
    const before = JSON.stringify(rows());
    for (const [path, body] of [['/api/effort-assign-bulk', { items: [{ cardId: 'sug', effortId: 'tooltip' }] }], ['/api/archive-bulk', { cardIds: ['fin'] }]]) {
      assert.equal((await post(path, body, { 'x-board-request': '1' })).status, 403);
      assert.equal((await post(path, body, { origin: `http://127.0.0.1:${board.port}` })).status, 403);
      assert.equal((await post(path, body, { origin: 'http://evil.example', 'x-board-request': '1' })).status, 403);
    }
    assert.equal(JSON.stringify(rows()), before);
  } finally { await board.close(); }
});

test('archive-bulk archives each card through the one archive path: a record with the reason, a user event per card, and the cards leave the list', async () => {
  const { board, post, state, rows } = await boot();
  try {
    const r = await post('/api/archive-bulk', { cardIds: ['fin', 'loose'], reason: 'finished: every linked PR is merged' });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, archived: ['fin', 'loose'] });
    const got = rows();
    assert.deepEqual(got.archive.map(a => [a.task_id, a.reason, a.by]), [['fin', 'finished: every linked PR is merged', 'user'], ['loose', 'finished: every linked PR is merged', 'user']]);
    assert.deepEqual(got.events.filter(e => e.kind === 'card_resolved').map(e => [e.task_id, e.actor]), [['fin', 'user'], ['loose', 'user']], 'one event per card');
    assert.ok(got.tasks.filter(t => ['fin', 'loose'].includes(t.id)).every(t => t.archived_at));
    assert.deepEqual((await state()).unassigned.map(u => u.cardId), ['sug']);
  } finally { await board.close(); }
});

test('archive-bulk with an unknown id, a repeated id or a bad body: nothing is archived for the unknown, a repeat counts once', async () => {
  const { board, post, rows } = await boot();
  try {
    const before = JSON.stringify(rows());
    const a = await post('/api/archive-bulk', { cardIds: ['fin', 'nope'] });
    assert.equal(a.status, 400);
    assert.deepEqual((await a.json()).unknown, ['nope']);
    assert.equal((await post('/api/archive-bulk', { cardIds: [] })).status, 400);
    assert.equal((await post('/api/archive-bulk', { cardIds: 'fin' })).status, 400);
    assert.equal(JSON.stringify(rows()), before);
    const r = await post('/api/archive-bulk', { cardIds: ['fin', 'fin'] });
    assert.deepEqual((await r.json()).archived, ['fin']);
    assert.equal(rows().events.filter(e => e.kind === 'card_resolved').length, 1);
  } finally { await board.close(); }
});

test('assign takes an alias id and stores the canonical effort', async () => {
  const { board, post, rows } = await boot();
  try {
    const r = await post('/api/effort-assign', { cardId: 'loose', effortId: 'skills-and-plugins' });
    assert.deepEqual(await r.json(), { ok: true, cardId: 'loose', effortId: 'skills' });
    assert.equal(rows().tasks.find(t => t.id === 'loose').effort_id, 'skills');
  } finally { await board.close(); }
});
