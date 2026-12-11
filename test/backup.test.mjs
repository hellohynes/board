import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupDb, verifyBackup } from '../lib/backup.mjs';
import { openDb } from '../lib/db.mjs';

test('an online backup holds rows still in the write-ahead log, and is named by the UTC time', () => {
  const dir = mkdtempSync(join(tmpdir(), 'backup-')), file = join(dir, 'board.db');
  const db = openDb(file);
  db.prepare("INSERT INTO streams (id, name) VALUES ('s', 'S')").run(); // sits in the WAL while the connection is open
  const copy = backupDb(file, join(dir, 'backups'), new Date('2026-12-11T18:04:31.816Z'));
  assert.equal(copy, join(dir, 'backups', 'board-20261211T180431816Z.db'));
  const back = openDb(copy);
  assert.equal(back.prepare("SELECT name FROM streams WHERE id = 's'").get().name, 'S');
  back.close(); db.close();
});

test('an empty or broken backup is refused, and a name that is taken is never overwritten', () => {
  const dir = mkdtempSync(join(tmpdir(), 'backup-')), empty = join(dir, 'empty.db'), junk = join(dir, 'junk.db');
  writeFileSync(empty, '');
  writeFileSync(junk, 'not a database at all, but not empty either');
  assert.throws(() => verifyBackup(empty), /missing or empty/);
  assert.throws(() => verifyBackup(junk), /does not open as a board store/);
  const file = join(dir, 'board.db'); openDb(file).close();
  const at = new Date('2026-12-11T18:04:31.816Z');
  backupDb(file, join(dir, 'b'), at);
  assert.throws(() => backupDb(file, join(dir, 'b'), at), /already exists/);
});
