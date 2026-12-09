// The store side of the Linear shadow: persist the last seen state, write one shadow event per change,
// join each event to an effort, and report the counts. Shadow events carry source `linear` and
// shadow = 1: they stay out of the panel, the since-line and a normal export until the sample is read.
import { addEvent } from './db.mjs';
import { planShadow, effortFor, ticketEffortMap } from './linear.mjs';

const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const META_KEY = 'linear_shadow_state';

export function loadShadowState(db) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(META_KEY);
  return parse(row ? row.value : null, {}) || {};
}
export function saveShadowState(db, state) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(META_KEY, JSON.stringify(state || {}));
  return state;
}

// ticket -> effort from everything the board already holds: card text, the branch ledger, and the
// live PR titles (a PR joins through the card that names it).
export function ticketEffortMapFromStore(db, { live = {} } = {}) {
  const cards = db.prepare('SELECT id, stream_id, title, ref, branch, data FROM tasks').all().map(r => ({
    ...(parse(r.data, {}) || {}), id: r.id, stream: r.stream_id, title: r.title, ref: r.ref, branch: r.branch,
  }));
  const branches = db.prepare('SELECT repo, branch, effort, data FROM branches').all();
  const prEffort = new Map();
  for (const c of cards) for (const p of c.prs || []) if (p.repo && p.n != null) prEffort.set(`${p.repo}#${p.n}`, c.stream);
  const prs = [];
  for (const [k, v] of Object.entries((live && live.prs) || {})) {
    const effort = prEffort.get(k);
    if (effort) prs.push({ title: v.title, url: v.url, effort });
  }
  return ticketEffortMap({ cards, branches, prs });
}

// One event per planned change, joined by ticket then project. Returns how many were written and joined.
export function writeShadowEvents(db, events = [], { ticketEffort = new Map(), projectEffort = new Map(), now = new Date() } = {}) {
  const at = (now instanceof Date ? now : new Date(now)).toISOString();
  let written = 0, joined = 0;
  for (const e of events) {
    const effort = effortFor({ ticket: e.ticket, project: e.issue && e.issue.project }, { ticketEffort, projectEffort });
    const refs = { ticket: e.ticket };
    if (e.issue && e.issue.project) refs.project = String(e.issue.project.id || e.issue.project.name);
    if (e.commentId) refs.comment = e.commentId;
    const seq = addEvent(db, { at, actor: 'linear', kind: e.kind, stream: effort, refs, facts: e.facts, shadow: true }, 'linear');
    if (seq != null) { written += 1; if (effort) joined += 1; }
  }
  return { written, joined, unjoined: written - joined };
}

// The whole pass: diff against the saved state, write, then save the new state. Idempotent per change:
// running it again with the same issues writes nothing.
export function applyShadow(db, { issues = {}, ticketEffort = new Map(), projectEffort = new Map(), handles, now = new Date() } = {}) {
  const previous = loadShadowState(db);
  const { events, state } = planShadow({ issues, previous, handles });
  const counts = writeShadowEvents(db, events, { ticketEffort, projectEffort, now });
  saveShadowState(db, state);
  return { planned: events.length, ...counts };
}

// What the 3-day sample will report: shadow events by kind, and the joined / unjoined split.
export function shadowStats(db) {
  const byKind = {};
  for (const r of db.prepare("SELECT kind, COUNT(*) AS n FROM events WHERE source = 'linear' AND shadow = 1 GROUP BY kind ORDER BY kind").all()) byKind[r.kind] = Number(r.n);
  const joined = Number(db.prepare("SELECT COUNT(*) AS n FROM events WHERE source = 'linear' AND shadow = 1 AND stream_id IS NOT NULL").get().n);
  const unjoined = Number(db.prepare("SELECT COUNT(*) AS n FROM events WHERE source = 'linear' AND shadow = 1 AND stream_id IS NULL").get().n);
  return { byKind, joined, unjoined, total: joined + unjoined };
}
