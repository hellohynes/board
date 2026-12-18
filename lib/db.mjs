// The board's SQLite store: one file for streams, efforts, tasks, stages, events, decisions, replies, inbox, archive and attachments.
// Artifacts stay human-editable elsewhere (cards, streams); this is the queryable log and current state built from them.
// Node's own SQLite (node:sqlite) with FTS5, so there is no dependency to install.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { migrateAgents } from './agentschema.mjs';
import { migrateWorkerStatus } from './workerstatus.mjs';
import { migrateJobs } from './cleanup.mjs';
import { migrateContract } from './contractschema.mjs';
import { migrateRuns } from './runschema.mjs';
import { migrateReports } from './reportschema.mjs';
import { migrateModel } from './modelschema.mjs';
import { backfillItems } from './itemkeys.mjs';
import { migrateDocuments } from './documentschema.mjs';
import { OWN_SOURCES } from './dbsource.mjs';
import { ftsQuery } from './fts.mjs';
import { migratePrState } from './prstate.mjs';

export const SCHEMA_VERSION = 1;

// Whether the store is the board's source of truth: on when board.db exists next to the board,
// off with BOARD_STORE=files, on with BOARD_STORE=sqlite. Every writer reads the same answer.
export function storeIsSource(dir, env = process.env) {
  if (env.BOARD_STORE === 'files') return false;
  if (env.BOARD_STORE === 'sqlite') return true;
  return existsSync(join(dir, 'board.db'));
}

// The default stages. `kind` is the semantic label automation targets (a PR, a terminal, a decision); the name, order and color are free.
export const DEFAULT_STAGES = [
  { id: 'responding', name: 'Responding', kind: 'responding', sort: 10, color: 'ai' },
  { id: 'building', name: 'Working', kind: 'building', sort: 20, color: 'info' },
  { id: 'waiting', name: 'Waiting on you', kind: 'waiting', sort: 30, color: 'warning' },
  { id: 'blocked', name: 'Blocked', kind: 'blocked', sort: 40, color: 'critical' },
  { id: 'chief', name: 'With chief', kind: 'responding', sort: 50, color: 'magenta' },
  // Work built and checked on the agent's side but not pushed: waiting for you to look at it before it is pushed. A pushed PR moves the card on by the PR rules.
  { id: 'local-review', name: 'Local review', kind: 'review', sort: 55, color: 'brand' },
  { id: 'review', name: 'In review', kind: 'review', sort: 60, color: 'brand' },
  { id: 'needs', name: 'Needs changes', kind: 'needs', sort: 70, color: 'critical' },
  { id: 'ready', name: 'Ready to merge', kind: 'ready', sort: 80, color: 'positive' },
  { id: 'idle', name: 'Parked', kind: 'idle', sort: 90, color: 'bold' },
  { id: 'done', name: 'Done', kind: 'done', sort: 100, color: 'bold' },
];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS streams (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT, grp TEXT, description TEXT, next TEXT,
  lead_terminal TEXT, updated_at TEXT, source TEXT, data TEXT,
  area TEXT, tier TEXT, serves TEXT, window TEXT
);

