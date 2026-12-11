// An online backup of the store before a bulk write: VACUUM INTO writes a consistent copy while the board keeps running (WAL included).
// The copy is checked before the caller goes on; a failed or empty backup throws, and the caller must stop.
import { existsSync, mkdirSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const stampOf = (now = new Date()) => now.toISOString().replace(/[-:.]/g, ''); // 20261211T185218123Z: to the millisecond, so two runs never share a name

// The copy must exist, hold bytes and open as a database with tables.
export function verifyBackup(file) {
  if (!existsSync(file) || statSync(file).size === 0) throw new Error(`the backup at ${file} is missing or empty`);
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    if (!db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'").get().n) throw new Error('it has no tables');
  } catch (e) {
    throw new Error(`the backup at ${file} does not open as a board store: ${e.message}`);
  } finally { if (db) db.close(); }
}

// -> the path of the backup, board-<UTC timestamp>.db inside `dir`.
export function backupDb(dbFile, dir, now = new Date()) {
  const file = join(dir, `board-${stampOf(now)}.db`);
  mkdirSync(dir, { recursive: true });
  if (existsSync(file)) throw new Error(`a backup already exists at ${file}`);
  const src = new DatabaseSync(dbFile, { readOnly: true });
  try { src.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`); } finally { src.close(); }
  try { verifyBackup(file); } catch (e) { try { unlinkSync(file); } catch { /* nothing to remove */ } throw e; }
  return file;
}
