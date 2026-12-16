import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';

const CLI = new URL('../bin/ask-new.mjs', import.meta.url).pathname;
const SUMMARY = '**One thing waits on you.**\n- **Why:** the build needs a call.\n- **Cost:** a minute.';

function seed() {
  const dir = mkdtempSync(join(tmpdir(), 'board-asknew-')), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T08:00:00.000Z', streams: [{ id: 'board', slug: 'board', group: 'Dialpad', name: 'Board' }, { id: 'other', slug: 'other', group: 'Dialpad', name: 'Other' }], cards: [] }));
  for (const s of ['board', 'other']) writeFileSync(join(streams, s + '.md'), `---\ntype: stream\nname: ${s}\nstatus: active\nnext: go\n---\n\n## Now\n`);
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  db.close();
  return { dir, sessions, streams, dbFile };
}
async function boot() {
  const s = seed();
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir: s.dir, sessions: s.sessions, streamsDir: s.streams, store: 'sqlite', db: s.dbFile });
  const rpc = (name, args) => new Promise((ok, no) => {
    const req = http.request({ host: '127.0.0.1', port: board.port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } },
      res => { let b = ''; res.setEncoding('utf8'); res.on('data', c => { b += c; }); res.on('end', () => { const line = b.split('\n').filter(l => l.startsWith('data: ')).pop(); const m = JSON.parse(line ? line.slice(6) : b); ok({ error: !!m.result.isError, text: m.result.content[0].text }); }); });
    req.on('error', no); req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }));
  });
  const state = async () => (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
  return { board, rpc, state, ...s };
}
const docOf = (sessions, id) => { const [, date, folder] = /^decision:([^/]+)\/(.+)$/.exec(id); return JSON.parse(readFileSync(join(sessions, date, 'decisions', folder, 'decisions.json'), 'utf8')); };

test('one board_ask call creates a card the board shows at once, with ids, details and the recommendation filled in', async () => {
  const { board, rpc, state, sessions } = await boot();
  try {
    const r = await rpc('board_ask', { title: 'Which footer?', stream: 'board', summary: SUMMARY, source: 'session abc', questions: [
      { question: 'Keep the footer on every page, or only on the home page?', options: ['Every page', { label: 'Home only', detail: 'Less clutter elsewhere.' }] },
      { title: 'Anything else about the footer?', question: 'Say it in your own words.' },
      { title: 'Anything else about the footer?', question: 'And a second free-text note.' },
    ] });
    assert.equal(r.error, false, r.text);
    const id = /(decision:\d{4}-\d{2}-\d{2}\/[a-z0-9-]+)/.exec(r.text)[1];
    assert.match(r.text, new RegExp(`#card=${encodeURIComponent(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), 'the link opens the card');
    const doc = docOf(sessions, id);
    assert.equal(doc.stream, 'board'); assert.equal(doc.source, 'session abc');
    const [a, b, c] = doc.decisions;
    assert.deepEqual([a.type, a.recommended, a.options.map(o => o.id), a.options.map(o => o.detail)], ['choice', 'every-page', ['every-page', 'home-only'], ['Choose Every page.', 'Less clutter elsewhere.']]);
    assert.deepEqual([b.type, c.type, b.id === c.id], ['text', 'text', false], 'a question with no options is free text, and two like titles get two ids');
    const card = (await state()).board.cards.find(x => x.id === id);
    assert.ok(card, 'the card is on the board at once');
    assert.equal(card.decision.items.length, 3);
  } finally { await board.close(); }
});

test('a round on an existing card keeps derived ids clear of the card\'s own and supersedes the open questions', async () => {
  const { board, rpc, sessions } = await boot();
  try {
    const first = await rpc('board_ask', { title: 'Pick', summary: SUMMARY, questions: [{ title: 'Which one', question: 'A or B?', options: ['A', 'B'] }] });
    const id = /(decision:\d{4}-\d{2}-\d{2}\/[a-z0-9-]+)/.exec(first.text)[1];
    const r = await rpc('board_ask', { card: id, questions: [{ title: 'Which one', question: 'C or D?', options: ['C', 'D'] }] });
    assert.equal(r.error, false, r.text);
    const ds = docOf(sessions, id).decisions;
    assert.deepEqual(ds.map(d => [d.id, d.status, d.answer || null]), [['which-one', 'decided', 'superseded'], ['which-one-2', 'open', null]]);
  } finally { await board.close(); }
});

test('what is truly wrong is refused with the exact fix', async () => {
  const { board, rpc, sessions } = await boot();
  try {
    const ask = args => rpc('board_ask', args);
    const prose = await ask({ title: 'T', summary: 'Just a plain paragraph with no structure.', questions: [{ question: 'Q?' }] });
    assert.equal(prose.error, true); assert.match(prose.text, /bold lead line/); assert.match(prose.text, /for example/);
    const one = await ask({ title: 'T', summary: SUMMARY, questions: [{ question: 'Q?', options: ['Only one'] }] });
    assert.match(one.text, /questions\[0\]\.options: 1 given; a choice question needs 2 to 8 options/);
    const rec = await ask({ title: 'T', summary: SUMMARY, questions: [{ question: 'Q?', options: ['A', 'B'], recommended: 'C' }] });
    assert.match(rec.text, /recommended: "C" matches none of the options \("A", "B"\)/);
    const stream = await ask({ title: 'T', summary: SUMMARY, stream: 'nope', questions: [{ question: 'Q?' }] });
    assert.match(stream.text, /stream "nope" is not a board stream; use one of: board, other/);
    const none = await ask({ title: 'T', summary: SUMMARY, questions: [] });
    assert.match(none.text, /questions: give at least one/);
    assert.equal(existsSync(join(sessions)) && existsSync(join(sessions, new Date().toISOString().slice(0, 10))), false, 'nothing was written for any of them');
  } finally { await board.close(); }
});

test('bin/ask-new.mjs creates a card and then opens a round by short code, with the board server stopped', () => {
  const { dir, sessions, dbFile } = seed();
  const env = { ...process.env, BOARD_DIR: dir, BOARD_DB: dbFile, BOARD_SESSIONS: sessions, HC_BIN: '/usr/bin/false' };
  const run = (input, ...flags) => spawnSync(process.execPath, [CLI, '-', ...flags], { input: JSON.stringify(input), env, encoding: 'utf8' });
  const made = run({ title: 'CLI ask', stream: 'other', summary: SUMMARY, questions: [{ question: 'Yes or no?', options: ['Yes', 'No'] }] });
  assert.equal(made.status, 0, made.stderr);
  const id = /(decision:\d{4}-\d{2}-\d{2}\/[a-z0-9-]+)/.exec(made.stdout)[1], code = /\((C-[A-Z0-9]+)\)/.exec(made.stdout)[1];
  assert.equal(docOf(sessions, id).decisions[0].recommended, 'yes');
  const round = run({ questions: [{ question: 'And when?' }] }, '--card', code);
  assert.equal(round.status, 0, round.stderr);
  assert.equal(docOf(sessions, id).decisions.length, 2);
  const bad = run({ summary: 'no structure', questions: [{ question: 'Q?' }] });
  assert.equal(bad.status, 1); assert.match(bad.stderr, /^not asked: .*bold lead line/);
});
