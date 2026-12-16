import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';
import { codeFor } from '../lib/cardcodes.mjs';
import { putDocument, getDocument, updateDocument, appendDocument, listDocuments, searchDocuments } from '../lib/documents.mjs';
import { startBoard } from '../server.mjs';

const DOC_CLI = fileURLToPath(new URL('../bin/doc.mjs', import.meta.url));

test('a document is never overwritten: an update keeps the old row, and the database refuses a rewrite', () => {
  const db = openDb(':memory:');
  const { id } = putDocument(db, { kind: 'brief', title: 'Plan', body: 'first draft' });
  const up = updateDocument(db, id, { body: 'second draft' });
  assert.equal(up.changed, true);
  assert.notEqual(up.id, id);
  assert.equal(getDocument(db, id).body, 'first draft', 'the old text is still there');
  assert.equal(getDocument(db, id).supersededBy, up.id);
  assert.equal(getDocument(db, up.id).supersedes, id);
  assert.deepEqual(listDocuments(db).map(d => d.id), [up.id], 'a list shows the current version only');
  assert.equal(appendDocument(db, id, 'a note').ok, true, 'an old id appends to the current version, never forks');
  assert.throws(() => db.prepare('UPDATE documents SET body = ? WHERE id = ?').run('x', id), /never overwritten/);
  db.close();
});

test('search finds a word in the body and a word in the title, with a snippet', () => {
  const db = openDb(':memory:');
  putDocument(db, { kind: 'report', title: 'Gerbil census', body: 'The sidebar flickers on resize.' });
  putDocument(db, { kind: 'note', title: 'Unrelated', body: 'nothing here' });
  const inBody = searchDocuments(db, 'flickers'), inTitle = searchDocuments(db, 'gerbil');
  assert.equal(inBody.length, 1);
  assert.match(inBody[0].snippet, /\[flickers\]/);
  assert.equal(inTitle.length, 1);
  assert.equal(inTitle[0].title, 'Gerbil census');
  db.close();
});

test('the CLI works with the server stopped and from another folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-doc-cli-'));
  openDb(join(dir, 'board.db')).close();
  const file = join(dir, 'in.md');
  writeFileSync(file, 'brief text about gerbils');
  const run = args => execFileSync(process.execPath, [DOC_CLI, ...args], { cwd: tmpdir(), env: { ...process.env, BOARD_DB: join(dir, 'board.db'), BOARD_DIR: dir }, encoding: 'utf8' }).trim();
  const id = run(['put', '--kind', 'brief', '--title', 'CLI doc', file]);
  assert.match(id, /^\d+$/);
  assert.match(run(['get', id]), /gerbils/);
  assert.match(run(['search', 'gerbils']), new RegExp(`^1 document\\n${id} `));
});

test('a document attached to a card shows in that card\'s list, by id or by short code', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-doc-page-'));
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [], cards: [] }));
  const dbFile = join(dir, 'board.db'), db = openDb(dbFile);
  putDocument(db, { kind: 'report', title: 'On the card', body: 'body', card: 'card-a' });
  putDocument(db, { kind: 'report', title: 'On another card', body: 'body', card: 'card-b' });
  const code = codeFor(db, 'card-a');
  db.close();
  const board = await startBoard({ port: 0, noBuild: true, noDerive: true, noScribe: true, dir, store: 'sqlite', db: dbFile, sessions: join(dir, 'sessions') });
  try {
    for (const ref of ['card-a', code]) {
      const j = await (await fetch(`http://127.0.0.1:${board.port}/api/documents?card=${ref}`)).json();
      assert.deepEqual(j.documents.map(d => d.title), ['On the card']);
    }
  } finally { await board.close(); }
});
