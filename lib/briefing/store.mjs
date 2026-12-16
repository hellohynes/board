// The briefing's inputs in the board's SQLite store (tables in lib/db.mjs: sources, signals, signals_fts, signal_topics).
// An envelope (briefing/CONTRACT.md section 1) is the exchange format: connectors and fetchers produce one per source, and
// ingestEnvelope is the only writer. readInputs rebuilds exactly the envelopes the builder always got from the files, from the
// newest snapshot only; older elements stay in `signals` as searchable history. Nothing here talks to an outside system.
import { createHash } from 'node:crypto';
import { SOURCES, SOURCE_NAMES, missing } from './inputs.mjs';
import { filingContext, writeFiling } from './filing.mjs';
import { REF_KINDS, prRefsIn } from './refs.mjs';

const STATUSES = ['connected', 'not_connected', 'error'];
export class EnvelopeError extends Error {
  constructor(problems) { super(problems.join('; ')); this.name = 'EnvelopeError'; this.problems = problems; }
}

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
// What would make an envelope unusable. An empty list means it can be ingested.
export function validateEnvelope(env) {
  if (!isObj(env)) return ['the envelope is not a JSON object'];
  const p = [];
  if (!SOURCE_NAMES.includes(env.source)) p.push(`source must be one of ${SOURCE_NAMES.join(', ')} (got ${JSON.stringify(env.source)})`);
  if (!STATUSES.includes(env.status)) p.push(`status must be one of ${STATUSES.join(', ')} (got ${JSON.stringify(env.status)})`);
  if (env.fetchedAt != null && (typeof env.fetchedAt !== 'string' || Number.isNaN(Date.parse(env.fetchedAt)))) p.push('fetchedAt must be an ISO 8601 string or null');
  if (env.orgs != null && !(Array.isArray(env.orgs) && env.orgs.every(o => typeof o === 'string'))) p.push('orgs must be an array of strings');
  if (env.fetched != null && !isObj(env.fetched)) p.push('fetched must be an object');
  if (env.errors != null && !Array.isArray(env.errors)) p.push('errors must be an array');
  if (env.data != null && !isObj(env.data)) p.push('data must be an object');
  return p;
}

// The envelope as the builder gets it: the same defaults loadInputsFrom applies to a file.
const normalize = env => ({
  source: env.source, orgs: env.orgs || [], status: env.status, fetchedAt: env.fetchedAt ?? null,
  fetched: env.fetched || { summary: '', counts: {} }, errors: env.errors || [], data: env.data || {},
});

// ---- what a signal is: a few generic fields pulled from the element, so one search covers every source ----
const sha1 = s => createHash('sha1').update(s).digest('hex');
const canon = v => JSON.stringify(v, (_k, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x));
const str = v => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const first = (el, keys) => { for (const k of keys) { const v = str(el[k]); if (v) return v; } return ''; };
const names = list => (Array.isArray(list) ? list : []).map(x => (isObj(x) ? str(x.name) || str(x.email) : str(x))).filter(Boolean);
const uniq = list => [...new Set(list.filter(Boolean))];

const TITLE = ['title', 'prTitle', 'name', 'subject'], TITLE_FALLBACK = ['key', 'id', 'channel'];
const PERSON = ['author', 'by', 'fromName', 'requestedBy', 'who', 'from', 'login', 'assignee', 'owner'];
const TEXT = ['text', 'body', 'summary', 'description', 'repo', 'branch', 'path', 'channel', 'workspace', 'team', 'calendar', 'state', 'status', 'system', 'kind'];
const AT = ['at', 'mergedAt', 'createdAt', 'ts', 'start', 'date', 'requestedAt', 'resolvedAt', 'completedAt', 'updatedAt', 'targetDate', 'releaseDate'];
const URLS = ['permalink', 'threadUrl', 'url'];
const ID_KEYS = ['id', 'key', 'threadUrl', 'permalink', 'url'];

