// The agent registry's tables and seed. Kept out of db.mjs so the registry is one module set; db.mjs calls migrateAgents from migrate().
// A role (chief:dialpad, chief:ada, lead:<stream id>) has at most one active holder: an agent registered at an hc terminal address.
// Cards and streams point at roles; lib/agents.mjs resolves a role to the current live address at send time.
export const ROLE_STATUSES = ['active', 'replaced', 'gone'];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, address TEXT NOT NULL, name TEXT, session TEXT,
  registered_at TEXT, last_seen_at TEXT, status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'replaced', 'gone')),
  replaced_by INTEGER, note TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS agents_one_active ON agents(role) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS agents_address ON agents(address);
`;

// Seed: the two chiefs from the env defaults (once per role: a role that has any row, even a gone one, is never re-seeded),
// and one active lead row per stream that stores a lead terminal. Liveness is judged at send time, not here.
export function seedAgents(db, { env = process.env, chief, adaChief, now = new Date() } = {}) {
  const at = now.toISOString();
  const has = role => !!db.prepare('SELECT 1 FROM agents WHERE role = ? LIMIT 1').get(role);
  const ins = db.prepare("INSERT INTO agents (role, address, name, registered_at, last_seen_at, status, note) VALUES (?, ?, ?, ?, ?, 'active', 'seeded')");
  const chiefs = [['chief:dialpad', chief ?? env.BOARD_CHIEF ?? 't1', 'Dialpad chief of staff'], ['chief:ada', adaChief ?? env.BOARD_ADA_CHIEF ?? 't19b', 'Ada chief of staff']];
  for (const [role, address, name] of chiefs) if (!has(role)) ins.run(role, String(address), name, at, at);
  for (const s of db.prepare("SELECT id, name, lead_terminal FROM streams WHERE lead_terminal IS NOT NULL AND lead_terminal <> ''").all()) {
    const role = 'lead:' + s.id;
    if (!has(role)) ins.run(role, String(s.lead_terminal), s.name || s.id, at, at);
  }
}

export function migrateAgents(db) {
  db.exec(SCHEMA);
  // Inbox rows gain the role they were sent to; delivered_to stays the address that actually got it.
  if (!db.prepare('PRAGMA table_info(inbox)').all().some(c => c.name === 'role')) db.exec('ALTER TABLE inbox ADD COLUMN role TEXT');
  // A board-started run is an agent too (role run:<id>): the effort it works on is shown next to it.
  if (!db.prepare('PRAGMA table_info(agents)').all().some(c => c.name === 'effort')) db.exec('ALTER TABLE agents ADD COLUMN effort TEXT');
  seedAgents(db);
}
