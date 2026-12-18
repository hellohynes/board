import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { supersededCards, supersededTaskIds } from '../lib/supersede.mjs';
import { collapsedMap, collapsedTaskIds, collapseEfforts } from '../lib/collapse.mjs';
import { matchPr } from '../lib/prmatch.mjs';
import { foldedTaskIds } from '../lib/effortlink.mjs';
import { deriveItems, listItems } from '../lib/items.mjs';
import { startBoard } from '../server.mjs';

// Every reader of a decision effort has to name the same current round, or one of them hides the round the others show.
const R1 = 'decision:2026-12-09/chat-org', R2 = 'decision:2026-12-09/chat-org-r2';
const row = (id, at, archived = false) => ({ id, stream_id: 's', title: id, updated_at: at, archived_at: archived ? '2026-12-10T00:00:00Z' : null, data: JSON.stringify({ id, decision: { updatedAt: at } }) });
const card = (id, at, o = {}) => ({ id, stream: 's', title: id, at, archived: false, ...o });
const headsOf = rows => ({
  supersede: Object.fromEntries(supersededCards(rows.map(r => card(r.id, JSON.parse(r.data).decision.updatedAt, { archived: !!r.archived_at }))).map(s => [s.id, s.byId])),
  collapse: Object.fromEntries(collapsedMap(rows.map(r => card(r.id, JSON.parse(r.data).decision.updatedAt, { archived: !!r.archived_at })))),
  tasks: Object.fromEntries(supersededTaskIds(rows)),
  folded: [...foldedTaskIds(rows)].sort(),
});

test('round 1 edited after round 2: both rules and every reader keep round 2 as the head', () => {
  const rows = [row(R1, '2026-12-09T18:00:00Z'), row(R2, '2026-12-09T09:00:00Z')];
  assert.deepEqual(headsOf(rows), { supersede: { [R1]: R2 }, collapse: { [R1]: R2 }, tasks: { [R1]: R2 }, folded: [R1] });
});

test('round 1 stored before its stream existed (stream_id null, card names the stream): every reader still groups it with round 2', () => {
  const r1 = { ...row(R1, '2026-12-09T09:00:00Z'), stream_id: null, data: JSON.stringify({ id: R1, stream: 's', decision: { updatedAt: '2026-12-09T09:00:00Z' } }) };
  const r2 = { ...row(R2, '2026-12-09T18:00:00Z'), data: JSON.stringify({ id: R2, stream: 's', decision: { updatedAt: '2026-12-09T18:00:00Z' } }) };
  assert.deepEqual(Object.fromEntries(supersededTaskIds([r1, r2])), { [R1]: R2 }, 'the raw rows, as items and waiting read them');
  assert.deepEqual(Object.fromEntries(collapsedTaskIds([r1, r2])), { [R1]: R2 });
  assert.deepEqual([...foldedTaskIds([r1, r2])], [R1]);
});

test('a PR or ticket number of one or two digits in a folder name is the base, not round 12: the head is the -r2 round', () => {
  for (const base of ['pr-12', 'dp-12']) {
    const a = `decision:2026-12-09/${base}`, b = `decision:2026-12-09/${base}-r2`;
    const h = headsOf([row(a, '2026-12-09T09:00:00Z'), row(b, '2026-12-09T09:00:00Z')]);
    assert.deepEqual(h, { supersede: { [a]: b }, collapse: { [a]: b }, tasks: { [a]: b }, folded: [a] }, base);
  }
});

test('a decision-shaped id whose card is not marked auto decision is one effort for supersede, the page fold and the PR match alike', () => {
  const pc = (id, at, o = {}) => ({ id, auto: 'plan', stream: 's', title: id, updatedAt: at, prs: [], ...o });
  const cards = [pc(R1, '2026-12-09T09:00:00Z', { prs: [{ n: 7, repo: 'o/r' }] }), pc(R2, '2026-12-09T18:00:00Z')];
  assert.deepEqual(supersededCards(cards.map(c => card(c.id, c.updatedAt))).map(x => [x.id, x.byId]), [[R1, R2]]);
  const page = collapseEfforts(cards);
  assert.equal(page.find(c => c.id === R1).collapsedInto, R2, 'the card dropped by supersede keeps collapsedInto, so its code still opens');
  assert.equal(page.find(c => c.id === R2).collapsedInto, undefined);
  assert.deepEqual(matchPr({ repo: 'o/r', number: 7, title: 'x', headRefName: 'b' }, cards), { id: R2, how: 'listed' }, 'a PR listed on the older round joins the head');
});

