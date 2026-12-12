// The tables of board-started agents (step 5b); migrate() in lib/db.mjs calls this and every statement is safe to run again.
//  - agent_runs: one row per process the board started. The task text itself is a file in the run folder (<board>/runs/<id>/task.txt), never a column.
//    A wake of a finished run is a NEW row (parent_run names the one it resumed) with the SAME session_id, so each process keeps its own logs and exit file.
//  - run_blocks: one row per permission a run asked for and did not have (key = lib/runperms.mjs blockKey), counted per key across runs;
//  - block_rules: the keys the board has already raised a "propose a settings rule" decision for (one per key, never twice);
//  - efforts.area: 'ada' | 'dialpad', a label derived from the repo a worker runs in. It is never the source of a login.
export function migrateRuns(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_runs (
      id TEXT PRIMARY KEY, effort_id TEXT, profile TEXT NOT NULL, summary TEXT, task_file TEXT, cwd TEXT NOT NULL, session_id TEXT NOT NULL, pid INTEGER,
      status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'finished', 'failed', 'stopped', 'blocked')),
      exit_code INTEGER, spawned_by TEXT, login TEXT, ticket TEXT, parent_run TEXT, started_at TEXT NOT NULL, ended_at TEXT, run_dir TEXT NOT NULL, note TEXT, result TEXT, blocked_card TEXT
    );
    CREATE INDEX IF NOT EXISTS agent_runs_status ON agent_runs(status);
    CREATE INDEX IF NOT EXISTS agent_runs_session ON agent_runs(session_id);
    CREATE INDEX IF NOT EXISTS agent_runs_effort ON agent_runs(effort_id);
    CREATE TABLE IF NOT EXISTS run_blocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, effort_id TEXT, key TEXT NOT NULL, tool TEXT, input TEXT, login TEXT, at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS run_blocks_key ON run_blocks(key);
    CREATE TABLE IF NOT EXISTS block_rules (key TEXT PRIMARY KEY, card_id TEXT, raised_at TEXT NOT NULL);
  `);
  // The identity of the process behind pid (start time and command line, lib/procid.mjs), so a reused pid is never signalled.
  const runCols = new Set(db.prepare('PRAGMA table_info(agent_runs)').all().map(c => c.name));
  for (const col of ['pid_start', 'pid_command']) if (!runCols.has(col)) db.exec(`ALTER TABLE agent_runs ADD COLUMN ${col} TEXT`);
  if (!db.prepare('PRAGMA table_info(efforts)').all().some(c => c.name === 'area')) db.exec('ALTER TABLE efforts ADD COLUMN area TEXT');
}
