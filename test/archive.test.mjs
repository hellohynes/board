import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setArchived, loadArchive, applyArchive } from '../lib/archive.mjs';
import { startBoard } from '../server.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'board-archive-'));
const T = m => `2026-11-25T${m}:00.000Z`;

test('archive then restore: only archive.json changes, the last good file is kept, a second archive keeps the first time', () => {
  const dir = tmp(); writeFileSync(join(dir, 'board.json'), '{"keep":"me"}');
  const a = setArchived({ dir, id: 'decision:2026-11-25/x', title: 'A decision', archived: true, now: new Date(T('10:00')) });
  assert.deepEqual(a, { archived: true, at: T('10:00') });
  setArchived({ dir, id: 'b', archived: true, now: new Date(T('11:00')) });
  setArchived({ dir, id: 'b', archived: true, now: new Date(T('12:00')) });
  assert.equal(loadArchive(join(dir, 'archive.json')).cards.b.at, T('11:00'));
  assert.ok(existsSync(join(dir, 'archive.json.bak')));
  setArchived({ dir, id: 'b', archived: false });
  assert.deepEqual(Object.keys(loadArchive(join(dir, 'archive.json')).cards), ['decision:2026-11-25/x']);
  assert.deepEqual(readdirSync(dir).sort(), ['archive.json', 'archive.json.bak', 'board.json']);
  assert.equal(readFileSync(join(dir, 'board.json'), 'utf8'), '{"keep":"me"}');
});
test('a malformed archive.json is reported, never overwritten, and refuses a new archive', () => {
  const dir = tmp(); writeFileSync(join(dir, 'archive.json'), '{ nope');
  assert.match(loadArchive(join(dir, 'archive.json')).error, /not valid JSON/);
  assert.match(setArchived({ dir, id: 'a', archived: true }).error, /nothing written/);
  assert.equal(readFileSync(join(dir, 'archive.json'), 'utf8'), '{ nope');
  writeFileSync(join(dir, 'archive.json'), JSON.stringify({ version: 1, cards: { a: { when: 'x' } } }));
  assert.match(loadArchive(join(dir, 'archive.json')).error, /does not match board\.schema\.json/);
});
test('an update or reply after archiving marks "new activity" but the card stays archived', () => {
  const archive = { quiet: { at: T('10:00') }, replied: { at: T('10:00') }, updated: { at: T('10:00') }, commented: { at: T('10:00') } };
  const out = Object.fromEntries(applyArchive([
    { id: 'quiet', updatedAt: T('09:00') }, { id: 'replied', updatedAt: T('09:00'), lastReplyAt: T('10:30') },
    { id: 'updated', updatedAt: T('11:00') }, { id: 'commented', respond: { at: T('10:05') } }, { id: 'live', updatedAt: T('11:00') },
  ], archive).map(c => [c.id, c]));
  assert.deepEqual(out.quiet.archived, { at: T('10:00'), newActivity: false, reason: null, by: 'user' });
  assert.equal(out.replied.archived.newActivity, true); assert.equal(out.updated.archived.newActivity, true); assert.equal(out.commented.archived.newActivity, true);
  assert.equal(out.live.archived, undefined);
});

// the real server: archive and restore through the API, for a hand card and a decision card; nothing but archive.json is written
test('POST /api/archive hides any kind of card in the state, keeps it listed with its time, and writes only archive.json', async () => {
  const dir = tmp(), sess = tmp(), streams = tmp();
  const board = { version: 1, asOf: T('09:00'), streams: [{ id: 'other', group: 'Dialpad', name: 'Other' }], cards: [{ id: 'hand', title: 'Hand card', stream: 'other', col: 'waiting', status: 'Awaiting you', updatedAt: T('09:00'), drawer: { summary: 's', options: [{ id: 'a', label: 'A', detail: 'd' }] } }] };
  writeFileSync(join(dir, 'board.json'), JSON.stringify(board, null, 1));
  const dec = join(sess, '2026-11-25', 'decisions', 'pick-one'); mkdirSync(dec, { recursive: true });
  writeFileSync(join(dec, 'decisions.json'), JSON.stringify({ version: 1, title: 'Pick one', summary: 'S', decisions: [{ id: 'd1', title: 'Which', question: 'Which?', type: 'choice', status: 'open', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }] }));
  writeFileSync(join(dec, 'state.json'), JSON.stringify({ version: 1, updatedAt: T('09:00'), decisions: { open: 1, decided: 0, total: 1 } }));
  const port = 4290 + Math.floor(Math.random() * 100), srv = await startBoard({ port, dir, sessions: sess, streamsDir: streams, chief: 'tnotthere', noDerive: true, noBuild: true, noScribe: true });
  const base = `http://127.0.0.1:${port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const state = async () => (await (await fetch(base + '/api/state')).json());
  const post = (cardId, archived) => fetch(base + '/api/archive', { method: 'POST', headers: H, body: JSON.stringify({ cardId, archived }) }).then(r => r.json());
  try {
    const ids = (await state()).board.cards.map(c => c.id);
    const decId = ids.find(i => i.startsWith('decision:')); assert.ok(decId && ids.includes('hand'), 'both card kinds are on the board');
    const before = readFileSync(join(dec, 'decisions.json'), 'utf8') + readFileSync(join(dec, 'state.json'), 'utf8') + readFileSync(join(dir, 'board.json'), 'utf8');
    assert.equal((await post('hand', true)).ok, true); assert.equal((await post(decId, true)).ok, true);
    const s = await state(), by = Object.fromEntries(s.board.cards.map(c => [c.id, c]));
    assert.ok(by.hand.archived.at && by[decId].archived.at, 'both are marked archived and still listed (the Archived view needs them)');
    assert.equal(by.hand.col, 'blocked', 'archiving does not change the column: it is not Done');
    assert.equal(before, readFileSync(join(dec, 'decisions.json'), 'utf8') + readFileSync(join(dec, 'state.json'), 'utf8') + readFileSync(join(dir, 'board.json'), 'utf8'));
    assert.equal((await post('nope', true)).ok, false);
    assert.equal((await post('hand', false)).archived, false);
    assert.equal((await state()).board.cards.find(c => c.id === 'hand').archived, undefined);
    writeFileSync(join(dir, 'archive.json'), '{ broken'); await fetch(base + '/api/refresh', { method: 'POST', headers: H, body: '{}' });
    const bad = await state(); assert.match(bad.warnings.join(' '), /archive\.json is not valid JSON/); assert.ok(bad.board.cards.find(c => c.id === decId).archived, 'the last good archive stays while the file is broken');
  } finally { await srv.close(); }
});
