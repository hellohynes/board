// The live status of a worker on a card: which card it works for, its state, and one line of what it is doing.
// The board owns this model. Any tool writes it through bin/agent-status.mjs (or the board_agent_status MCP tool); nothing here knows which
// terminal program the worker runs in. Kept in its own table, not in `agents`: that table is the role registry (who holds chief:dialpad,
// lead:<effort>, run:<id>) and stuck-start, in-use and inbox routing read every active row of it by role and address.
// "Stale" is never stored: the page derives it from last_seen_at (next/src/lib/workerstatus.js).
import { resolveCardRef } from './cardcodes.mjs';
import { secretIn } from './guard.mjs';

export const WORKER_STATES = ['working', 'idle', 'waiting', 'done'];
export const NAME_RE = /^[\w.:-]{1,40}$/;
export const MAX_NOTE = 160;
// A worker nobody has written about for a day is no longer shown (the row stays; it is never deleted here).
export const HIDE_AFTER_MS = 24 * 3600 * 1000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS agent_status (
  name TEXT PRIMARY KEY, card TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('working', 'idle', 'waiting', 'done')),
  state_since TEXT NOT NULL, last_seen_at TEXT NOT NULL, note TEXT
);
CREATE INDEX IF NOT EXISTS agent_status_card ON agent_status(card);
`;
export const migrateWorkerStatus = db => db.exec(SCHEMA);

const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE);

// Upsert by agent name: the card, the state and the note replace what the row had, last_seen_at moves, and state_since moves only when the state changed.
// -> { ok: true, card, agent, state, changed } or { ok: false, error }.
export function setAgentStatus(db, { card, agent, state, note = null, now = new Date() } = {}) {
  if (!card) return { ok: false, error: 'card is required (a card id or short code)' };
  if (!NAME_RE.test(String(agent ?? ''))) return { ok: false, error: 'agent must be a short name (letters, digits, . : _ -, at most 40)' };
  if (!WORKER_STATES.includes(state)) return { ok: false, error: `state must be one of ${WORKER_STATES.join(', ')}` };
  const line = note == null ? null : oneLine(note) || null;
  const leak = line && secretIn(line);
  if (leak) return { ok: false, error: `the note contains ${leak}` };
  const ref = resolveCardRef(db, card);
  if (ref.error) return { ok: false, error: ref.error };
  const at = now.toISOString(), prev = db.prepare('SELECT state, state_since FROM agent_status WHERE name = ?').get(agent);
  const changed = !prev || prev.state !== state;
  db.prepare(`INSERT INTO agent_status (name, card, state, state_since, last_seen_at, note) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET card = excluded.card, state = excluded.state, state_since = excluded.state_since, last_seen_at = excluded.last_seen_at, note = excluded.note`)
    .run(agent, ref.id, state, changed ? at : prev.state_since, at, line);
  return { ok: true, card: ref.id, agent, state, changed };
}

// Every worker linked to a card, with the card's newest board event, for the state payload:
// { [card id]: { agents: [{ name, state, since, lastSeenAt, note }], lastEvent: { kind, facts, at } | null } }. Only cards with a linked agent appear.
export function workerStatusByCard(db, { now = new Date() } = {}) {
  const cut = new Date(now.getTime() - HIDE_AFTER_MS).toISOString(), out = {};
  for (const r of db.prepare('SELECT * FROM agent_status WHERE last_seen_at >= ? ORDER BY card, name').all(cut)) {
    (out[r.card] ||= { agents: [], lastEvent: null }).agents.push({ name: r.name, state: r.state, since: r.state_since, lastSeenAt: r.last_seen_at, note: r.note });
  }
  const newest = db.prepare("SELECT kind, facts, at FROM events WHERE task_id = ? AND shadow = 0 AND kind <> 'op' ORDER BY seq DESC LIMIT 1");
  for (const [card, v] of Object.entries(out)) { const e = newest.get(card); if (e) v.lastEvent = { kind: e.kind, facts: oneLine(e.facts), at: e.at }; }
  return out;
}