-- An effort is the unit of work (id = its stream's id for a promoted stream). parent_id nests one level (a sub-effort). Name, area, tier and
-- window are still read through the stream join; the effort row and the card link (tasks.effort_id) are stored identity.
CREATE TABLE IF NOT EXISTS efforts (
  id TEXT PRIMARY KEY, stream_id TEXT REFERENCES streams(id), title TEXT NOT NULL, status TEXT,
  created_at TEXT, source TEXT, parent_id TEXT REFERENCES efforts(id)
);

-- An old or duplicate effort id that resolves to one canonical effort. Read everywhere an effort id comes in (assign, backfill, the page filter).
CREATE TABLE IF NOT EXISTS effort_aliases (
  alias TEXT PRIMARY KEY, effort_id TEXT NOT NULL REFERENCES efforts(id)
);

-- The stream file an effort came from, as last ingested (lib/streamingest.mjs): every frontmatter key and every section as written, the sha256 of
-- the file's bytes (what remember sha prints) and when it was read. The file is input; this row is what the board reads. effort_id is null
-- until the stream has an effort row. A row stays when its file goes missing or turns malformed: it is the last good copy.
CREATE TABLE IF NOT EXISTS effort_streams (
  file_name TEXT PRIMARY KEY, stream_id TEXT NOT NULL, effort_id TEXT REFERENCES efforts(id),
  content_hash TEXT NOT NULL, ingested_at TEXT NOT NULL, frontmatter TEXT NOT NULL, sections TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS effort_streams_effort ON effort_streams(effort_id);

CREATE TABLE IF NOT EXISTS stages (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, sort INTEGER NOT NULL,
  color TEXT, builtin INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, stream_id TEXT REFERENCES streams(id), effort_id TEXT REFERENCES efforts(id),
  stage_id TEXT REFERENCES stages(id), title TEXT NOT NULL, status TEXT, need TEXT, summary TEXT,
  kind TEXT, ref TEXT, branch TEXT, terminal TEXT, owner TEXT, pin INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT, paused_at TEXT, paused_reason TEXT, later_at TEXT, hold_until TEXT, hold_reason TEXT, updated_at TEXT, source TEXT, data TEXT
);

CREATE TABLE IF NOT EXISTS prs (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, repo TEXT, n INTEGER NOT NULL,
  state TEXT, PRIMARY KEY (task_id, repo, n)
);

-- A PR that GitHub reports merged or closed stays that way, so it is kept across restarts: live state is rebuilt slowly after a restart
-- and, until it is, a card whose PR merged would fall back to "last seen open" and sit In review.
CREATE TABLE IF NOT EXISTS pr_final (
  key TEXT PRIMARY KEY, state TEXT NOT NULL CHECK (state IN ('merged', 'closed')), value TEXT, at TEXT
);

-- The column each card was in the last time the payload was built, and since when (lib/colsince.mjs). No FK: live agent cards have no task row.
CREATE TABLE IF NOT EXISTS card_cols (task_id TEXT PRIMARY KEY, col TEXT NOT NULL, since TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS decisions (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE, question_id TEXT NOT NULL,
  title TEXT, type TEXT, data TEXT, answer TEXT, answered_at TEXT, PRIMARY KEY (task_id, question_id)
);

CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT, kind TEXT NOT NULL,
  task_id TEXT, stream_id TEXT, refs TEXT, facts TEXT NOT NULL, source TEXT,
  -- shadow = 1: a Linear fact kept for the sample, not shown in the panel or the since-line.
  shadow INTEGER NOT NULL DEFAULT 0
);
CREATE VIRTUAL TABLE IF NOT EXISTS events_fts USING fts5(facts, content='events', content_rowid='seq');
CREATE TRIGGER IF NOT EXISTS events_ai AFTER INSERT ON events BEGIN
  INSERT INTO events_fts(rowid, facts) VALUES (new.seq, new.facts);
END;
CREATE TRIGGER IF NOT EXISTS events_ad AFTER DELETE ON events BEGIN
  INSERT INTO events_fts(events_fts, rowid, facts) VALUES ('delete', old.seq, old.facts);
END;
CREATE TRIGGER IF NOT EXISTS events_au AFTER UPDATE ON events BEGIN
  INSERT INTO events_fts(events_fts, rowid, facts) VALUES ('delete', old.seq, old.facts);
  INSERT INTO events_fts(rowid, facts) VALUES (new.seq, new.facts);
END;

CREATE VIRTUAL TABLE IF NOT EXISTS tasks_fts USING fts5(title, need, summary, content='tasks', content_rowid='rowid');
CREATE TRIGGER IF NOT EXISTS tasks_ai AFTER INSERT ON tasks BEGIN
  INSERT INTO tasks_fts(rowid, title, need, summary) VALUES (new.rowid, new.title, new.need, new.summary);
END;
CREATE TRIGGER IF NOT EXISTS tasks_ad AFTER DELETE ON tasks BEGIN
  INSERT INTO tasks_fts(tasks_fts, rowid, title, need, summary) VALUES ('delete', old.rowid, old.title, old.need, old.summary);
END;
CREATE TRIGGER IF NOT EXISTS tasks_au AFTER UPDATE ON tasks BEGIN
  INSERT INTO tasks_fts(tasks_fts, rowid, title, need, summary) VALUES ('delete', old.rowid, old.title, old.need, old.summary);
  INSERT INTO tasks_fts(rowid, title, need, summary) VALUES (new.rowid, new.title, new.need, new.summary);
END;

CREATE TABLE IF NOT EXISTS inbox (
  id TEXT PRIMARY KEY, client_id TEXT, kind TEXT, task_id TEXT, text TEXT, status TEXT,
  delivered_to TEXT, at TEXT, data TEXT
);

CREATE TABLE IF NOT EXISTS replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, who TEXT, at TEXT, text TEXT NOT NULL, source TEXT
);

CREATE TABLE IF NOT EXISTS archive (task_id TEXT PRIMARY KEY, at TEXT, title TEXT, reason TEXT, by TEXT);
-- Short codes (C-4F2A) handed out to cards; a row is never changed, so a code stays the card's forever (lib/cardcodes.mjs).
CREATE TABLE IF NOT EXISTS card_codes (code TEXT PRIMARY KEY, card_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS memory (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, scope TEXT, text TEXT NOT NULL, tags TEXT,
  source TEXT, confidence REAL, status TEXT NOT NULL DEFAULT 'active', superseded_by INTEGER REFERENCES memory(id),
  valid_from TEXT, valid_to TEXT, created_at TEXT, updated_at TEXT, last_used_at TEXT, use_count INTEGER NOT NULL DEFAULT 0
);
CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(text, tags, content='memory', content_rowid='id');
CREATE TRIGGER IF NOT EXISTS memory_ai AFTER INSERT ON memory BEGIN
  INSERT INTO memory_fts(rowid, text, tags) VALUES (new.id, new.text, new.tags);
END;
CREATE TRIGGER IF NOT EXISTS memory_ad AFTER DELETE ON memory BEGIN
  INSERT INTO memory_fts(memory_fts, rowid, text, tags) VALUES ('delete', old.id, old.text, old.tags);
END;
CREATE TRIGGER IF NOT EXISTS memory_au AFTER UPDATE ON memory BEGIN
  INSERT INTO memory_fts(memory_fts, rowid, text, tags) VALUES ('delete', old.id, old.text, old.tags);
  INSERT INTO memory_fts(rowid, text, tags) VALUES (new.id, new.text, new.tags);
END;

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY, task_id TEXT, event_seq INTEGER REFERENCES events(seq), inbox_id TEXT,
  path TEXT NOT NULL, mime TEXT, bytes INTEGER, width INTEGER, height INTEGER, sha256 TEXT, created_at TEXT
);

-- Topics are the board's own vocabulary (a stream, a PR repo, a Jira project) used to file items.
-- weight is kept across derivation passes so a later slice can tune it without losing the value.
-- kind is stream, repo or ticket (derived, used by the Now panel) or area or project (the briefing's two-level buckets, from
-- briefing/topics.rules.json); parent is a project's area id and null otherwise.
CREATE TABLE IF NOT EXISTS topics (
  id TEXT PRIMARY KEY, name TEXT, kind TEXT, weight REAL DEFAULT 1, source TEXT, active INTEGER DEFAULT 1,
  created_at TEXT, updated_at TEXT, parent TEXT
);
-- What files a signal under an area or project, in the board's own words (briefing/CONTRACT.md section 7). kind: stream (a stream id; the
-- stream's tasks, PRs and branches count), repo (org/repo), jira (a project key), ticket, pr (org/repo#n), branch, alias (a phrase).
-- Seeded from briefing/topics.rules.json, corrected in place (POST /api/topics/rule). Never touched by the stream importer.
CREATE TABLE IF NOT EXISTS topic_rules (
  topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('stream', 'repo', 'jira', 'ticket', 'pr', 'branch', 'alias')), value TEXT NOT NULL,
  PRIMARY KEY (topic_id, kind, value)
);
CREATE TABLE IF NOT EXISTS item_topics (
  item_id INTEGER, topic_id TEXT, score REAL, PRIMARY KEY (item_id, topic_id)
);

