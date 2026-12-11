import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { dbCards } from '../lib/dbsource.mjs';
import { scanDecisions } from '../lib/decisions.mjs';
import { MAX_SNAPSHOT_BYTES } from '../lib/plansnapshot.mjs';

function setup(linkPath, extra = {}) {
  const root = mkdtempSync(join(tmpdir(), 'board-plan-'));
  const sessions = join(root, 'sessions'), dir = join(sessions, '2026-12-10', 'decisions', 'plan-card');
  mkdirSync(dir, { recursive: true });
  const dj = { version: 1, title: 'T', summary: 'S', decisions: [{ id: 'q', title: 'Q', question: 'Which?', type: 'choice', status: 'open', options: [{ id: 'a', label: 'A' }] }],
    blocks: [{ id: 'p', type: 'link', label: 'The plan', path: linkPath(root) }], ...extra };
  writeFileSync(join(dir, 'decisions.json'), JSON.stringify(dj));
  return { root, sessions, roots: [root], db: openDb(join(root, 'board.db')) };
}
const sync = s => { importBoard(s.db, { dir: s.root, sessionsDir: s.sessions, prune: true, docs: false, roots: s.roots }); return dbCards(s.db, 'decision')[0].decision.blocks[0]; };

test('a plan file is copied into the stored card and stays after the file is deleted', () => {
  const s = setup(r => join(r, 'plan.md'));
  writeFileSync(join(s.root, 'plan.md'), '# Plan\n\nDo the thing.');
  const first = sync(s);
  assert.equal(first.snapshot.text, '# Plan\n\nDo the thing.');
  assert.equal(first.snapshotNote, undefined);
  rmSync(join(s.root, 'plan.md'));
  const later = sync(s);
  assert.equal(later.snapshot.text, '# Plan\n\nDo the thing.');
  assert.equal(later.snapshot.at, first.snapshot.at, 'an unchanged plan keeps its copy time');
});

test('a plan missing from the start has no snapshot and says why', () => {
  const s = setup(r => join(r, 'gone.md'));
  const b = sync(s);
  assert.equal(b.snapshot, undefined);
  assert.equal(b.snapshotNote, 'file not found');
  assert.equal(b.path.endsWith('gone.md'), true, 'the path is still there for the fallback display');
});

test('while the file exists an edit replaces the copy', () => {
  const s = setup(r => join(r, 'plan.md'));
  writeFileSync(join(s.root, 'plan.md'), 'v1');
  sync(s);
  writeFileSync(join(s.root, 'plan.md'), 'v2');
  assert.equal(sync(s).snapshot.text, 'v2');
});

test('files outside the allowed folders and non-text files are never copied', () => {
  const outside = mkdtempSync(join(tmpdir(), 'board-out-'));
  writeFileSync(join(outside, 'secret.md'), 'nope');
  const s = setup(() => join(outside, 'secret.md'));
  assert.equal(sync(s).snapshotNote, 'outside the notes folder and the board repo');
  const t = setup(r => join(r, 'pic.md'));
  writeFileSync(join(t.root, 'pic.md'), Buffer.from([0x89, 0x50, 0, 0x47]));
  assert.equal(sync(t).snapshotNote, 'not a text file');
});

test('a plan over the cap is cut and marked truncated', () => {
  const s = setup(r => join(r, 'big.md'));
  writeFileSync(join(s.root, 'big.md'), 'x'.repeat(MAX_SNAPSHOT_BYTES + 10));
  const b = sync(s);
  assert.equal(b.snapshot.truncated, true);
  assert.equal(b.snapshot.text.length, MAX_SNAPSHOT_BYTES);
});

test('without the store the previous scan supplies the kept copy', () => {
  const s = setup(r => join(r, 'plan.md'));
  writeFileSync(join(s.root, 'plan.md'), 'kept');
  const a = scanDecisions(s.sessions, { roots: s.roots }).cards;
  rmSync(join(s.root, 'plan.md'));
  const b = scanDecisions(s.sessions, { roots: s.roots, prior: id => a.find(c => c.id === id) }).cards[0];
  assert.equal(b.decision.blocks[0].snapshot.text, 'kept');
});
