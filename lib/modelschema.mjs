// The board model's tables and columns (efforts with a lifecycle state, items with a kind, the keys search looks up, tags and related links,
// the roll-up cache, and the audit columns on events). migrate() in lib/db.mjs calls this; every statement is safe to run again and nothing is
// removed or rewritten (the one exception is widenIdeaStatuses, which rebuilds the ideas table once, after a backup), so an older build opens the same
// file and ignores what it does not know.

import { dirname, join } from 'node:path';
import { backupDb } from './backup.mjs';

export const EFFORT_STATES = ['open', 'parked', 'done', 'archived', 'merged'];
export const ITEM_KINDS = ['worker', 'pr', 'decision', 'ticket', 'todo', 'question'];
export const KEY_KINDS = ['pr', 'ticket', 'branch', 'folder', 'terminal', 'run'];
export const ACTOR_KINDS = ['human', 'agent', 'rule', 'board'];
export const LINK_KINDS = ['related'];
// An idea is an item kind to callers (add_item kind idea) but lives in its own table: the item_kind CHECK on `tasks` is baked into existing databases and
// SQLite cannot change it, and an idea must stay out of the columns, the roll-up and the "needs a next step" count anyway.
// accepted, proceeding and researching are the active ones: the effort drawer lists them with In Progress, not under Upcoming ideas. archived leaves the drawer.
export const IDEA_STATUSES = ['potential', 'evaluating', 'evaluated', 'accepted', 'dropped', 'proceeding', 'researching', 'archived'];
export const ACTIVE_IDEA_STATUSES = ['accepted', 'proceeding', 'researching'];

const list = a => a.map(x => `'${x}'`).join(', ');
const cols = (db, table) => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));

