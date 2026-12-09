import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { importBranches } from '../lib/branches.mjs';
import { startBoard } from '../server.mjs';
import { installHook, repoNameFromRemote, MARK } from '../bin/install-hooks.mjs';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-events-'));
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 'other', slug: 'other', group: 'Personal', name: 'Other' }], cards: [] }));
  return { dir, streams: join(dir, 'streams'), sessions: join(dir, 'sessions'), dbFile: join(dir, 'board.db') };
}

const prJson = { state: 'OPEN', reviewDecision: 'APPROVED', url: 'u', title: 't', mergeable: 'MERGEABLE', isDraft: false, mergeStateStatus: 'CLEAN', statusCheckRollup: [{ conclusion: 'SUCCESS', status: 'COMPLETED' }], latestReviews: [], headRefName: 'feat', updatedAt: '2026-12-09T11:00:00Z' };
function runner(state = null) {
  const r = { views: 0 };
  r.fn = async (cmd, args) => {
    if (cmd !== 'gh') return { ok: false, error: 'unexpected ' + cmd };
    if (args[0] === 'pr' && args[1] === 'view') { r.views += 1; return { ok: true, stdout: JSON.stringify(state ? { ...prJson, state, reviewDecision: null } : prJson) }; }
    if (args[0] === 'api') return { ok: true, stdout: JSON.stringify({ data: { repository: { pullRequest: { isInMergeQueue: false, mergeQueueEntry: null, reviewThreads: { nodes: [] } } } } }) };
    return { ok: false, error: 'unexpected gh ' + args.join(' ') };
  };
  return r;
}
const post = (port, path, body, headers = {}) => fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${port}`, 'x-board-request': '1', ...headers }, body: JSON.stringify(body) });

test('the repo-event endpoint refetches that branch\'s PR and writes its stage change; the Refresh button reconciles', async () => {
  const { dir, streams, sessions, dbFile } = fixture();
  const db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  importBranches(db, [{ repo: 'o/r', branch: 'feat', effort: 'other', stage: 'review', pr: { number: 5, state: 'OPEN' }, next: { action: 'review', who: 'me' }, ownership: {} }]);
  db.close();
  const run = runner();
  const board = await startBoard({ port: 0, dir, streamsDir: streams, sessions, store: 'sqlite', db: dbFile, noBuild: true, noDerive: true, noScribe: true, notificationsToken: 'tok', runner: run.fn });
  try {
    // the same Origin + X-Board-Request gate as every state-changing call
    const refused = await fetch(`http://127.0.0.1:${board.port}/api/repo-event`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ repo: 'o/r', branch: 'feat' }) });
    assert.equal(refused.status, 403);
    const unknown = await post(board.port, '/api/repo-event', { repo: 'o/r', branch: 'nope' });
    assert.equal(unknown.status, 404);
    const r = await post(board.port, '/api/repo-event', { repo: 'o/r', branch: 'feat' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).pr, 5);
    assert.equal(run.views, 1, 'exactly one targeted refetch');
    // the Refresh button path: POST /api/refresh is one reconcile and reports when it finished
    const refreshed = await post(board.port, '/api/refresh', {});
    assert.equal(refreshed.status, 202);
    const at = (await refreshed.json()).at;
    assert.ok(at);
    const state = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
    assert.equal(state.live.sync.reconcileAt, at, 'board health has the last full reconcile time');
  } finally { await board.close(); }
  const after = openDb(dbFile);
  assert.equal(after.prepare('SELECT stage FROM branches WHERE repo = ? AND branch = ?').get('o/r', 'feat').stage, 'approved');
  assert.equal(after.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'branch_stage'").get().n, 1, 'one stage change, one event');
  after.close();
});

