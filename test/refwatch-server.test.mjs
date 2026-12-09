import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { importBranches } from '../lib/branches.mjs';
import { startBoard } from '../server.mjs';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-refs-'));
  for (const d of ['cards', 'inbox', 'streams', 'sessions']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 'other', slug: 'other', group: 'Personal', name: 'Other' }], cards: [] }));
  const dbFile = join(dir, 'board.db');
  const db = openDb(dbFile);
  importBoard(db, { dir, streamsDir: join(dir, 'streams'), sessionsDir: join(dir, 'sessions') });
  importBranches(db, [{ repo: 'o/r', branch: 'feat', effort: 'other', stage: 'review', pr: { number: 5, state: 'OPEN' }, next: { action: 'review', who: 'me' }, ownership: {} }]);
  db.close();
  return { dir, dbFile };
}
const prJson = { state: 'OPEN', reviewDecision: 'APPROVED', url: 'u', title: 't', mergeable: 'MERGEABLE', isDraft: false, mergeStateStatus: 'CLEAN', statusCheckRollup: [{ conclusion: 'SUCCESS', status: 'COMPLETED' }], latestReviews: [], headRefName: 'feat', updatedAt: '2026-12-09T11:00:00Z' };
const ghRunner = (views) => async (cmd, args) => {
  if (args[0] === 'pr' && args[1] === 'view') { views.n += 1; return { ok: true, stdout: JSON.stringify(prJson) }; }
  if (args[0] === 'api') return { ok: true, stdout: JSON.stringify({ data: { repository: { pullRequest: { isInMergeQueue: false, mergeQueueEntry: null, reviewThreads: { nodes: [] } } } } }) };
  return { ok: false, error: 'unexpected ' + args.join(' ') };
};
const until = async (fn, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise(r => setTimeout(r, 25)); } return false; };
const base = ({ dir, dbFile }) => ({ port: 0, dir, streamsDir: join(dir, 'streams'), sessions: join(dir, 'sessions'), store: 'sqlite', db: dbFile, noBuild: true, noDerive: true, noScribe: true, notificationsToken: 'tok' });

test('the ref watcher is off in a noDerive server: health has no refs source', async () => {
  const f = fixture();
  const board = await startBoard({ ...base(f), runner: ghRunner({ n: 0 }) });
  try {
    await new Promise(r => setTimeout(r, 100));
    const state = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
    assert.equal(state.live.sources.refs, undefined);
  } finally { await board.close(); }
});

test('a moved ref refetches that branch\'s PR once, a branch with no PR is quiet, and health carries sources.refs', async () => {
  const f = fixture();
  const views = { n: 0 };
  let sha = 'a'.repeat(40);
  const scans = { n: 0 };
  const run = async () => { scans.n += 1; return { ok: true, stdout: `refs/heads/feat ${sha}\nrefs/heads/other ${'b'.repeat(40)}\n` }; };
  const board = await startBoard({ ...base(f), runner: ghRunner(views), refWatch: { run, repos: () => [{ dir: '/fake', slug: 'o/r' }], intervalMs: 20 } });
  try {
    assert.ok(await until(() => scans.n >= 2), 'baseline then a quiet scan');
    assert.equal(views.n, 0, 'nothing moved, nothing refetched');
    sha = 'c'.repeat(40);
    assert.ok(await until(() => views.n >= 1), 'the moved branch is refetched');
    await new Promise(r => setTimeout(r, 120));
    assert.equal(views.n, 1, 'once');
    const state = await (await fetch(`http://127.0.0.1:${board.port}/api/state`)).json();
    const refs = state.live.sources.refs;
    assert.equal(refs.ok, true); assert.equal(refs.repos, 1); assert.equal(refs.error, null); assert.ok(refs.at);
  } finally { await board.close(); }
  const n = scans.n;
  await new Promise(r => setTimeout(r, 100));
  assert.equal(scans.n, n, 'close() stops the timer');
});
