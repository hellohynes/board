import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { register } from '../lib/agents.mjs';
import { startBoard } from '../server.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
process.env.HC_BIN = '/usr/bin/false'; // hc is read at send time: no test send may reach a real terminal

// One effort with a card, one empty effort, and one archived effort. Nobody's terminal is live (HC_BIN false), so a send is held for its role.
async function boot({ lead = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'board-effort-comment-')), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T08:00:00.000Z', streams: [{ id: 'tooltip', slug: 'tooltip', group: 'Dialpad', name: 'Tooltip' }], cards: [{ id: 'tip-card', stream: 'tooltip', col: 'building', status: 'Working', title: 'Tip card', updatedAt: '2026-12-10T08:00:00.000Z', drawer: { summary: 'x' } }] }));
  writeFileSync(join(streams, 'tooltip.md'), '---\ntype: stream\nname: tooltip\nstatus: active\nnext: go\n---\n\n## Now\n');
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source) VALUES ('tooltip', 'tooltip', 'Tooltip', '2026-12-11', 'test'), ('phone-format', NULL, 'Phone format', '2026-12-11', 'test'), ('gone', NULL, 'Gone', '2026-12-11', 'test')").run();
  db.prepare("UPDATE efforts SET state = 'archived' WHERE id = 'gone'").run();
  if (lead) register(db, { role: 'lead:tooltip', address: 't-lead', name: 'tooltip lead' });
  db.close();
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: dbFile, chief: 't-test-chief', adaChief: 't-test-ada' });
  const base = `http://127.0.0.1:${board.port}`;
  const comment = body => fetch(`${base}/api/comment`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, 'x-board-request': '1' }, body: JSON.stringify(body) });
  const state = async () => (await fetch(`${base}/api/state`)).json();
  return { board, comment, state, dir, dbFile, sessions };
}

test('an empty effort is not a lane card: it says Nothing in this effort yet and still carries a comment route', async () => {
  const { board, state } = await boot();
  try {
    const st = await state();
    const empty = st.effortCards.find(e => e.id === 'phone-format'), full = st.effortCards.find(e => e.id === 'tooltip');
    assert.deepEqual([empty.empty, empty.col, empty.status], [true, 'empty', 'Nothing in this effort yet']);
    assert.equal(full.empty, false);
    assert.ok(!st.stages.some(s => s.id === 'empty'), 'no stage draws the empty column');
    assert.equal(empty.route.role, 'lead:phone-format');
    assert.equal(empty.route.label, 'the chief of staff', 'no lead holds it, so the chief is named');
  } finally { await board.close(); }
});

test('a comment from an effort drawer is stored on effort:<id>, goes to the lead role, and a reply shows in the effort thread', async () => {
  const { board, comment, state, dir, dbFile, sessions } = await boot({ lead: true });
  try {
    assert.equal((await state()).effortCards.find(e => e.id === 'tooltip').route.label, 'the Tooltip lead');
    const r = await comment({ clientId: 'effort-comment-1', cardId: 'effort:tooltip', text: 'What is next here?' });
    const j = await r.json();
    assert.equal(j.saved, true, JSON.stringify(j));
    assert.equal(j.delivery.status, 'held', 'no terminal is live, so it waits for the role instead of failing');
    const db = openDb(dbFile);
    const row = db.prepare("SELECT task_id, role, kind FROM inbox WHERE client_id = 'effort-comment-1'").get();
    db.close();
    assert.deepEqual({ ...row }, { task_id: 'effort:tooltip', role: 'lead:tooltip', kind: 'comment' });
    const st = await state();
    assert.ok(st.live.inbox.some(x => x.cardId === 'effort:tooltip' && x.kind === 'comment'), 'the page shows what was sent in the effort thread');

    const rep = spawnSync(process.execPath, [join(ROOT, 'bin', 'reply.mjs'), 'effort:tooltip', 'Next is the review.'], { env: { ...process.env, BOARD_DIR: dir, BOARD_DB: dbFile, BOARD_SESSIONS: sessions }, encoding: 'utf8' });
    assert.equal(rep.status, 0, rep.stderr);
    let comments = [];
    for (let i = 0; i < 40 && !comments.length; i += 1) { comments = (await state()).effortCards.find(e => e.id === 'tooltip').comments; if (!comments.length) await new Promise(res => setTimeout(res, 100)); }
    assert.equal(comments[0].text, 'Next is the review.');
  } finally { await board.close(); }
});

test('a comment on an unknown or archived effort is refused and nothing is written', async () => {
  const { board, comment, dbFile } = await boot();
  try {
    const a = await comment({ clientId: 'effort-comment-2', cardId: 'effort:nope', text: 'x' });
    assert.equal(a.status, 400); assert.match((await a.json()).error, /no effort/);
    const b = await comment({ clientId: 'effort-comment-3', cardId: 'effort:gone', text: 'x' });
    assert.equal(b.status, 400); assert.match((await b.json()).error, /archived/);
    const db = openDb(dbFile);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM inbox WHERE task_id LIKE 'effort:%'").get().n, 0);
    db.close();
  } finally { await board.close(); }
});

test('the log search finds "PR 1856" for pr1856, pr-1856 and #1856', async () => {
  const { board, dbFile } = await boot();
  try {
    const db = openDb(dbFile);
    db.prepare("INSERT INTO events (at, kind, task_id, facts, source, shadow) VALUES ('2026-12-15T23:20:31.312Z', 'pr', 'tip-card', 'Pushed two fixes to PR 1856 and posted the replies.', 'test', 0)").run();
    db.close();
    for (const q of ['pr1856', 'pr-1856', '#1856', 'PR1856 replies']) {
      const j = await (await fetch(`http://127.0.0.1:${board.port}/api/search?q=${encodeURIComponent(q)}`)).json();
      assert.deepEqual(j.events.map(e => e.taskId), ['tip-card'], q);
    }
  } finally { await board.close(); }
});