// ALTER TABLE only when the column is missing (the same style as the other migrations in db.mjs).
function addColumns(db, table, defs) {
  const have = cols(db, table);
  for (const [name, ddl] of defs) if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`);
}

export function migrateModel(db) {
  // Efforts: a lifecycle state that only the human changes (park, close, archive), and a pointer from a merged duplicate to its survivor.
  // There is no reopen: an archived effort stays archived and new work gets a new effort that points back through effort_links.
  addColumns(db, 'efforts', [
    ['state', `TEXT NOT NULL DEFAULT 'open' CHECK (state IN (${list(EFFORT_STATES)}))`],
    ['state_at', 'TEXT'], ['state_by', 'TEXT'], ['state_reason', 'TEXT'],
    ['merged_into', 'TEXT REFERENCES efforts(id)'],
    ['updated_at', 'TEXT'],
    // Organize page: the area a person chose (an id from organize/draft-areas.json; NOT `area`, which is the login org) and the day a quiet effort
    // is kept until ("Keep"). Both empty until a person sets them.
    ['organize_area', 'TEXT'], ['quiet_until', 'TEXT'],
  ]);
  // Items (tasks rows): a kind, a merge link, a hand "done", and when a worker ended. Facts (a merged PR, an answered decision) stay derived.
  addColumns(db, 'tasks', [
    ['item_kind', `TEXT CHECK (item_kind IN (${list(ITEM_KINDS)}))`],
    ['merged_into', 'TEXT REFERENCES tasks(id)'], ['merged_at', 'TEXT'], ['merged_by', 'TEXT'],
    ['done_at', 'TEXT'], ['done_by', 'TEXT'], ['ended_at', 'TEXT'],
  ]);
  // The audit trail lives in the one event ledger: which operation, who (a person, an agent, a rule, the board) and why.
  addColumns(db, 'events', [['op', 'TEXT'], ['actor_kind', `TEXT CHECK (actor_kind IN (${list(ACTOR_KINDS)}))`], ['reason', 'TEXT']]);

  db.exec(`
    -- What search looks up. One item may carry many keys; one key may sit on items of different efforts (a ticket can span several cards on purpose).
    --   pr: 'owner/repo#n' lowercased; ticket: 'DLT-3511'; branch: as git names it; folder: '2026-12-10/chat-organization-r10' and 'base:chat-organization';
    --   terminal: 't2h9' (worker items only); run: 'r-1a2b3c4d'.
    CREATE TABLE IF NOT EXISTS item_keys (
      kind TEXT NOT NULL CHECK (kind IN (${list(KEY_KINDS)})),
      key TEXT NOT NULL,
      item_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      added_at TEXT NOT NULL, added_by TEXT,
      PRIMARY KEY (kind, key, item_id)
    );
    CREATE INDEX IF NOT EXISTS item_keys_item ON item_keys(item_id);

    -- Free-form labels on an effort, used to filter and group (for example 'dialtone' over two efforts that each have sub-efforts).
    CREATE TABLE IF NOT EXISTS effort_tags (
      effort TEXT NOT NULL REFERENCES efforts(id) ON DELETE CASCADE, tag TEXT NOT NULL, PRIMARY KEY (effort, tag)
    );
    CREATE INDEX IF NOT EXISTS effort_tags_tag ON effort_tags(tag);

    -- Related efforts, many to many. A pair is stored once with a < b, so a link reads the same from either end. This is how a new effort
    -- points back at the archived ones it picks up from; a merge moves the links of the retired effort onto the survivor.
    CREATE TABLE IF NOT EXISTS effort_links (
      a TEXT NOT NULL REFERENCES efforts(id) ON DELETE CASCADE, b TEXT NOT NULL REFERENCES efforts(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN (${list(LINK_KINDS)})), at TEXT, by TEXT,
      PRIMARY KEY (a, b, kind), CHECK (a < b)
    );
    CREATE INDEX IF NOT EXISTS effort_links_b ON effort_links(b);

    -- The roll-up cache, like card_cols: the column each effort card sits in and why (written from commit 6; empty before).
    CREATE TABLE IF NOT EXISTS effort_cols (
      effort_id TEXT PRIMARY KEY REFERENCES efforts(id) ON DELETE CASCADE,
      col TEXT NOT NULL, since TEXT NOT NULL, driver_item_id TEXT, counts TEXT NOT NULL DEFAULT '{}'
    );

    -- Ideas on an effort: a person's (or an agent's) free-text idea, the chief's write-up of how it could be done, and where it stands.
    -- message_id is the inbox record that asked the chief to evaluate it (the drawer reads its delivery from there).
    CREATE TABLE IF NOT EXISTS ideas (
      id TEXT PRIMARY KEY,
      effort_id TEXT NOT NULL REFERENCES efforts(id) ON DELETE CASCADE,
      title TEXT NOT NULL, note TEXT,
      status TEXT NOT NULL DEFAULT 'potential' CHECK (status IN (${list(IDEA_STATUSES)})),
      evaluation TEXT, evaluated_at TEXT, evaluated_by TEXT,
      message_id TEXT,
      created_at TEXT NOT NULL, created_by TEXT, status_at TEXT, status_by TEXT
    );
    CREATE INDEX IF NOT EXISTS ideas_effort ON ideas(effort_id);

    CREATE INDEX IF NOT EXISTS efforts_state ON efforts(state);
    CREATE INDEX IF NOT EXISTS efforts_merged ON efforts(merged_into) WHERE merged_into IS NOT NULL;
    CREATE INDEX IF NOT EXISTS tasks_merged ON tasks(merged_into) WHERE merged_into IS NOT NULL;
    CREATE INDEX IF NOT EXISTS tasks_effort_kind ON tasks(effort_id, item_kind);
    CREATE INDEX IF NOT EXISTS events_op ON events(op) WHERE op IS NOT NULL;
  `);

  widenIdeaStatuses(db);

  // Settings (rows in meta). Only the one that exists in this build: how a person reaches the controls.
  db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('board.controls', 'menu+command')").run();
}

// The ideas.status CHECK is baked into a table made before proceeding, researching and archived existed, and SQLite cannot change a CHECK. When the stored
// table does not allow the full list, copy the file first (a file store only), then rebuild the table with the wider list and copy every row, in one
// transaction. Row count is checked before commit. A table that already allows the list is left alone, so this runs once.
export function widenIdeaStatuses(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'ideas'").get();
  if (!row || IDEA_STATUSES.every(s => row.sql.includes(`'${s}'`))) return { migrated: false };
  let backup = null;
  const file = db.prepare('PRAGMA database_list').all().find(r => r.name === 'main');
  if (file && file.file) backup = backupDb(file.file, join(dirname(file.file), 'backups'));
  const before = db.prepare('SELECT COUNT(*) AS n FROM ideas').get().n;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(`
      CREATE TABLE ideas_wide (
        id TEXT PRIMARY KEY,
        effort_id TEXT NOT NULL REFERENCES efforts(id) ON DELETE CASCADE,
        title TEXT NOT NULL, note TEXT,
        status TEXT NOT NULL DEFAULT 'potential' CHECK (status IN (${list(IDEA_STATUSES)})),
        evaluation TEXT, evaluated_at TEXT, evaluated_by TEXT,
        message_id TEXT,
        created_at TEXT NOT NULL, created_by TEXT, status_at TEXT, status_by TEXT
      );
      INSERT INTO ideas_wide (id, effort_id, title, note, status, evaluation, evaluated_at, evaluated_by, message_id, created_at, created_by, status_at, status_by)
        SELECT id, effort_id, title, note, status, evaluation, evaluated_at, evaluated_by, message_id, created_at, created_by, status_at, status_by FROM ideas;
      DROP TABLE ideas;
      ALTER TABLE ideas_wide RENAME TO ideas;
      CREATE INDEX IF NOT EXISTS ideas_effort ON ideas(effort_id);
    `);
    const after = db.prepare('SELECT COUNT(*) AS n FROM ideas').get().n;
    if (after !== before) throw new Error(`the ideas rebuild changed the number of ideas (${before} to ${after}); rolled back`);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* already rolled back */ } throw e; }
  return { migrated: true, backup, ideas: before };
}