-- Items are transient signals (a decision to answer, a send awaiting a reply, an event on a task) shown in the Now panel.
-- A task is durable work; an item can be promoted into one. state is new (queued), seen (released), parked, done, dismissed
-- or promoted, and a derivation pass never resets a state the user set. priority is now, watch or brief; raw is the fact,
-- brief the one line shown (for now the same text), topic_id the primary topic it was filed under.
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, source_id TEXT NOT NULL, task_id TEXT, stream_id TEXT,
  title TEXT, snippet TEXT, url TEXT, at TEXT, needs_you INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'new',
  rank REAL, payload TEXT, created_at TEXT, updated_at TEXT,
  priority TEXT, raw TEXT, brief TEXT, topic_id TEXT, queued_at TEXT, importance REAL DEFAULT 0, snooze_until TEXT, UNIQUE(source, source_id)
);

-- The notification latency log: one row per PR change a GitHub notification or a reconcile caught,
-- for the 24-hour measurement. event_time is GitHub's own time for the change, reflected_at when the
-- targeted refetch finished and the live state held it; caught_by says which path noticed it, so a
-- change the notification poll missed shows up as a reconcile row.
CREATE TABLE IF NOT EXISTS notification_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  repo TEXT NOT NULL,
  pr INTEGER NOT NULL,
  reason TEXT,
  event_time TEXT,
  reflected_at TEXT,
  latency_ms INTEGER,
  caught_by TEXT NOT NULL CHECK (caught_by IN ('notification', 'reconcile'))
);

