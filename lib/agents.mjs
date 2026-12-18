// The agent registry: agents register at an address (a Herdr terminal such as t19b, or any short name) for a role, cards point at roles, and the board resolves a role
// to the current live holder when it sends. Roles: chief:dialpad, chief:ada and lead:<stream id>. One active holder per role
// (the table's partial unique index enforces it); the latest claim wins and the earlier holder is kept as history.
// A lead reports to the chief that owns its stream (route.mjs decides ada or dialpad), a chief reports to nobody.
import { addEvent } from './db.mjs';
import { roleOfStream } from './route.mjs';

export const MAX_DEPTH = 3;
const ROLE_RE = /^(chief:(dialpad|ada)|lead:[a-z0-9][\w.-]{0,80})$/i;
const ADDRESS_RE = /^[\w.:-]{1,40}$/;
export const validRole = role => typeof role === 'string' && ROLE_RE.test(role);
export const validAddress = address => typeof address === 'string' && ADDRESS_RE.test(address);
const lower = role => role.toLowerCase();

export function holderOf(db, role) {
  return db.prepare("SELECT * FROM agents WHERE role = ? AND status = 'active'").get(lower(String(role))) || null;
}
// Every address that has ever held the role: a terminal under an earlier holder is still under that chief.
export function addressesOf(db, role) {
  return db.prepare('SELECT DISTINCT address FROM agents WHERE role = ?').all(lower(String(role))).map(r => r.address);
}

// null for a chief; a lead reports to the chief that owns its stream (an ada-* stream to the Ada chief, any other to the Dialpad chief).
export function reportsTo(db, role) {
  const m = /^lead:(.+)$/i.exec(String(role));
  if (!m) return null;
  const s = db.prepare('SELECT id, data FROM streams WHERE id = ?').get(m[1]);
  let slug; try { slug = s && s.data ? JSON.parse(s.data).slug : undefined; } catch { slug = undefined; }
  return roleOfStream({ id: m[1], slug });
}

// Walk lead -> its chief until a holder is live. live(address) -> Promise<boolean> is injected (the board uses the same hc get check as delivery).
// -> { address, role, requested, via: 'self' | 'reports_to' } or null when nobody in the chain is live. Depth is bounded and a loop ends.
export async function resolve(db, role, { live, maxDepth = MAX_DEPTH } = {}) {
  const requested = lower(String(role)), seen = new Set();
  let r = requested, via = 'self';
  for (let depth = 0; r && depth < maxDepth && !seen.has(r); depth += 1) {
    seen.add(r);
    const h = holderOf(db, r);
    if (h && await live(h.address)) return { address: h.address, role: r, requested, via };
    r = reportsTo(db, r); via = 'reports_to';
  }
  return null;
}

// How many of the held messages (given as their roles) would go to `role` once it has a holder: its own, and its leads' with no live lead.
export function countPending(db, role, heldRoles) {
  const target = lower(role);
  let n = 0;
  for (const hr of heldRoles) {
    const seen = new Set();
    for (let r = lower(String(hr || '')), depth = 0; r && depth < MAX_DEPTH && !seen.has(r); r = reportsTo(db, r), depth += 1) {
      seen.add(r);
      if (r === target) { n += 1; break; }
    }
  }
  return n;
}
export const heldRolesInStore = db => db.prepare("SELECT role FROM inbox WHERE status = 'held' AND role IS NOT NULL").all().map(r => r.role);

function logEvent(db, kind, facts, refs, actor, now) {
  const clean = {}; for (const [k, v] of Object.entries(refs)) if (v !== undefined && v !== null && v !== '') clean[k] = String(v);
  return addEvent(db, { at: now.toISOString(), actor: actor || null, kind, facts, refs: clean }, 'agents');
}
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);

// The claim itself, no transaction: the caller wraps it. Same address again only refreshes the row.
function claim(db, { role, address, name, session, now }) {
  const at = now.toISOString(), prev = holderOf(db, role);
  if (prev && prev.address === address) {
    db.prepare('UPDATE agents SET name = COALESCE(?, name), session = COALESCE(?, session), last_seen_at = ? WHERE id = ?').run(name, session, at, prev.id);
    return { role, address, previous: null, refreshed: true };
  }
  if (prev) db.prepare("UPDATE agents SET status = 'replaced' WHERE id = ?").run(prev.id);
  const id = Number(db.prepare("INSERT INTO agents (role, address, name, session, registered_at, last_seen_at, status) VALUES (?, ?, ?, ?, ?, ?, 'active')").run(role, address, name, session, at, at).lastInsertRowid);
  if (prev) db.prepare('UPDATE agents SET replaced_by = ? WHERE id = ?').run(id, prev.id);
  logEvent(db, 'agent_registered', `${role} is now held by ${address}${name ? ` (${oneLine(name)})` : ''}; previous holder ${prev ? prev.address : 'none'}.`,
    { role, address, previous: prev ? prev.address : null }, address, now);
  return { role, address, previous: prev ? prev.address : null, refreshed: false };
}
function inTransaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch { /* already rolled back */ } throw e; }
}

// Latest claim wins. `known` is the addresses hc ls lists (null when hc cannot be reached: the claim is then accepted unverified).
// `held` is the roles of the messages waiting for a holder (default: the store's inbox); pending is how many of them this holder will get.
export function register(db, { role, address, name = null, session = null, now = new Date(), known = null, held = null } = {}) {
  if (!validRole(role)) return { ok: false, error: 'role must be chief:dialpad, chief:ada or lead:<stream id>' };
  if (!validAddress(address)) return { ok: false, error: 'address must be a plain address such as t19b (letters, digits, . : _ -, at most 40)' };
  role = lower(role);
  const verified = known ? new Set(known).has(address) : false;
  if (known && !verified) return { ok: false, error: `hc does not list a terminal ${address}` };
  const c = inTransaction(db, () => claim(db, { role, address, name: name ? oneLine(name) : null, session: session ? oneLine(session) : null, now }));
  return { ok: true, role, address, previous: c.previous, refreshed: c.refreshed, verified, pending: countPending(db, role, held || heldRolesInStore(db)) };
}

