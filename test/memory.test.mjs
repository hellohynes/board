import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importMemory, parseMemoryNote } from '../lib/memoryimport.mjs';

const NOTE = (title, project, body) => `# ${title}\n_${project} · 2026-12-01 · user message_\n\n${body}\n`;
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-memory-'));
  for (const d of ['preferences', 'learnings', 'decisions', 'projects', 'streams']) mkdirSync(join(dir, d));
  writeFileSync(join(dir, 'preferences', 'a.md'), NOTE('Ask before big work', 'all', 'Say what it costs first.'));
  writeFileSync(join(dir, 'learnings', 'b.md'), NOTE('FTS5 first', 'design', 'Search the log with FTS5 before embeddings.'));
  writeFileSync(join(dir, 'preferences', 'ignore.txt'), 'not markdown');
  writeFileSync(join(dir, 'preferences.md'), '- index line, not a note\n');
  writeFileSync(join(dir, 'streams', 's.md'), '---\ntype: stream\n---\n');
  return dir;
}

test('parse: title, project and body, with the metadata line taken out', () => {
  const n = parseMemoryNote(NOTE('A title', 'all', 'The body.'));
  assert.equal(n.title, 'A title'); assert.equal(n.project, 'all');
  assert.match(n.body, /^# A title\n\nThe body\./);
});

test('import: one row per note, index files and other kinds skipped, a second run adds nothing', () => {
  const dir = fixture(), db = openDb(':memory:');
  const first = importMemory(db, dir);
  assert.deepEqual(first, { files: 2, added: 2, superseded: 0, unchanged: 0 });
  const rows = db.prepare('SELECT kind, scope, tags, source, status FROM memory ORDER BY id').all();
  assert.deepEqual(rows.map(r => [r.kind, r.scope, r.tags, r.source]), [['preference', 'global', 'preference', 'preferences/a.md'], ['learning', 'project', 'learning,design', 'learnings/b.md']]);
  assert.deepEqual(importMemory(db, dir), { files: 2, added: 0, superseded: 0, unchanged: 2 });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memory').get().n, 2);
});

test('import: a changed note supersedes the old row, which stays findable as history', () => {
  const dir = fixture(), db = openDb(':memory:');
  importMemory(db, dir);
  writeFileSync(join(dir, 'preferences', 'a.md'), NOTE('Ask before big work', 'all', 'Say what it costs first, in time and size.'));
  const r = importMemory(db, dir);
  assert.equal(r.superseded, 1);
  const rows = db.prepare('SELECT id, text, status, superseded_by, valid_to FROM memory WHERE source = ? ORDER BY id').all('preferences/a.md');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].status, 'superseded'); assert.equal(rows[0].superseded_by, rows[1].id); assert.ok(rows[0].valid_to);
  assert.equal(rows[1].status, 'active'); assert.match(rows[1].text, /time and size/);
});