function describe(el) {
  if (!isObj(el)) { const t = str(el); return { title: '', text: t, person: '', url: '', at: '' }; }
  let title = first(el, TITLE) || first(el, TITLE_FALLBACK);
  if (!title && el.repo && el.number != null) title = `${el.repo}#${el.number}`;
  const nested = [
    ...(Array.isArray(el.actionItems) ? el.actionItems.flatMap(a => (isObj(a) ? [str(a.text), str(a.owner)] : [str(a)])) : []),
    ...(Array.isArray(el.openQuestions) ? el.openQuestions.map(str) : []),
    ...(Array.isArray(el.docs) ? el.docs.map(d => (isObj(d) ? str(d.title) : str(d))) : []),
    ...(Array.isArray(el.issues) ? el.issues.flatMap(i => (isObj(i) ? [str(i.id) || str(i.key), str(i.title)] : [str(i)])) : []),
  ];
  const text = uniq([...TEXT.map(k => str(el[k])), ...nested]).filter(t => t !== title).join('\n').slice(0, 20000);
  const person = uniq([...PERSON.map(k => str(el[k])), isObj(el.organizer) ? str(el.organizer.name) : '', ...names(el.attendees)]).join('; ');
  return { title, text, person, url: first(el, URLS), at: first(el, AT) };
}

// A stable id per element: its own id/key/url when it has one, else a hash. An id two elements of one array share is not an
// identity, so those get a hash of their content (the same on every snapshot, whatever the order).
function sourceIds(kind, arr) {
  const own = arr.map(el => (isObj(el) ? first(el, ID_KEYS) : ''));
  const count = new Map(); for (const id of own) if (id) count.set(id, (count.get(id) || 0) + 1);
  const used = new Set();
  return arr.map((el, i) => {
    let id = own[i] && count.get(own[i]) === 1 ? own[i] : `${own[i] ? own[i] + '#' : ''}${sha1(kind + canon(el)).slice(0, 16)}`;
    for (let n = 2; used.has(id); n += 1) id = `${id.replace(/~\d+$/, '')}~${n}`; // identical elements
    used.add(id);
    return id;
  });
}

function flatten(env) {
  const defaultOrg = env.orgs.length === 1 ? env.orgs[0] : SOURCES[env.source].orgs.length === 1 ? SOURCES[env.source].orgs[0] : '';
  const kinds = [], fields = {}, rows = [];
  for (const [kind, v] of Object.entries(env.data)) {
    if (!Array.isArray(v)) { fields[kind] = v; continue; }
    kinds.push(kind);
    const ids = sourceIds(kind, v);
    v.forEach((el, ord) => rows.push({ kind, ord, sourceId: ids[ord], org: (isObj(el) && str(el.org)) || defaultOrg, payload: JSON.stringify(el), ...describe(el) }));
  }
  return { kinds, fields, rows };
}

const bump = db => db.prepare("INSERT INTO meta (key, value) VALUES ('briefing_inputs_rev', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1").run();
// A number that moves whenever an ingest committed: the server's cache key.
export const inputsRev = db => { const r = db.prepare("SELECT value FROM meta WHERE key = 'briefing_inputs_rev'").get(); return r ? Number(r.value) : 0; };

// ---- how each connector refresh went (table connector_runs). A failed run never touches the snapshot; it lands here. ----
// run: { at, ok, error, durationMs, records, model, turns, tokens, path }. stale_since keeps the first failed attempt of the current streak.
export function recordConnectorRun(db, source, run) {
  const prior = db.prepare('SELECT last_ok_at, stale_since FROM connector_runs WHERE source = ?').get(source);
  const at = new Date(run.at || Date.now()).toISOString();
  const lastOk = run.ok ? at : prior ? prior.last_ok_at : null;
  const stale = run.ok ? null : (prior && prior.stale_since) || at;
  db.prepare(`INSERT INTO connector_runs (source, last_attempt_at, last_ok_at, stale_since, error, duration_ms, records, model, turns, tokens, path)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source) DO UPDATE SET last_attempt_at = excluded.last_attempt_at, last_ok_at = excluded.last_ok_at, stale_since = excluded.stale_since,
      error = excluded.error, duration_ms = excluded.duration_ms, records = excluded.records, model = excluded.model, turns = excluded.turns, tokens = excluded.tokens, path = excluded.path`)
    .run(source, at, lastOk, stale, run.ok ? null : String(run.error || 'failed').slice(0, 500), run.durationMs ?? null, run.records ?? null, run.model ?? null, run.turns ?? null, run.tokens ?? null, run.path ?? null);
  bump(db); // the page's briefing cache is keyed on this
}
// -> { [source]: { lastAttemptAt, lastOkAt, staleSince, error, durationMs, records, model, turns, tokens, path } }
export function readConnectorRuns(db) {
  const out = {};
  for (const r of db.prepare('SELECT * FROM connector_runs').all()) {
    out[r.source] = { lastAttemptAt: r.last_attempt_at, lastOkAt: r.last_ok_at, staleSince: r.stale_since, error: r.error, durationMs: r.duration_ms, records: r.records, model: r.model, turns: r.turns, tokens: r.tokens, path: r.path };
  }
  return out;
}