-- The branch ledger: one row per (repo, branch), imported from an audit snapshot. data keeps the
-- whole ledger row so the item pass can read PR threads and the other fields it does not column.
CREATE TABLE IF NOT EXISTS branches (
  repo TEXT NOT NULL, branch TEXT NOT NULL, org TEXT, effort TEXT, stage TEXT, next_action TEXT, who TEXT,
  pr_number INTEGER, pr_state TEXT, merge_mode TEXT, dirty INTEGER, pushed INTEGER, worktree TEXT,
  ownership TEXT, close_out_candidate INTEGER, updated_at TEXT, data TEXT,
  PRIMARY KEY (repo, branch)
);

-- The Now briefing's inputs (briefing/CONTRACT.md section 1). An envelope is a full snapshot of one source: the sources table keeps its
-- envelope fields (one row per source and org, the same value on each), signals has one row per element of its data arrays.
-- Rows are never deleted: an element the newest snapshot no longer holds stays searchable as history (seen_at is older than
-- the source's fetched_at). kinds lists the data arrays in order (an empty array has no rows), meta the other data fields,
-- ord the element's place in its array. signal_topics files a signal under the areas and projects of topics and topic_rules (any
-- number; why is the rule's name); a signal that matches nothing has no rows. signal_refs holds the facts a signal names (ticket, pr,
-- branch, repo, person): facts to search by, never buckets.
CREATE TABLE IF NOT EXISTS sources (
  source TEXT NOT NULL, org TEXT NOT NULL, status TEXT NOT NULL, fetched_at TEXT, fetched TEXT, errors TEXT,
  meta TEXT, orgs TEXT, kinds TEXT, ingested_at TEXT, PRIMARY KEY (source, org)
);
-- How the last connector refresh of each source went (lib/briefing/connectors). A failed run leaves the sources table untouched, so
-- this is where its error and "stale since" (the first failed attempt of the current streak) live.
CREATE TABLE IF NOT EXISTS connector_runs (
  source TEXT PRIMARY KEY, last_attempt_at TEXT NOT NULL, last_ok_at TEXT, stale_since TEXT, error TEXT,
  duration_ms INTEGER, records INTEGER, model TEXT, turns INTEGER, tokens INTEGER, path TEXT
);
CREATE TABLE IF NOT EXISTS signals (
  id INTEGER PRIMARY KEY, source TEXT NOT NULL, org TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, source_id TEXT NOT NULL,
  person TEXT, title TEXT, text TEXT, url TEXT, at TEXT, payload TEXT NOT NULL, ord INTEGER NOT NULL DEFAULT 0,
  seen_at TEXT, first_seen_at TEXT, UNIQUE(source, org, kind, source_id)
);
CREATE VIRTUAL TABLE IF NOT EXISTS signals_fts USING fts5(title, text, person, content='signals', content_rowid='id');
CREATE TRIGGER IF NOT EXISTS signals_ai AFTER INSERT ON signals BEGIN
  INSERT INTO signals_fts(rowid, title, text, person) VALUES (new.id, new.title, new.text, new.person);
END;
CREATE TRIGGER IF NOT EXISTS signals_ad AFTER DELETE ON signals BEGIN
  INSERT INTO signals_fts(signals_fts, rowid, title, text, person) VALUES ('delete', old.id, old.title, old.text, old.person);
END;
CREATE TRIGGER IF NOT EXISTS signals_au AFTER UPDATE ON signals BEGIN
  INSERT INTO signals_fts(signals_fts, rowid, title, text, person) VALUES ('delete', old.id, old.title, old.text, old.person);
  INSERT INTO signals_fts(rowid, title, text, person) VALUES (new.id, new.title, new.text, new.person);
END;
CREATE TABLE IF NOT EXISTS signal_topics (
  signal_id INTEGER NOT NULL, topic_id TEXT NOT NULL, score REAL, why TEXT, PRIMARY KEY (signal_id, topic_id)
);
-- Needs-your-response rows the user marked as read (lib/briefing/read.mjs): the row's id and the time of the newest message he had seen.
-- A row comes back only when a newer message arrives, so the pair is the whole key.
CREATE TABLE IF NOT EXISTS briefing_read (row_id TEXT PRIMARY KEY, seen_ms INTEGER NOT NULL, marked_ms INTEGER NOT NULL);
-- The written Now-panel headline and summary (lib/briefing/notes.mjs): one row per kind and input hash, so a reload reuses it and the same facts
-- are never written twice. body_json is the segments [{ t, cites: [cardId] }]; cites_json the card ids that survived validation.
CREATE TABLE IF NOT EXISTS briefing_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL CHECK (kind IN ('headline', 'summary')), input_hash TEXT NOT NULL,
  body_json TEXT NOT NULL, cites_json TEXT NOT NULL, created_at TEXT NOT NULL, model TEXT, UNIQUE (kind, input_hash)
);
CREATE TABLE IF NOT EXISTS signal_refs (
  signal_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('ticket', 'pr', 'branch', 'repo', 'person')), value TEXT NOT NULL,
  PRIMARY KEY (signal_id, kind, value)
);