test('the queue is checked against live PR state every time it is built: a stale ledger row for a merged PR drops out', async () => {
  const { dir, streams, sessions, dbFile } = fixture();
  const db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  const thread = { number: 5, state: 'OPEN', url: 'https://github.com/o/r/pull/5', unresolved_threads: 1, threads: [{ author: 'a', text: 'why?' }] };
  // two ledger rows for one PR: the one a refetch finds by branch is updated; the other (an alias row) lags
  importBranches(db, [
    { repo: 'o/r', branch: 'feat', effort: 'other', stage: 'review', pr: thread, next: { action: 'review', who: 'me' }, ownership: {} },
    { repo: 'alias', branch: 'feat-copy', effort: 'other', stage: 'review', pr: thread, next: { action: 'review', who: 'me' }, ownership: {} },
  ]);
  db.close();
  const board = await startBoard({ port: 0, dir, streamsDir: streams, sessions, store: 'sqlite', db: dbFile, noBuild: true, noDerive: true, noScribe: true, notificationsToken: 'tok', runner: runner('MERGED').fn });
  try {
    const q = async () => (await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json());
    const before = await q();
    assert.equal(before.queue.filter(r => /review thread/.test(r.title)).length, 2, 'both ledger rows queue before the live state is known');
    assert.equal(before.queueCheck.unchecked, 2);
    assert.equal((await post(board.port, '/api/repo-event', { repo: 'o/r', branch: 'feat' })).status, 200);
    const after = await q();
    assert.equal(after.queue.filter(r => /review thread/.test(r.title)).length, 0, 'live state says merged: neither row is queued');
    assert.equal(after.queueCheck.dropped.length >= 1, true);
  } finally { await board.close(); }
});

test('the repo-event endpoint finds a PR for a ledger row that names its repo by an alias, through the PR url', async () => {
  const { dir, streams, sessions, dbFile } = fixture();
  const db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  importBranches(db, [{ repo: 'alias', branch: 'feat', effort: 'other', stage: 'review', pr: { number: 8, state: 'OPEN', url: 'https://github.com/o/r/pull/8' }, next: { action: 'review', who: 'me' }, ownership: {} }]);
  db.close();
  const board = await startBoard({ port: 0, dir, streamsDir: streams, sessions, store: 'sqlite', db: dbFile, noBuild: true, noDerive: true, noScribe: true, notificationsToken: 'tok', runner: runner().fn });
  try {
    const r = await post(board.port, '/api/repo-event', { repo: 'o/r', branch: 'feat' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).pr, 8);
  } finally { await board.close(); }
  const after = openDb(dbFile);
  assert.equal(after.prepare('SELECT stage FROM branches').get().stage, 'approved', 'the alias row was updated, not a new row');
  assert.equal(after.prepare('SELECT COUNT(*) AS n FROM branches').get().n, 1);
  after.close();
});

test('a queue row whose PR cannot be checked carries as-of time, the ledger\'s last update', async () => {
  const { dir, streams, sessions, dbFile } = fixture();
  const db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: streams, sessionsDir: sessions });
  importBranches(db, [{ repo: 'alias', branch: 'quiet-1', effort: 'other', stage: 'quiet', pr: null, next: { action: 'keep or drop', who: 'me', batch: 'quiet' }, ownership: {} }]);
  db.close();
  const board = await startBoard({ port: 0, dir, streamsDir: streams, sessions, store: 'sqlite', db: dbFile, noBuild: true, noDerive: true, noScribe: true, runner: runner().fn });
  try {
    const st = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
    const row = st.queue.find(r => /quiet branch/.test(r.title));
    assert.ok(row, 'the quiet batch is queued');
    assert.match(row.asOf, /^\d{4}-\d{2}-\d{2}T/);
  } finally { await board.close(); }
});

test('install-hooks writes an executable pre-push hook for the repo\'s origin and refuses a foreign hook', () => {
  assert.equal(repoNameFromRemote('git@github.com:o/r.git'), 'o/r');
  assert.equal(repoNameFromRemote('https://github.com/o/r.git'), 'o/r');
  assert.equal(repoNameFromRemote('nonsense'), null);
  const dir = mkdtempSync(join(tmpdir(), 'board-hook-'));
  execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'git@github.com:o/r.git']);
  const r = installHook(dir, { board: 'http://127.0.0.1:4177' });
  assert.equal(r.repo, 'o/r');
  const file = join(dir, '.git', 'hooks', 'pre-push');
  const text = readFileSync(file, 'utf8');
  assert.match(text, /api\/repo-event/); assert.match(text, /x-board-request: 1/); assert.match(text, /origin: \$board/);
  assert.match(text, /repo='o\/r'/);
  assert.ok(statSync(file).mode & 0o111, 'the hook is executable');
  writeFileSync(file, '#!/bin/sh\necho mine\n');
  assert.match(installHook(dir).error, /not overwriting/);
  assert.equal(readFileSync(file, 'utf8'), '#!/bin/sh\necho mine\n', 'a foreign hook is left alone');
  assert.ok(!readFileSync(file, 'utf8').includes(MARK));
});