// Files each signal under the areas and projects its facts and words name, and records its refs (briefing/filing.mjs). A derived
// filing: a failure here is logged, never thrown.
const stamp = () => new Date().toISOString().slice(11, 19);
function fileTopics(db, ids, rows, source, { log = (...a) => console.log(stamp(), ...a) } = {}) {
  try {
    const ctx = filingContext(db);
    db.exec('BEGIN');
    try { writeFiling(db, rows.map((r, i) => ({ id: ids[i], source, kind: r.kind, title: r.title, text: r.text, url: r.url, person: r.person, payload: r.payload })), ctx); db.exec('COMMIT'); }
    catch (e) { try { db.exec('ROLLBACK'); } catch (e2) { /* none left */ } throw e; }
  } catch (e) { log('signal filing failed:', e.message); }
}

// One envelope = one full snapshot of one source. Throws EnvelopeError (and writes nothing) when it is malformed. One transaction:
// the source rows are replaced, each element is upserted (first_seen_at kept), nothing is deleted. A snapshot older than the
// stored one is skipped. -> { source, status, rows, added, kinds: { kind: n } } or { source, skipped: 'older than the stored snapshot' }
export function ingestEnvelope(db, input, { now = new Date(), log } = {}) {
  const problems = validateEnvelope(input);
  if (problems.length) throw new EnvelopeError(problems);
  const env = normalize(input), { kinds, fields, rows } = flatten(env), at = new Date(now).toISOString();
  const ids = [];
  let added = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    const prior = db.prepare('SELECT fetched_at FROM sources WHERE source = ? LIMIT 1').get(env.source);
    if (prior && prior.fetched_at && env.fetchedAt && Date.parse(env.fetchedAt) < Date.parse(prior.fetched_at)) {
      db.exec('ROLLBACK');
      return { source: env.source, skipped: 'older than the stored snapshot' };
    }
    // The same fetchedAt again: whatever the earlier snapshot held that this one lacks must stop reading as current.
    if (prior && prior.fetched_at === env.fetchedAt) db.prepare("UPDATE signals SET seen_at = 'superseded' WHERE source = ? AND seen_at IS ?").run(env.source, env.fetchedAt);
    const before = db.prepare('SELECT COUNT(*) AS n FROM signals WHERE source = ?').get(env.source).n;
    const up = db.prepare(`INSERT INTO signals (source, org, kind, source_id, person, title, text, url, at, payload, ord, seen_at, first_seen_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source, org, kind, source_id) DO UPDATE SET person = excluded.person, title = excluded.title, text = excluded.text, url = excluded.url,
        at = excluded.at, payload = excluded.payload, ord = excluded.ord, seen_at = excluded.seen_at
      RETURNING id`);
    for (const r of rows) ids.push(up.get(env.source, r.org, r.kind, r.sourceId, r.person || null, r.title || null, r.text || null, r.url || null, r.at || null, r.payload, r.ord, env.fetchedAt, env.fetchedAt || at).id);
    added = db.prepare('SELECT COUNT(*) AS n FROM signals WHERE source = ?').get(env.source).n - before;
    db.prepare('DELETE FROM sources WHERE source = ?').run(env.source);
    const ins = db.prepare('INSERT INTO sources (source, org, status, fetched_at, fetched, errors, meta, orgs, kinds, ingested_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    for (const org of uniq([...SOURCES[env.source].orgs, ...env.orgs])) {
      ins.run(env.source, org, env.status, env.fetchedAt, JSON.stringify(env.fetched), JSON.stringify(env.errors), JSON.stringify(fields), JSON.stringify(env.orgs), JSON.stringify(kinds), at);
    }
    bump(db);
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch (e2) { /* no transaction left */ } throw e; }
  fileTopics(db, ids, rows, env.source, { log });
  const perKind = {}; for (const r of rows) perKind[r.kind] = (perKind[r.kind] || 0) + 1;
  return { source: env.source, status: env.status, rows: rows.length, added, kinds: perKind };
}

