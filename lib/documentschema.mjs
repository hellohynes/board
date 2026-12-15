// The documents table (lib/documents.mjs): briefs, reports, notes, handoffs and plans an agent writes, kept in the database instead of a Markdown file.
// A row is never rewritten: a changed title or body is a new row whose `supersedes` points at the old one, so the old text stays readable. A trigger
// enforces that, so no code path can overwrite a document by accident. The FTS5 index over title and body follows by trigger. Safe to run again.
export const DOC_KINDS = ['brief', 'report', 'note', 'handoff', 'plan', 'other'];

export function migrateDocuments(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK (kind IN (${DOC_KINDS.map(k => `'${k}'`).join(', ')})),
      title TEXT NOT NULL, body TEXT NOT NULL, day TEXT NOT NULL, stream TEXT, card_id TEXT, author TEXT,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, supersedes INTEGER REFERENCES documents(id)
    );
    CREATE INDEX IF NOT EXISTS documents_day ON documents(day);
    CREATE INDEX IF NOT EXISTS documents_card ON documents(card_id);
    CREATE INDEX IF NOT EXISTS documents_stream ON documents(stream);
    CREATE INDEX IF NOT EXISTS documents_supersedes ON documents(supersedes);
    CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(title, body, content='documents', content_rowid='id');
    CREATE TRIGGER IF NOT EXISTS documents_ai AFTER INSERT ON documents BEGIN
      INSERT INTO documents_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
    END;
    CREATE TRIGGER IF NOT EXISTS documents_ad AFTER DELETE ON documents BEGIN
      INSERT INTO documents_fts(documents_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
    END;
    CREATE TRIGGER IF NOT EXISTS documents_no_rewrite BEFORE UPDATE OF title, body ON documents BEGIN
      SELECT RAISE(ABORT, 'a document is never overwritten: write a new version that supersedes it');
    END;
  `);
}
