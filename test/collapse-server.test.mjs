import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';

// Two rounds of one effort on two days, a separate decision, and a hand card waiting on you with nothing to decide.
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-collapse-')), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions/2026-12-08/decisions/chat-organization', 'sessions/2026-12-09/decisions/chat-organization-r2', 'sessions/2026-12-09/decisions/usage-notice-copy']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-09T08:00:00.000Z',
    streams: [{ id: 'ada-config-agent', slug: 'ada-config-agent', group: 'Ada', name: 'Config agent' }],
    cards: [{ id: 'github-test', stream: 'ada-config-agent', col: 'waiting', status: 'Awaiting you', title: 'Real GitHub test of apps in Beacon', updatedAt: '2026-12-09T07:00:00.000Z', drawer: { summary: 'Run it from local Beacon.' } }] }));
  const decision = (title, q) => JSON.stringify({ title, summary: 'Pick', stream: 'ada-config-agent', decisions: [{ id: q, title: `Question ${q}`, question: `${q}?`, type: 'choice', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }] });
  writeFileSync(join(sessions, '2026-12-08', 'decisions', 'chat-organization', 'decisions.json'), decision('Chat organization', 'q1'));
  writeFileSync(join(sessions, '2026-12-08', 'decisions', 'chat-organization', 'board-answers.json'), JSON.stringify({ version: 1, sends: [{ recordId: 'rec-1', at: '2026-12-08T10:00:00.000Z', answers: [{ id: 'q1', option: 'a' }], delivery: { status: 'sent' } }] }));
  writeFileSync(join(sessions, '2026-12-09', 'decisions', 'chat-organization-r2', 'decisions.json'), decision('Chat organization, round 2', 'q2'));
  writeFileSync(join(sessions, '2026-12-09', 'decisions', 'usage-notice-copy', 'decisions.json'), decision('Usage notice copy', 'q3'));
  writeFileSync(join(streams, 'ada-config-agent.md'), '---\ntype: stream\nname: ada-config-agent\nstatus: active\nnext: keep going\n---\n\n## Now\n');
  return { dir, sessions, streams };
}

test('the payload folds an older round into the newest card: flagged, still addressable, its answers on the head', async () => {
  const { dir, sessions, streams } = fixture();
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions }); db.close();
  const oldHc = process.env.HC_BIN; process.env.HC_BIN = '/usr/bin/true'; // the ask-chief call below must never type into a real terminal
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: dbFile });
  try {
    const st = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
    const by = Object.fromEntries(st.board.cards.map(c => [c.id, c]));
    const old = by['decision:2026-12-08/chat-organization'], head = by['decision:2026-12-09/chat-organization-r2'], solo = by['decision:2026-12-09/usage-notice-copy'];
    assert.equal(old.collapsedInto, head.id, 'the older round is flagged, not dropped');
    assert.match(old.code, /^C-[0-9A-Z]{4}$/, 'it keeps its short code, so the code still opens it');
    assert.equal(head.collapsedInto, undefined); assert.equal(solo.collapsedInto, undefined); assert.equal(solo.effort, undefined);
    assert.equal(head.effort.rounds, 2);
    const [round1] = head.decision.rounds.earlier;
    assert.equal(round1.round, 1); assert.equal(round1.history[0].answers[0].text, 'A');
    // opening the old code through the API reaches the same card the page folds
    const ask = await fetch(`http://127.0.0.1:${board.port}/api/ask-chief`, { method: 'POST', headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${board.port}`, 'x-board-request': '1' }, body: JSON.stringify({ cardId: old.code }) });
    assert.notEqual(ask.status, 404, 'a collapsed card still resolves by its short code');
    // a hand card waiting on you with nothing to decide stays in Waiting on you
    assert.equal(by['github-test'].col, 'blocked');
  } finally { await board.close(); if (oldHc === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = oldHc; }
});