// -> { [source]: envelope }, what loadInputsFrom gives for the same files. A source never ingested reads as not connected.
export function readInputs(db) {
  const out = {};
  for (const source of SOURCE_NAMES) {
    const r = db.prepare('SELECT * FROM sources WHERE source = ? ORDER BY org LIMIT 1').get(source);
    if (!r) { out[source] = missing(source); continue; }
    const data = JSON.parse(r.meta || '{}');
    const kinds = JSON.parse(r.kinds || '[]');
    for (const k of kinds) data[k] = [];
    for (const s of db.prepare('SELECT kind, payload FROM signals WHERE source = ? AND seen_at IS ? ORDER BY ord, id').all(source, r.fetched_at)) if (data[s.kind]) data[s.kind].push(JSON.parse(s.payload));
    out[source] = { source, orgs: JSON.parse(r.orgs || '[]'), status: r.status, fetchedAt: r.fetched_at, fetched: JSON.parse(r.fetched || '{}'), errors: JSON.parse(r.errors || '[]'), data };
  }
  return out;
}

// One non-list field of a source's stored snapshot (for example github's `year`), or null. Cheap: no signal rows are read.
export function readSourceField(db, source, key) {
  const r = db.prepare('SELECT meta FROM sources WHERE source = ? ORDER BY org LIMIT 1').get(source);
  if (!r) return null;
  try { const v = JSON.parse(r.meta || '{}')[key]; return v === undefined ? null : v; } catch { return null; }
}

// Plain words become a safe FTS5 query: every word is quoted (so `*`, quotes, colons and punctuation are only text) and matches as
// a prefix; a "quoted phrase" stays a phrase. A bare AND, OR, NOT or NEAR is dropped (words always combine as AND).
// -> '' when nothing searchable is left.
export function ftsQuery(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(/"([^"]*)"|([^\s"]+)/g)) {
    if (m[2] !== undefined && /^(AND|OR|NOT|NEAR)$/.test(m[2])) continue;
    const words = (m[1] ?? m[2]).match(/[\p{L}\p{N}]+/gu) || [];
    if (!words.length) continue;
    out.push(m[1] !== undefined && words.length > 1 ? `"${words.join(' ')}"` : words.map(w => `"${w}"*`).join(' '));
  }
  return out.join(' ');
}

const one = v => (v === undefined || v === null || v === '' ? null : v);

// A search box line -> { text, filters }. Typed filters are pulled out of the text: ticket:DLT-4007, pr:org/repo#12 (or a PR URL),
// branch:name, repo:org/repo, person:name or from:name (the same), in:slack (a source) or in:<area or project> (a topic), since:2026-12-01 or
// since:7d / 2w / 24h. A value with spaces is quoted: from:"Joshua Hynes". A filter with a value that cannot be read stays in the text.
// filters = { refs: [{ kind, value }], source, topic, since (ISO time) }. Pure: nothing here reads the store.
const SOURCE_SET = new Set(SOURCE_NAMES);
const RELATIVE = { h: 3600e3, d: 86400e3, w: 7 * 86400e3 };
export function parseSearch(q, { now = new Date() } = {}) {
  const filters = { refs: [], source: null, topic: null, since: null };
  const text = [];
  for (const m of String(q ?? '').matchAll(/"[^"]*"|(?<!\S)(ticket|pr|branch|repo|person|from|in|since):(?:"([^"]*)"|(\S+))|\S+/g)) {
    if (!m[1]) { text.push(m[0]); continue; }
    const key = m[1], raw = (m[2] ?? m[3] ?? '').trim();
    let ok = true;
    if (!raw) ok = false;
    else if (key === 'ticket') { if (/^[A-Za-z]{2,10}-\d{1,7}$/.test(raw)) filters.refs.push({ kind: 'ticket', value: raw.toUpperCase() }); else ok = false; }
    else if (key === 'pr') { const pr = prRefsIn(raw)[0]; if (pr) filters.refs.push({ kind: 'pr', value: pr }); else ok = false; }
    else if (key === 'repo') filters.refs.push({ kind: 'repo', value: raw.toLowerCase() });
    else if (key === 'branch') filters.refs.push({ kind: 'branch', value: raw });
    else if (key === 'person' || key === 'from') filters.refs.push({ kind: 'person', value: raw });
    else if (key === 'in') { if (SOURCE_SET.has(raw.toLowerCase())) filters.source = raw.toLowerCase(); else filters.topic = raw; }
    else {
      const rel = /^(\d{1,4})([hdw])$/i.exec(raw);
      if (rel) filters.since = new Date(new Date(now).getTime() - Number(rel[1]) * RELATIVE[rel[2].toLowerCase()]).toISOString();
      else if (/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(raw) && !Number.isNaN(Date.parse(raw))) filters.since = raw;
      else ok = false;
    }
    if (!ok) text.push(m[0]);
  }
  return { text: text.join(' '), filters };
}

