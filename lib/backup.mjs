// An online backup of the store before a bulk write: VACUUM INTO writes a consistent copy while the board keeps running (WAL included).
// The copy is checked before the caller goes on; a failed or empty backup throws, and the caller must stop.
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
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

// ---- the routine: the server takes a copy daily, a bulk operation takes one first, and old copies are rotated away ----
// Only the board's own names are ever rotated: board-<UTC stamp>.db, what backupDb writes. A copy named by hand (board-pre-ideas-....db) is never touched.
const AUTO_NAME = /^board-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(\d{3})Z\.db$/;
const DAY_MS = 24 * 3600e3;
export const KEEP_DAYS = 14, KEEP_LAST = 3;

// The board's own backups in `dir`, newest first: [{ name, file, at: Date }].
export function listBackups(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    const m = AUTO_NAME.exec(name); if (!m) continue;
    out.push({ name, file: join(dir, name), at: new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z`) });
  }
  return out.sort((a, b) => b.at - a.at);
}

// Deletes the board's own backups older than keepDays, except the newest keepLast whatever their age. -> the names removed.
export function rotateBackups(dir, { now = new Date(), keepDays = KEEP_DAYS, keepLast = KEEP_LAST } = {}) {
  const removed = [];
  for (const b of listBackups(dir).slice(keepLast)) {
    if (now - b.at <= keepDays * DAY_MS) continue;
    try { unlinkSync(b.file); removed.push(b.name); } catch { /* already gone */ }
  }
  return removed;
}

// A copy unless one newer than minAgeMs already exists (a daily copy needs 23 h; a series of bulk operations shares the first one's copy), then rotation.
// -> { file, removed } for a copy taken, { skipped: true, newest } for one that is recent enough. A failed copy throws (the caller must stop).
export function backupIfDue(dbFile, dir, { now = new Date(), minAgeMs = 23 * 3600e3 } = {}) {
  const [newest] = listBackups(dir);
  if (newest && now - newest.at < minAgeMs) return { skipped: true, newest: newest.file };
  const file = backupDb(dbFile, dir, now);
  return { file, removed: rotateBackups(dir, { now }) };
}

// The file behind an open connection ('' for an in-memory store).
export const dbFileOf = db => { const r = db.prepare('PRAGMA database_list').all().find(x => x.name === 'main'); return r && r.file ? r.file : ''; };
export const backupsDirOf = dbFile => join(dirname(dbFile), 'backups');