// A sign of life from the agent: moves last_seen_at on its active rows.
export function touch(db, { role = null, address = null, now = new Date() } = {}) {
  if (!role && !address) return { ok: false, error: 'role or address is required' };
  const r = db.prepare("UPDATE agents SET last_seen_at = ? WHERE status = 'active' AND (? IS NULL OR role = ?) AND (? IS NULL OR address = ?)")
    .run(now.toISOString(), role && lower(role), role && lower(role), address, address);
  return { ok: true, touched: Number(r.changes) };
}

// The holder steps down: the role has no holder until someone registers (its messages are held, or go to the chief above it).
export function release(db, { role = null, address = null, note = null, now = new Date() } = {}) {
  if (!role && !address) return { ok: false, error: 'role or address is required' };
  if (role && !validRole(role)) return { ok: false, error: 'unknown role' };
  const rows = db.prepare("SELECT id, role, address FROM agents WHERE status = 'active' AND (? IS NULL OR role = ?) AND (? IS NULL OR address = ?)").all(role && lower(role), role && lower(role), address, address);
  inTransaction(db, () => {
    for (const r of rows) {
      db.prepare("UPDATE agents SET status = 'gone', note = COALESCE(?, note) WHERE id = ?").run(note ? oneLine(note) : null, r.id);
      logEvent(db, 'agent_released', `${r.role} is no longer held by ${r.address}.`, { role: r.role, address: r.address }, r.address, now);
    }
  });
  return { ok: true, released: rows.map(r => ({ role: r.role, address: r.address })) };
}

// An active holder whose terminal is gone is not a holder: hc no longer lists its address, or lists it as finished (an exited terminal does not come back).
// A terminal that is merely not live right now (busy, between turns) keeps its role. `terminals` is hc ls --all; pass it only when hc answered with a list,
// so an unreachable Herdr expires nothing. Only terminal-shaped addresses (t19b) are judged; a run:<id> role and any other short name are left to their own checks.
// A replaced or released row is already not a holder (holderOf reads active rows only). -> [{ role, address, why }]
const TERMINAL_RE = /^t\d[0-9a-z]*$/;
export function expireStale(db, { terminals, now = new Date() } = {}) {
  if (!Array.isArray(terminals) || !terminals.length) return [];
  const state = new Map(terminals.filter(t => t && t.address).map(t => [t.address, t.state]));
  const out = [];
  for (const r of db.prepare("SELECT id, role, address FROM agents WHERE status = 'active'").all()) {
    if (r.role.startsWith('run:') || !TERMINAL_RE.test(r.address)) continue;
    const why = !state.has(r.address) ? 'terminal no longer exists' : state.get(r.address) === 'finished' ? 'terminal has finished' : null;
    if (!why) continue;
    inTransaction(db, () => {
      db.prepare("UPDATE agents SET status = 'gone', note = ? WHERE id = ? AND status = 'active'").run(why, r.id);
      logEvent(db, 'agent_released', `${r.role} is no longer held by ${r.address}: ${why}.`, { role: r.role, address: r.address }, r.address, now);
    });
    out.push({ role: r.role, address: r.address, why });
  }
  return out;
}

// By hand: move one role (from = the role) or every role an address holds (from = the address) to another address.
export function reassign(db, { from, to, now = new Date() } = {}) {
  if (!validAddress(to)) return { ok: false, error: 'to must be a plain address such as t19b' };
  const byRole = validRole(from);
  if (!byRole && !validAddress(from)) return { ok: false, error: 'from must be a role or a plain address such as t19b' };
  const rows = byRole ? [holderOf(db, from)].filter(Boolean) : db.prepare("SELECT * FROM agents WHERE status = 'active' AND address = ?").all(from);
  if (!rows.length) return { ok: false, error: `${from} holds no role` };
  const moved = inTransaction(db, () => rows.map(r => claim(db, { role: r.role, address: to, name: r.name, session: r.session, now })));
  return { ok: true, moved: moved.map(m => ({ role: m.role, from: m.previous, to: m.address })), roles: moved.map(m => m.role) };
}

// Rows for the API and the MCP tool. liveOf(address) -> true | false | null (unknown) comes from hc ls; held is the held messages' roles.
export function listAgents(db, { liveOf = () => null, held = null, all = false } = {}) {
  const heldRoles = held || heldRolesInStore(db);
  const heldBy = {}; for (const r of heldRoles) heldBy[r] = (heldBy[r] || 0) + 1;
  const rows = db.prepare(`SELECT * FROM agents ${all ? '' : "WHERE status = 'active'"} ORDER BY role, id DESC`).all();
  // A run the board started (role run:<id>) is live while its process is running; there is no terminal to ask hc about.
  const runLive = r => { const run = db.prepare('SELECT status FROM agent_runs WHERE id = ?').get(r.role.slice(4)); return !!run && run.status === 'running'; };
  return rows.map(r => ({ id: r.id, role: r.role, address: r.address, name: r.name, session: r.session, effort: r.effort || null, status: r.status, registeredAt: r.registered_at, lastSeenAt: r.last_seen_at,
    replacedBy: r.replaced_by, note: r.note, live: r.status !== 'active' ? null : r.role.startsWith('run:') ? runLive(r) : liveOf(r.address), reportsTo: reportsTo(db, r.role), held: heldBy[r.role] || 0 }));
}
