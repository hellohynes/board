// The reports index (lib/reports.mjs): one row per report card, and a full-text index over title and body. Safe to run again.
export function migrateReports(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS reports (
      task_id TEXT PRIMARY KEY, effort_id TEXT NOT NULL, title TEXT NOT NULL, verdict TEXT NOT NULL, body TEXT NOT NULL, at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS reports_effort ON reports(effort_id);
    CREATE VIRTUAL TABLE IF NOT EXISTS reports_fts USING fts5(title, body, content='reports', content_rowid='rowid');
    CREATE TRIGGER IF NOT EXISTS reports_ai AFTER INSERT ON reports BEGIN
      INSERT INTO reports_fts(rowid, title, body) VALUES (new.rowid, new.title, new.body);
    END;
    CREATE TRIGGER IF NOT EXISTS reports_ad AFTER DELETE ON reports BEGIN
      INSERT INTO reports_fts(reports_fts, rowid, title, body) VALUES ('delete', old.rowid, old.title, old.body);
    END;
  `);
}
