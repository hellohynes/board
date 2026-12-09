import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { importBranches } from '../lib/branches.mjs';
import { startBoard } from '../server.mjs';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-latency-'));
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 'other', slug: 'other', group: 'Personal', name: 'Other' }], cards: [] }));
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: join(dir, 'streams'), sessionsDir: join(dir, 'sessions') });
  importBranches(db, [{ repo: 'o/r', branch: 'feat', effort: 'other', stage: 'review', pr: { number: 5, state: 'OPEN' }, next: { action: 'review', who: 'me' }, ownership: {} }]);
  db.close();
  return { dir, dbFile };
}
const opts = (f, extra) => ({ port: 0, dir: f.dir, streamsDir: join(f.dir, 'streams'), sessions: join(f.dir, 'sessions'), store: 'sqlite', db: f.dbFile, noBuild: true, noScribe: true, notificationsToken: 'tok', ...extra });
const view = head => ({ state: 'OPEN', reviewDecision: '', url: 'u', title: 't', mergeable: 'MERGEABLE', isDraft: false, mergeStateStatus: 'CLEAN', statusCheckRollup: [], latestReviews: [], headRefName: 'feat', headRefOid: head, updatedAt: '2026-12-09T11:00:00Z' });
const response = (status, body) => ({ status, ok: status >= 200 && status < 300, headers: { get: () => null }, json: async () => body });
const get = (port, path) => fetch(`http://127.0.0.1:${port}${path}`).then(r => r.json());
const post = (port, path, body) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}`, 'x-board-request': '1' }, body: JSON.stringify(body) });

test('GET /api/gh-latency summarizes the log; a repo-event refetch that finds a change writes one line', async () => {
  const f = fixture();
  const st = { head: 'aaa', comments: 1 };
  const run = async (cmd, args) => {
    if (cmd !== 'gh') return { ok: false, error: 'x' };
    if (args[0] === 'pr' && args[1] === 'view') return { ok: true, stdout: JSON.stringify(view(st.head)) };
    if (args[0] === 'api') return { ok: true, stdout: JSON.stringify({ data: { repository: { pullRequest: { isInMergeQueue: false, mergeQueueEntry: null, comments: { totalCount: st.comments, nodes: [{ createdAt: '2026-12-09T11:30:00Z' }] }, reviewThreads: { nodes: [] } } } } }) };
    return { ok: false, error: 'x' };
  };
  const board = await startBoard(opts(f, { noDerive: true, runner: run }));
  try {
    const empty = await get(board.port, '/api/gh-latency');
    assert.deepEqual(empty, { since: null, count: 0, medianMs: null, maxMs: null, bySource: {}, recent: [] });
    assert.equal((await post(board.port, '/api/repo-event', { repo: 'o/r', branch: 'feat' })).status, 200); // baseline
    assert.equal((await get(board.port, '/api/gh-latency')).count, 0);
    st.comments = 2;
    assert.equal((await post(board.port, '/api/repo-event', { repo: 'o/r', branch: 'feat' })).status, 200);
    const s = await get(board.port, '/api/gh-latency');
    assert.equal(s.count, 1); assert.equal(s.recent[0].kind, 'comment'); assert.equal(s.recent[0].source, 'repo-event'); assert.equal(s.recent[0].eventAt, '2026-12-09T11:30:00.000Z');
    assert.deepEqual(Object.keys(s.bySource), ['repo-event']);
    assert.equal(readFileSync(join(f.dir, 'gh-latency.jsonl'), 'utf8').trim().split('\n').length, 1, 'one JSON line');
  } finally { await board.close(); }
});

test('a user-events push refetches the branch once and the log says events caught it; board health carries the userEvents source', async () => {
  const f = fixture();
  const st = { head: 'aaa' };
  const run = async (cmd, args) => {
    if (cmd !== 'gh') return { ok: false, error: 'x' };
    if (args[0] === 'auth') return args[3] === 'me' ? { ok: true, stdout: 'secret\n' } : { ok: false, error: 'no' };
    if (args[0] === 'pr' && args[1] === 'view') return { ok: true, stdout: JSON.stringify(view(st.head)) };
    if (args[0] === 'pr' && args[1] === 'list') return { ok: true, stdout: '[]' };
    if (args[0] === 'api') return { ok: true, stdout: JSON.stringify({ data: { repository: { pullRequest: { isInMergeQueue: false, mergeQueueEntry: null, reviewThreads: { nodes: [] } } } } }) };
    return { ok: false, error: 'x' };
  };
  let userPolls = 0;
  const fetchImpl = async url => {
    if (/\/notifications/.test(url)) return response(200, []);
    userPolls += 1;
    if (userPolls === 1) return response(200, [{ id: '10', type: 'PushEvent', repo: { name: 'o/r' }, payload: { ref: 'refs/heads/feat' }, created_at: '2026-12-09T11:00:00Z' }]);
    return response(200, [{ id: '11', type: 'PushEvent', repo: { name: 'o/r' }, payload: { ref: 'refs/heads/feat' }, created_at: '2026-12-09T11:58:00Z' }, { id: '10', type: 'PushEvent', repo: { name: 'o/r' }, payload: { ref: 'refs/heads/feat' }, created_at: '2026-12-09T11:00:00Z' }]);
  };
  const board = await startBoard(opts(f, { runner: run, fetchImpl, userEventLogins: ['me', 'other'], userEventsMs: 50 }));
  try {
    assert.equal((await post(board.port, '/api/repo-event', { repo: 'o/r', branch: 'feat' })).status, 200); // baseline for the PR
    st.head = 'bbb';
    let s;
    for (let i = 0; i < 80; i++) { s = await get(board.port, '/api/gh-latency'); if (s.count) break; await new Promise(r => setTimeout(r, 50)); }
    assert.equal(s.count, 1, 'one push, one line');
    assert.equal(s.recent[0].kind, 'push'); assert.equal(s.recent[0].source, 'events'); assert.equal(s.recent[0].eventAt, '2026-12-09T11:58:00.000Z');
    const live = (await get(board.port, '/api/state')).live;
    assert.equal(live.sources.userEvents.accounts.me.ok, true);
    assert.equal(live.sources.userEvents.accounts.other.unavailable, true, 'the account with no token degrades quietly');
    assert.equal(live.sync.userEventsUnavailable, true); assert.match(live.sync.userEventsError, /other: no GitHub token/);
    assert.ok(!JSON.stringify(live).includes('secret'), 'no token in the payload');
  } finally { await board.close(); }
});
