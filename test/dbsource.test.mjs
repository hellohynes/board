import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { dbStreams, dbCards, dbReplies, dbArchive, dbInbox } from '../lib/dbsource.mjs';
import { loadStreamFiles, mergeStreams } from '../lib/streams.mjs';
import { loadCardFiles } from '../lib/cardfiles.mjs';
import { loadReplies } from '../lib/responding.mjs';
import { loadArchive } from '../lib/archive.mjs';
import { readInbox } from '../lib/record.mjs';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-src-')), streams = join(dir, 'streams'), sessions = join(dir, 'sessions');
  for (const d of ['cards', 'inbox', 'streams', 'sessions/2026-12-02/decisions/dec-a']) mkdirSync(join(dir, d), { recursive: true });
  const board = {
    version: 1, streams: [{ id: 'other', slug: 'other', group: 'Personal', name: 'Other', lead: { name: 'Other lead', terminal: 't1' } }],
    cards: [
      { id: 'hand-1', stream: 'other', col: 'waiting', status: 'Awaiting you', title: 'Hand card', updatedAt: '2026-12-01T10:00:00.000Z', comments: [{ who: 'You', at: '2026-12-01T09:00:00.000Z', text: 'note' }], drawer: { changed: 'x' } },
      { id: 'shared', stream: 'other', col: 'idle', status: 'Idle', title: 'Hand copy', updatedAt: '2026-12-01T10:00:00.000Z', comments: [{ who: 'Chief of staff', at: '2026-12-01T09:30:00.000Z', text: 'from the hand card' }], drawer: { changed: 'x' } },
    ],
  };
  writeFileSync(join(dir, 'board.json'), JSON.stringify(board));
  writeFileSync(join(dir, 'cards', 'shared.json'), JSON.stringify({ id: 'shared', stream: 'other', col: 'idle', status: 'Idle', title: 'File copy', updatedAt: '2026-12-02T10:00:00.000Z', comments: [{ who: 'You', at: '2026-12-02T09:00:00.000Z', text: 'from the file' }], drawer: { changed: 'y' } }));
  writeFileSync(join(dir, 'cards', 'pr-1.json'), JSON.stringify({ id: 'pr-1', stream: 'other', col: 'review', status: 'Awaiting review', title: 'PR card', updatedAt: '2026-12-02T11:00:00.000Z', drawer: { changed: 'z' } }));
  writeFileSync(join(dir, 'sessions', '2026-12-02', 'decisions', 'dec-a', 'decisions.json'), JSON.stringify({ title: 'A decision', summary: 'Pick', decisions: [{ id: 'q1', title: 'Which?', type: 'choice' }] }));
  writeFileSync(join(streams, 'other.md'), '---\ntype: stream\nname: other\nstatus: active\nnext: keep going\n---\n\n## Now\n- t1: building\n');
  writeFileSync(join(dir, 'replies.json'), JSON.stringify({ version: 1, replies: { 'pr-1': [{ who: 'Chief of staff', at: '2026-12-02T12:00:00.000Z', text: 'Handled.' }] } }));
  writeFileSync(join(dir, 'archive.json'), JSON.stringify({ version: 1, cards: { 'pr-1': { at: '2026-12-03T09:00:00.000Z', title: 'PR card' } } }));
  writeFileSync(join(dir, 'inbox', 'rec-1.json'), JSON.stringify({ clientId: 'c1', kind: 'comment', cardId: 'pr-1', text: 'Look', at: '2026-12-02T12:30:00.000Z', status: 'sent' }));
  return { dir, streams, sessions, board };
}

test('the store gives back exactly what the file loaders give: streams, cards by origin, replies, archive, inbox', () => {
  const { dir, streams, sessions, board } = fixture();
  const db = openDb(':memory:');
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });

  const fileStreams = loadStreamFiles(streams).streams;
  assert.deepEqual(dbStreams(db), mergeStreams(board.streams, fileStreams));

  const fileCards = [...loadCardFiles(join(dir, 'cards')).cards.values()];
  const fileIds = new Set(fileCards.map(c => c.id));
  const decisionIds = new Set(dbCards(db, 'decision').map(c => c.id));
  assert.equal(decisionIds.size, 1, 'the decision card is its own origin');
  assert.deepEqual(dbCards(db, 'board.json').map(c => c.id), board.cards.filter(c => !fileIds.has(c.id) && !decisionIds.has(c.id)).map(c => c.id));
  const fromDb = dbCards(db, 'card-file');
  const byId = xs => [...xs].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(byId(fromDb).map(c => c.id), byId(fileCards).map(c => c.id));
  const shared = fromDb.find(c => c.id === 'shared');
  assert.deepEqual(shared.comments.map(m => m.text), ['from the file', 'from the hand card'], 'a file card keeps the hand card\'s comments');

  assert.deepEqual(dbReplies(db), loadReplies(join(dir, 'replies.json')).replies);
  assert.deepEqual(dbArchive(db), loadArchive(join(dir, 'archive.json')).cards);
  const strip = rs => rs.map(({ _file, ...r }) => r);
  assert.deepEqual(strip(dbInbox(db)), strip(readInbox(join(dir, 'inbox'))));
  db.close();
});