test('equal times and the same round number: the same head whatever order the cards arrive in', () => {
  const a = 'decision:2026-12-09/plan-r2', b = 'decision:2026-12-09/plan-r2b', at = '2026-12-09T09:00:00Z';
  const forward = headsOf([row(a, at), row(b, at)]), backward = headsOf([row(b, at), row(a, at)]);
  assert.deepEqual(forward, backward);
  assert.deepEqual(forward.supersede, forward.collapse);
  assert.equal(Object.keys(forward.supersede).length, 1);
});

test('an archived newest round never becomes the head and the open older round is never resolved', () => {
  const rows = [row(R1, '2026-12-09T09:00:00Z'), row(R2, '2026-12-09T18:00:00Z', true)];
  const h = headsOf(rows);
  assert.deepEqual(h.supersede, {}, 'nothing open is superseded');
  assert.deepEqual(h.collapse, { [R2]: R1 }, 'the archived round folds into the open one');
  assert.deepEqual(h.tasks, { [R2]: R1 }, 'and no reader hides the open round');
  assert.deepEqual(h.folded, [R2]);
});

test('a decision effort leaves exactly one visible card, one resolution event, and the old code still opens', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-decision-head-')), sessions = join(dir, 'sessions'), streams = join(dir, 'streams');
  for (const d of ['cards', 'inbox', 'streams', 'sessions/2026-12-09/decisions/chat-org', 'sessions/2026-12-09/decisions/chat-org-r2']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-09T08:00:00.000Z', streams: [{ id: 's', slug: 's', group: 'Dialpad', name: 'S' }], cards: [] }));
  const dj = (title, q) => JSON.stringify({ title, summary: 'Pick', stream: 's', decisions: [{ id: q, title: `Question ${q}`, question: `${q}?`, type: 'choice', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }] });
  const put = (folder, title, q, updatedAt) => { const p = join(sessions, '2026-12-09', 'decisions', folder); writeFileSync(join(p, 'decisions.json'), dj(title, q)); writeFileSync(join(p, 'state.json'), JSON.stringify({ updatedAt })); };
  put('chat-org-r2', 'Round 2', 'q2', '2026-12-09T09:00:00.000Z');
  put('chat-org', 'Round 1, edited later', 'q1', '2026-12-09T18:00:00.000Z');
  writeFileSync(join(streams, 's.md'), '---\ntype: stream\nname: s\nstatus: active\nnext: go\n---\n\n## Now\n');
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions, docs: true }); db.close();
  const oldHc = process.env.HC_BIN; process.env.HC_BIN = '/usr/bin/true'; // the ask-chief call below must never type into a real terminal
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, sessions, streamsDir: streams, store: 'sqlite', db: dbFile });
  let st;
  try {
    st = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
    const group = st.board.cards.filter(c => c.id === R1 || c.id === R2);
    assert.equal(group.length, 2, 'both rounds are in the payload, so either id or code opens');
    assert.deepEqual(group.filter(c => !c.collapsedInto).map(c => c.id), [R2], 'exactly one visible head');
    assert.equal(group.find(c => c.id === R1).collapsedInto, R2);
    assert.deepEqual(st.board.superseded.map(s => [s.id, s.byId]), [[R1, R2]]);
    const old = group.find(c => c.id === R1);
    const ask = await fetch(`http://127.0.0.1:${board.port}/api/ask-chief`, { method: 'POST', headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${board.port}`, 'x-board-request': '1' }, body: JSON.stringify({ cardId: old.code }) });
    assert.ok(old.code, 'the older round has a short code');
    assert.equal(ask.status, 200, 'the old round still opens by its short code');
    assert.equal((await ask.json()).code, old.code);
  } finally { await board.close(); if (oldHc === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = oldHc; }
  const check = openDb(dbFile);
  try {
    const resolved = check.prepare("SELECT task_id FROM events WHERE kind = 'card_resolved' ORDER BY task_id").all().map(r => r.task_id);
    assert.deepEqual(resolved, [R1], 'one resolution event, on the older round, none against the head');
    deriveItems(check);
    assert.deepEqual(listItems(check).map(i => i.taskId).filter(id => id.startsWith('decision:')), [R2], 'the panel asks about the head only');
  } finally { check.close(); }
});