-- A decision card's own record (step 3a): the database is the source, the files in the decision folder are read-only copies of it.
-- doc is decisions.json as last ingested or written by a new round, prev the file before that round (decisions.prev.json), state the
-- decision page's state.json, sends the board-answers.json entries (one per send). The card in tasks.data is built from these.
CREATE TABLE IF NOT EXISTS decision_docs (
  task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE, dir TEXT NOT NULL, doc TEXT NOT NULL, prev TEXT, state TEXT,
  sends TEXT NOT NULL DEFAULT '[]', updated_at TEXT
);

-- The newest derived live state (PR, ticket and terminal facts): one row, a cache the scribe and the server read instead of live.json.
CREATE TABLE IF NOT EXISTS live_cache (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL, at TEXT);

-- Which mirror files are out of date (lib/mirrors.mjs). A trigger bumps a kind's counter on every write to its tables, from any process;
-- the exporter clears the kind when it has written the files for the counter it read.
CREATE TABLE IF NOT EXISTS mirror_dirty (kind TEXT PRIMARY KEY, n INTEGER NOT NULL DEFAULT 1);

CREATE INDEX IF NOT EXISTS tasks_stage ON tasks(stage_id);CREATE INDEX IF NOT EXISTS tasks_stream ON tasks(stream_id);
CREATE INDEX IF NOT EXISTS tasks_effort ON tasks(effort_id);
CREATE INDEX IF NOT EXISTS events_task ON events(task_id);
CREATE INDEX IF NOT EXISTS events_stream ON events(stream_id);
CREATE UNIQUE INDEX IF NOT EXISTS events_unique ON events(at, task_id, facts);
CREATE INDEX IF NOT EXISTS replies_task ON replies(task_id);
CREATE INDEX IF NOT EXISTS attachments_task ON attachments(task_id);
CREATE INDEX IF NOT EXISTS items_rank ON items(rank);
CREATE INDEX IF NOT EXISTS items_task ON items(task_id);
CREATE INDEX IF NOT EXISTS item_topics_topic ON item_topics(topic_id);
CREATE INDEX IF NOT EXISTS branches_who ON branches(who);
CREATE INDEX IF NOT EXISTS notification_log_caught ON notification_log(caught_by, at);
CREATE INDEX IF NOT EXISTS notification_log_pr ON notification_log(repo, pr);
CREATE INDEX IF NOT EXISTS signals_seen ON signals(source, seen_at);
CREATE INDEX IF NOT EXISTS signal_topics_topic ON signal_topics(topic_id);
CREATE INDEX IF NOT EXISTS topic_rules_kind_value ON topic_rules(kind, value);
CREATE INDEX IF NOT EXISTS signal_refs_kind_value ON signal_refs(kind, value);
`;

// Open (and create) the store, run the schema once, and seed the default stages on a new file.
export function openDb(file = ':memory:') {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  // busy_timeout: the board and the briefing-ingest script write to the same file from two processes.
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  migrate(db);
  return db;
}

// A read-only connection for the query tool: nothing an agent runs can change the board.
export function openReadOnly(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  db.exec('PRAGMA query_only = ON;');
  return db;
}

export function migrate(db) {
  db.exec(SCHEMA);
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
  if (!row) {
    const ins = db.prepare('INSERT INTO stages (id, name, kind, sort, color, builtin) VALUES (?, ?, ?, ?, ?, 1)');
    for (const s of DEFAULT_STAGES) ins.run(s.id, s.name, s.kind, s.sort, s.color);
    db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(String(SCHEMA_VERSION));
  }
  // Local review joined the defaults after the first boards were made. An existing board gets it once, just before its In review stage
  // (whatever that stage was renamed or moved to), and never again: a stage the user removed stays removed.
  if (!db.prepare("SELECT 1 FROM meta WHERE key = 'stage_local_review'").get()) {
    if (!db.prepare("SELECT 1 FROM stages WHERE id = 'local-review'").get()) {
      const at = db.prepare("SELECT sort FROM stages WHERE id = 'review'").get(), d = DEFAULT_STAGES.find(s => s.id === 'local-review');
      db.prepare('INSERT INTO stages (id, name, kind, sort, color, builtin) VALUES (?, ?, ?, ?, ?, 1)').run(d.id, d.name, d.kind, at ? Number(at.sort) - 5 : d.sort, d.color);
    }
    db.prepare("INSERT INTO meta (key, value) VALUES ('stage_local_review', '1')").run();
  }
  // With chief is the answer-caused case of Responding: one kind, the status says which.
  db.exec("UPDATE stages SET kind = 'responding' WHERE id = 'chief' AND kind = 'chief'");
  db.exec("UPDATE stages SET name = 'Parked' WHERE id = 'idle' AND name = 'Idle'"); // the lane was renamed; a name the user chose is left alone
  db.exec("UPDATE stages SET name = 'Working' WHERE id = 'building' AND name = 'Building'"); // likewise: only the name changes, the id and kind stay `building`
  // A column added after the first databases were made.
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(c => c.name === 'owner')) db.exec('ALTER TABLE tasks ADD COLUMN owner TEXT');
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(c => c.name === 'paused_at')) db.exec('ALTER TABLE tasks ADD COLUMN paused_at TEXT');
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(c => c.name === 'paused_reason')) db.exec('ALTER TABLE tasks ADD COLUMN paused_reason TEXT');
  // Later: a review card the user set aside for the next review sitting. It lives beside the card, like pause.
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(c => c.name === 'later_at')) db.exec('ALTER TABLE tasks ADD COLUMN later_at TEXT');
  // Hold: any card set aside until a time. later_at only says when a review card was set aside, so the return time needs its own column.
  for (const col of ['hold_until', 'hold_reason']) {
    if (!db.prepare('PRAGMA table_info(tasks)').all().some(c => c.name === col)) db.exec(`ALTER TABLE tasks ADD COLUMN ${col} TEXT`);
  }
  if (!db.prepare('PRAGMA table_info(streams)').all().some(c => c.name === 'data')) db.exec('ALTER TABLE streams ADD COLUMN data TEXT');
  // Efforts grew an area, a tier and the stream one serves, then `window` (live, today, paused): the
  // window is what ranks an effort now, and `tier` stays for older readers but no longer ranks.
  // Null means "not said"; nothing is seeded, and an existing value is never overwritten by an import.
  const streamCols = new Set(db.prepare('PRAGMA table_info(streams)').all().map(c => c.name));
  for (const [name, type] of [['area', 'TEXT'], ['tier', 'TEXT'], ['serves', 'TEXT'], ['window', 'TEXT']]) {
    if (!streamCols.has(name)) db.exec(`ALTER TABLE streams ADD COLUMN ${name} ${type}`);
  }
  // Efforts grew a parent (a sub-effort nests one level under it). An older store has the table without the column.
  if (!db.prepare('PRAGMA table_info(efforts)').all().some(c => c.name === 'parent_id')) db.exec('ALTER TABLE efforts ADD COLUMN parent_id TEXT REFERENCES efforts(id)');
  db.exec('CREATE INDEX IF NOT EXISTS efforts_parent ON efforts(parent_id)');
  // Items grew a priority, the raw fact and its brief, the primary topic and the queue time (slice E2).
  const itemCols = new Set(db.prepare('PRAGMA table_info(items)').all().map(c => c.name));
  for (const [name, type] of [['priority', 'TEXT'], ['raw', 'TEXT'], ['brief', 'TEXT'], ['topic_id', 'TEXT'], ['queued_at', 'TEXT'], ['importance', 'REAL DEFAULT 0'], ['snooze_until', 'TEXT'], ['changed_at', 'TEXT']]) {
    if (!itemCols.has(name)) db.exec(`ALTER TABLE items ADD COLUMN ${name} ${type}`);
  }
  // Events grew `shadow` (Linear facts kept for the sample, out of the panel): older stores get it on open.
  if (!db.prepare('PRAGMA table_info(events)').all().some(c => c.name === 'shadow')) db.exec('ALTER TABLE events ADD COLUMN shadow INTEGER NOT NULL DEFAULT 0');
  // Archive entries say who archived the card and why (an agent must give a reason; null on older rows means the user).
  const archiveCols = new Set(db.prepare('PRAGMA table_info(archive)').all().map(c => c.name));
  for (const name of ['reason', 'by']) if (!archiveCols.has(name)) db.exec(`ALTER TABLE archive ADD COLUMN ${name} TEXT`);
  // Signal filings say why a signal sits under a topic.
  if (!db.prepare('PRAGMA table_info(signal_topics)').all().some(c => c.name === 'why')) db.exec('ALTER TABLE signal_topics ADD COLUMN why TEXT');
  // Topics grew a parent (a project's area).
  // Which way the last refresh read the source: 'direct' (an API, no model) or 'connector' (a headless model run).
  if (!db.prepare('PRAGMA table_info(connector_runs)').all().some(c => c.name === 'path')) db.exec('ALTER TABLE connector_runs ADD COLUMN path TEXT');
  if (!db.prepare('PRAGMA table_info(topics)').all().some(c => c.name === 'parent')) db.exec('ALTER TABLE topics ADD COLUMN parent TEXT');
  // The index on a column that an older items table only just gained.
  db.exec('CREATE INDEX IF NOT EXISTS items_topic ON items(topic_id)');
  mirrorTriggers(db);
  // The agent registry (roles and their holders) and the inbox role column.
  migrateAgents(db);
  // The live status of a worker on a card (lib/workerstatus.mjs): its own table, so the registry above is untouched.
  migrateWorkerStatus(db);
  // Cleanup jobs that follow an archive (lib/cleanup.mjs).
  migrateJobs(db);
  // The agent contract's tables: call log, effort worktrees, inbox read marks.
  migrateContract(db);
  // Board-started agent runs, blocked-permission counts and the effort area label (step 5b).
  migrateRuns(db);
  migrateReports(db);
  // The board model: effort states, item kinds, keys, tags and related links, and the audit columns. Then every row without a kind gets its kind and keys.
  migrateModel(db);
  backfillItems(db);
  migrateDocuments(db);
  migratePrState(db);
  return db;
}


// One trigger set per mirrored table: any write, from any process, bumps that kind's counter in mirror_dirty.
const bump = kind => `INSERT INTO mirror_dirty (kind, n) VALUES (${kind}, 1) ON CONFLICT(kind) DO UPDATE SET n = n + 1`;
function mirrorTriggers(db) {
  const own = OWN_SOURCES.map(x => `'${x}'`).join(', ');
  const defs = [];
  for (const [table, kind] of [['events', 'events'], ['replies', 'replies'], ['archive', 'archive'], ['inbox', 'inbox'], ['streams', 'board']]) {
    for (const [op, ref] of [['INSERT', 'NEW'], ['UPDATE', 'NEW'], ['DELETE', 'OLD']]) {
      defs.push(`CREATE TRIGGER IF NOT EXISTS mirror_${table}_${op.toLowerCase()} AFTER ${op} ON ${table} BEGIN ${bump(`'${kind}'`)}; END`);
    }
  }
  for (const [op, ref] of [['INSERT', 'NEW'], ['UPDATE', 'NEW'], ['DELETE', 'OLD']]) {
    const when = k => (op === 'UPDATE' ? `NEW.source ${k} OR OLD.source ${k}` : `${ref}.source ${k}`);
    defs.push(`CREATE TRIGGER IF NOT EXISTS mirror_tasks_board_${op.toLowerCase()} AFTER ${op} ON tasks WHEN ${when("= 'board.json'")} BEGIN ${bump("'board'")}; END`);
    defs.push(`CREATE TRIGGER IF NOT EXISTS mirror_tasks_cards_${op.toLowerCase()} AFTER ${op} ON tasks WHEN ${when(`IN (${own})`)} BEGIN ${bump("'cards'")}; END`);
    defs.push(`CREATE TRIGGER IF NOT EXISTS mirror_decision_${op.toLowerCase()} AFTER ${op} ON decision_docs BEGIN ${bump(`'decision:' || ${ref}.task_id`)}; END`);
  }
  for (const d of defs) db.exec(d);
}

// ---- events: the append-only log ----
export function addEvent(db, ev, source = null) {
  const r = db.prepare('INSERT OR IGNORE INTO events (at, actor, kind, task_id, stream_id, refs, facts, source, shadow) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(ev.at || new Date().toISOString(), ev.actor || null, ev.kind || 'note', ev.card || ev.task_id || null, ev.stream || ev.stream_id || null,
      ev.refs ? JSON.stringify(ev.refs) : null, String(ev.facts || ''), source, ev.shadow ? 1 : 0);
  return r.changes ? Number(r.lastInsertRowid) : null;
}
export const eventCount = db => db.prepare('SELECT COUNT(*) AS n FROM events').get().n;
// Every search takes what was typed (any text): ftsQuery makes it safe FTS5, and a query with nothing searchable in it finds nothing.
export const searchEvents = (db, q, limit = 20) => {
  const m = ftsQuery(q); if (!m) return [];
  return db.prepare(`SELECT e.seq, e.at, e.kind, e.task_id, e.stream_id, snippet(events_fts, 0, '[', ']', '…', 12) AS snippet
    FROM events_fts JOIN events e ON e.seq = events_fts.rowid WHERE events_fts MATCH ? AND e.shadow = 0 ORDER BY rank LIMIT ?`).all(m, limit);
};
export const searchTasks = (db, q, limit = 20) => {
  const m = ftsQuery(q); if (!m) return [];
  return db.prepare(`SELECT t.id, t.title, t.stage_id, snippet(tasks_fts, 0, '[', ']', '…', 12) AS snippet
    FROM tasks_fts JOIN tasks t ON t.rowid = tasks_fts.rowid WHERE tasks_fts MATCH ? ORDER BY rank LIMIT ?`).all(m, limit);
};

// ---- memory: preferences, learnings and facts, with history (a superseded row is closed, never deleted) ----
export const searchMemory = (db, q, { scope = null, limit = 20 } = {}) => {
  const match = ftsQuery(q); if (!match) return [];
  return db.prepare(`SELECT m.id, m.kind, m.scope, m.text, m.tags, m.status, m.superseded_by, m.valid_from, m.valid_to, snippet(memory_fts, 0, '[', ']', '…', 12) AS snippet
    FROM memory_fts JOIN memory m ON m.id = memory_fts.rowid
    WHERE memory_fts MATCH ? AND (? IS NULL OR m.scope = ?) ORDER BY m.status = 'active' DESC, rank LIMIT ?`).all(match, scope, scope, limit);
};
export function memoryContext(db, { scope = null, limit = 10 } = {}) {
  const active = "status = 'active'";
  return {
    areas: db.prepare(`SELECT scope, COUNT(*) AS n FROM memory WHERE ${active} GROUP BY scope ORDER BY n DESC`).all(),
    kinds: db.prepare(`SELECT kind, COUNT(*) AS n FROM memory WHERE ${active} GROUP BY kind ORDER BY n DESC`).all(),
    items: db.prepare(`SELECT id, kind, scope, text, tags FROM memory WHERE ${active} AND (? IS NULL OR scope = ?)
      ORDER BY COALESCE(last_used_at, updated_at, created_at) DESC LIMIT ?`).all(scope, scope, limit),
  };
}
export const MEMORY_KINDS = ['preference', 'learning', 'decision', 'fact'];
// A new memory: pending by default (an inferred one waits for a second look), active when the user said it.
export function addMemory(db, { kind, scope = 'global', text, tags = null, source = null, confidence = null, status = 'active' }, now = new Date()) {
  const at = now.toISOString();
  const r = db.prepare(`INSERT INTO memory (kind, scope, text, tags, source, confidence, status, valid_from, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(kind, scope, text, tags, source, confidence, status, at, at, at);
  return Number(r.lastInsertRowid);
}
// Never deletes: the old row is closed (valid_to, superseded_by) and the new one points back through the link.
export function supersedeMemory(db, { id, text, kind = null, scope = null, tags = null, source = null, confidence = null }, now = new Date()) {
  const old = db.prepare('SELECT * FROM memory WHERE id = ?').get(id);
  if (!old) throw new Error('no memory with id ' + id);
  if (old.status === 'superseded') throw new Error(`memory ${id} is already superseded by ${old.superseded_by}`);
  const at = now.toISOString();
  const newId = addMemory(db, { kind: kind || old.kind, scope: scope || old.scope, text, tags: tags ?? old.tags, source: source || old.source, confidence: confidence ?? old.confidence, status: 'active' }, now);
  db.prepare("UPDATE memory SET status = 'superseded', superseded_by = ?, valid_to = ?, updated_at = ? WHERE id = ?").run(newId, at, at, id);
  return { oldId: id, newId };
}

// ---- a read-only SQL query for agents: one statement, SELECT-family only ----
const READ_ONLY_SQL = /^\s*(select|with|pragma|explain)\b/i;
export function runQuery(db, sql) {
  if (!READ_ONLY_SQL.test(sql)) throw new Error('only SELECT, WITH, PRAGMA and EXPLAIN statements are allowed');
  if (/;\s*\S/.test(sql)) throw new Error('run one statement at a time');
  return db.prepare(sql).all();
}

export function stats(db) {
  const one = t => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  return { streams: one('streams'), efforts: one('efforts'), tasks: one('tasks'), events: one('events'), replies: one('replies'), inbox: one('inbox'), archive: one('archive'), attachments: one('attachments'), items: one('items'), branches: one('branches') };
}
