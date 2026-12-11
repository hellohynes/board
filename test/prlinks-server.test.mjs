import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, addEvent } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';

test('a pr event on a decision card puts the PR on its chips; the older round hands it to the head', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-prlink-')), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions/2026-12-08/decisions/chat-record', 'sessions/2026-12-09/decisions/chat-record-r2']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-09T08:00:00.000Z', streams: [{ id: 'ada-config-agent', slug: 'ada-config-agent', group: 'Ada', name: 'Config agent' }], cards: [] }));
  const decision = title => JSON.stringify({ title, summary: 'Pick', stream: 'ada-config-agent', decisions: [{ id: 'q1', title: 'Q', question: 'Q?', type: 'choice', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }] });
  writeFileSync(join(sessions, '2026-12-08', 'decisions', 'chat-record', 'decisions.json'), decision('Chat record plan (LOOP-4819)'));
  writeFileSync(join(sessions, '2026-12-09', 'decisions', 'chat-record-r2', 'decisions.json'), decision('Chat record plan, round 2'));
  writeFileSync(join(streams, 'ada-config-agent.md'), '---\ntype: stream\nname: ada-config-agent\nstatus: active\nnext: go\n---\n\n## Now\n');
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  addEvent(db, { at: '2026-12-10T10:00:00.000Z', card: 'decision:2026-12-08/chat-record', kind: 'pr', facts: 'PR 16416 is open.', refs: { pr: 'AdaSupport/monorepo#16416' } }, 'test');
  db.close();
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: dbFile });
  try {
    const st = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
    const by = Object.fromEntries(st.board.cards.map(c => [c.id, c]));
    assert.deepEqual(by['decision:2026-12-09/chat-record-r2'].prs.map(p => [p.repo, p.n]), [['AdaSupport/monorepo', 16416]]);
    assert.deepEqual(by['decision:2026-12-08/chat-record'].prs, [], 'the folded round does not keep a chip of its own');
  } finally { await board.close(); }
});