// Full-text search over every signal, history included, best match first (bm25, title and person weigh more than text).
// `refs` ([{ kind, value }], all must hold) narrows to signals that name those facts; with no text the newest come first.
// `current` says the signal is in the newest snapshot of its source. topics: the areas and projects it is filed under, with why.
// -> [{ id, source, org, kind, person, title, snippet, url, at, seen_at, current, refs: [{ kind, value }], topics: [{ id, name, kind, parent, why }] }]
export function searchSignals(db, q, { source = null, org = null, kind = null, since = null, refs = [], limit = 20 } = {}) {
  const match = ftsQuery(q), wanted = (refs || []).filter(r => r && REF_KINDS.includes(r.kind) && r.value);
  if (!match && !wanted.length) return [];
  const n = Math.min(Math.max(Number(limit) || 20, 1), 100);
  const [s, o, k, t] = [one(source), one(org), one(kind), one(since)];
  const where = ['(? IS NULL OR g.source = ?)', '(? IS NULL OR g.org = ?)', '(? IS NULL OR g.kind = ?)', '(? IS NULL OR COALESCE(g.at, g.first_seen_at) >= ?)'];
  const args = [s, s, o, o, k, k, t, t];
  for (const r of wanted) { where.push('EXISTS (SELECT 1 FROM signal_refs r WHERE r.signal_id = g.id AND r.kind = ? AND r.value = ? COLLATE NOCASE)'); args.push(r.kind, String(r.value)); }
  const current = "g.seen_at IS (SELECT fetched_at FROM sources WHERE source = g.source LIMIT 1) AS current";
  const rows = match
    ? db.prepare(`SELECT g.id, g.source, g.org, g.kind, g.person, g.title, snippet(signals_fts, -1, '[', ']', '…', 14) AS snippet, g.url, g.at, g.seen_at, ${current}
        FROM signals_fts JOIN signals g ON g.id = signals_fts.rowid WHERE signals_fts MATCH ? AND ${where.join(' AND ')}
        ORDER BY bm25(signals_fts, 4.0, 1.0, 2.0), g.id LIMIT ?`).all(match, ...args, n)
    : db.prepare(`SELECT g.id, g.source, g.org, g.kind, g.person, g.title, g.title AS snippet, g.url, g.at, g.seen_at, ${current}
        FROM signals g WHERE ${where.join(' AND ')} ORDER BY COALESCE(g.at, g.first_seen_at) DESC, g.id DESC LIMIT ?`).all(...args, n);
  const topicsOf = db.prepare('SELECT st.topic_id AS id, tp.name, tp.kind, tp.parent, st.why FROM signal_topics st LEFT JOIN topics tp ON tp.id = st.topic_id WHERE st.signal_id = ? ORDER BY st.score DESC, st.topic_id');
  const refsOf = db.prepare('SELECT kind, value FROM signal_refs WHERE signal_id = ? ORDER BY kind, value');
  return rows.map(r => ({
    ...r, org: r.org || null, current: !!r.current,
    refs: refsOf.all(r.id).map(x => ({ kind: x.kind, value: x.value })),
    topics: topicsOf.all(r.id).map(x => ({ id: x.id, name: x.name || x.id, kind: x.kind || null, parent: x.parent || null, why: x.why })),
  }));
}
