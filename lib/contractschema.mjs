// The tables the agent contract adds (migrate() in lib/db.mjs calls this; every statement is safe to run again):
//  - mcp_calls: the call log (lib/calllog.mjs);
//  - effort_worktrees: the worktree a start_effort call reported for an effort. Today it only records the reported fact; finish removes the
//    link when it removes the worktree, and the sweeper (a later step) will verify the rest;
//  - inbox.read_at: when check_inbox (or the Stop hook) handed a message to its reader;
//  - inbox.nudged_at: when the board sent the one-line hc nudge for an unread message (at most once per message);
//  - inbox_unread: the partial index the Stop hook's one query runs on.
export function migrateContract(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mcp_calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, tool TEXT NOT NULL, source TEXT NOT NULL,
      role TEXT, terminal TEXT, session TEXT, args TEXT, ok INTEGER NOT NULL, error TEXT
    );
    CREATE INDEX IF NOT EXISTS mcp_calls_tool ON mcp_calls(tool, at);
    CREATE TABLE IF NOT EXISTS effort_worktrees (
      effort_id TEXT NOT NULL REFERENCES efforts(id), path TEXT NOT NULL, branch TEXT, terminal TEXT, created_at TEXT NOT NULL,
      PRIMARY KEY (effort_id, path)
    );
  `);
  if (!db.prepare('PRAGMA table_info(inbox)').all().some(c => c.name === 'read_at')) db.exec('ALTER TABLE inbox ADD COLUMN read_at TEXT');
  if (!db.prepare('PRAGMA table_info(inbox)').all().some(c => c.name === 'nudged_at')) db.exec('ALTER TABLE inbox ADD COLUMN nudged_at TEXT');
  db.exec("CREATE INDEX IF NOT EXISTS inbox_unread ON inbox(role, at) WHERE kind = 'message' AND read_at IS NULL");
}
