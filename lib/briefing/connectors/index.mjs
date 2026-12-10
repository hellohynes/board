// Refreshes the briefing sources that only a connector can read (calendar, Slack, Drive, Confluence, meeting recaps) by asking a
// headless, read-only `claude -p` run for them, then checking the answer before it goes anywhere. The server and the CLI
// (bin/briefing-connectors.mjs) both call runConnectors.
//
// Rules this file keeps:
// - a run's answer is stored only after it parsed, passed the envelope validator and the source's own record checks, and was not empty;
// - anything else (crash, timeout, bad JSON, empty) leaves the last good snapshot alone and records the error and the stale-since time;
// - the model never sets source, orgs, fetchedAt or org: code does;
// - one run at a time, across processes, through a lock file.
// Two ways to start a refresh: on the Now panel opening (selectOnOpen: sources whose last success is older than staleMs, a failed one
// retried at most every RETRY_MS) and, only when switched on, a timer (dueSources).
import { mkdirSync, writeFileSync, readFileSync, unlinkSync, renameSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { ingestEnvelope, recordConnectorRun, readConnectorRuns, validateEnvelope } from '../store.mjs';
import { scrubber } from '../fetch/common.mjs';
import { runClaude as defaultRunClaude, mcpStatus as defaultMcpStatus } from './claude.mjs';
import { parseAnswer, isObj } from './common.mjs';
import { DIRECT, runDirect } from '../direct.mjs';
import calendar from './calendar.mjs';
import slack from './slack.mjs';
import drive from './drive.mjs';
import confluence from './confluence.mjs';
import transcripts from './transcripts.mjs';

export const CONNECTORS = { calendar, slack, drive, confluence, transcripts };
export const CONNECTOR_NAMES = Object.keys(CONNECTORS);

const clean = scrubber();
const writeAtomic = (file, text) => { mkdirSync(dirname(file), { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; writeFileSync(tmp, text, { mode: 0o600 }); renameSync(tmp, file); };

// One login's answer -> { org, records, checked, data, notes, usage } or throws why it cannot be used.
function readAnswer(def, login, text) {
  const a = parseAnswer(text);
  if (a.status === 'not_connected') throw Object.assign(new Error(`not connected: ${clean((a.errors || []).join('; ')) || 'the tools were not available'}`), { notConnected: true });
  if (a.status !== 'connected') throw new Error(`the model answered status ${JSON.stringify(a.status)}: ${clean((a.errors || []).join('; '))}`);
  if (!isObj(a.data)) throw new Error('the answer has no data object');
  const { problems, notes } = def.check(a.data);
  if (problems.length) throw new Error(`malformed answer: ${problems.slice(0, 5).join('; ')}${problems.length > 5 ? ` (+${problems.length - 5} more)` : ''}`);
  const data = {};
  for (const k of def.arrays) data[k] = (Array.isArray(a.data[k]) ? a.data[k] : []).map(el => (isObj(el) ? { ...el, org: login.org } : el));
  const records = def.primary.reduce((n, k) => n + data[k].length, 0);
  const checked = Number(a.checked);
  if (!records && !(checked > 0)) throw new Error('empty result: nothing was returned and nothing was checked');
  return { org: login.org, data, records, checked, notes: [...notes, ...(Array.isArray(a.errors) ? a.errors.map(e => clean(e)) : [])].map(n => (n.startsWith(def.source) ? n : `${def.source} ${login.org}: ${n}`)) };
}

// One source, every login. Never throws for a source problem: -> { source, ok: true, envelope, records, ... } or { source, ok: false, error }.
export async function runSource(def, { now, deps = {}, mcp }) {
  const t0 = Date.now(), at = new Date(now()).toISOString();
  const runClaude = deps.runClaude || defaultRunClaude;
  const parts = [], failures = [], notConnected = [];
  let turns = 0, tokens = 0;
  for (const login of def.logins) {
    try {
      const status = await mcp(login);
      const missing = def.connectors.filter(c => !status[c]);
      if (missing.length) { notConnected.push({ org: login.org, error: `${def.source} ${login.org}: not connected (${missing.join(', ')})` }); continue; }
      const r = await runClaude({ prompt: def.prompt({ now: at, login }), model: def.model, allow: def.tools.allow, deny: def.tools.deny, timeoutMs: def.timeoutMs, configDir: login.configDir, maxBudgetUsd: def.maxBudgetUsd });
      turns += r.turns || 0; tokens += r.tokens || 0;
      parts.push(readAnswer(def, login, r.text));
    } catch (e) {
      // The preflight can say "connected" for a login whose tools a headless run still cannot load: what the model found wins.
      if (e && e.notConnected) notConnected.push({ org: login.org, error: `${def.source} ${login.org}: ${clean(e.message)}` });
      else failures.push(`${def.source} ${login.org}: ${clean(e && e.message)}`);
    }
  }
  const base = { source: def.source, model: def.model, durationMs: Date.now() - t0, turns, tokens };
  if (!parts.length && (failures.length || !notConnected.length)) return { ...base, ok: false, error: failures.join(' | ') || 'no login to run' };
  const orgs = parts.map(p => p.org);
  const data = {}, counts = {};
  for (const k of def.arrays) { data[k] = parts.flatMap(p => p.data[k]); counts[k] = data[k].length; }
  const errors = [...notConnected.map(n => n.error), ...failures, ...parts.flatMap(p => p.notes)];
  const envelope = parts.length
    ? { source: def.source, orgs, status: 'connected', fetchedAt: at, fetched: { summary: `${def.summary(counts)} (${orgs.join(', ')})`, counts }, errors, data }
    : { source: def.source, orgs: [], status: 'not_connected', fetchedAt: at, fetched: { summary: 'not connected', counts: {} }, errors, data: {} };
  const problems = validateEnvelope(envelope);
  if (problems.length) return { ...base, ok: false, error: `envelope refused: ${problems.join('; ')}` };
  return { ...base, ok: true, envelope, records: def.primary.reduce((n, k) => n + (data[k] ? data[k].length : 0), 0) };
}

// A lock file shared by every process that refreshes (the server and the CLI). Stale after `staleMs` or when its owner is gone.
export function takeLock(file, { staleMs = 20 * 60e3, now = Date.now } = {}) {
  mkdirSync(dirname(file), { recursive: true });
  for (let i = 0; i < 2; i += 1) {
    try { writeFileSync(file, JSON.stringify({ pid: process.pid, at: now() }), { flag: 'wx', mode: 0o600 }); return () => { try { unlinkSync(file); } catch (e) { /* already gone */ } }; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let held = null; try { held = JSON.parse(readFileSync(file, 'utf8')); } catch (e2) { /* unreadable: treat as stale */ }
      const alive = held && (() => { try { process.kill(held.pid, 0); return true; } catch (e3) { return e3.code === 'EPERM'; } })();
      if (held && alive && now() - held.at < staleMs) return null;
      try { unlinkSync(file); } catch (e4) { /* someone else cleared it */ }
    }
  }
  return null;
}

// Which sources are due: never tried, or last tried at least their interval ago (a minute of slack so a tick a little early still runs).
export function dueSources(db, nowMs, only = CONNECTOR_NAMES) {
  const runs = readConnectorRuns(db);
  return only.filter(s => { const r = runs[s]; return !r || nowMs - Date.parse(r.lastAttemptAt) >= CONNECTORS[s].intervalMs - 60e3; });
}

export const RETRY_MS = 5 * 60e3;
// The sources an open of the Now panel should refresh, fastest first (calendar drives declined meetings). A source is wanted when it never
// succeeded, its last attempt failed, or its last success is older than staleMs; a failed one waits RETRY_MS since its last attempt.
// `force` wants every named source regardless. -> ['calendar', 'slack', ...]
// A source with a direct fetcher (`direct: true`) is cheap, so it is wanted again after a minute or so, not after the model's window.
export function selectOnOpen(db, nowMs, { only, force = false, direct = false } = {}) {
  const runs = readConnectorRuns(db);
  const names = (Array.isArray(only) && only.length ? only : CONNECTOR_NAMES).filter(s => CONNECTORS[s]);
  return CONNECTOR_NAMES.filter(s => names.includes(s)).filter(s => {
    if (force) return true;
    const r = runs[s];
    if (!r) return true;
    const failed = !!r.staleSince;
    if (failed && nowMs - Date.parse(r.lastAttemptAt) < RETRY_MS) return false;
    return failed || !r.lastOkAt || nowMs - Date.parse(r.lastOkAt) >= (direct && DIRECT[s] ? DIRECT[s].staleMs : CONNECTORS[s].staleMs);
  });
}

// Puts a good envelope in the store (and next to the other envelopes), or in a dry run into `out`. Sets r.ok false when it cannot.
function store(r, { db, dir, dryRun, out }) {
  try {
    if (dryRun) writeAtomic(join(out, `${r.source}.json`), JSON.stringify(r.envelope, null, 2) + '\n');
    else {
      ingestEnvelope(db, r.envelope);
      writeAtomic(join(dir, 'briefing-inputs', 'ingested', `${r.source}.json`), JSON.stringify(r.envelope, null, 2) + '\n');
    }
  } catch (e) { r.ok = false; r.error = `not stored: ${clean(e && e.message)}`; delete r.envelope; }
}
const record = (db, now, r) => { try { recordConnectorRun(db, r.source, { at: now(), ok: r.ok, error: r.error, durationMs: r.durationMs, records: r.records, model: r.model, turns: r.turns, tokens: r.tokens, path: r.path }); } catch (e) { r.recordError = clean(e && e.message); } };

// The background poll of the direct sources: no model, no lock (a long headless run must not hold it up), never a fallback.
// Only a success is recorded, so a failing poll cannot hide the stale-since and retry timing of the refresh that opens the Now panel.
// -> [{ source, path: 'direct', ok, ... }]
export async function pollDirect({ db, dir, only = Object.keys(DIRECT), deps = {} } = {}) {
  const now = deps.now || Date.now, results = [];
  for (const source of only.filter(s => DIRECT[s])) {
    const r = await runDirect(source, { db, now, deps });
    if (r.ok) store(r, { db, dir });
    if (r.ok) record(db, now, r);
    results.push(r);
  }
  return results;
}

// onProgress({ source, phase: 'start' | 'end', ok }) lets a caller show what is running.
// opts: { db, dir (board dir), only: ['calendar'] | 'due' | undefined (all), dryRun, out (dry-run folder), force, direct, deps: { now, runClaude, mcpStatus, lockFile, fetchDirect } }
// `direct` (the server and the CLI turn it on): a source with a direct fetcher (calendar, confluence) is read from its API first, which costs no
// tokens; the headless run is the fallback only when the direct read says the login is the problem, and then only when the last good snapshot is
// older than the model run's own window (or `force`). Direct reads run before the lock is taken, so a long model run never delays them.
// -> { skipped: 'locked' } or { results: [{ source, ok, path, ... }] }. A dry run reads and validates but touches neither the store nor briefing-inputs.
export async function runConnectors({ db, dir, only, dryRun = false, out, onProgress, force = false, direct = false, deps = {} } = {}) {
  if (!dryRun && !db) throw new Error('runConnectors needs a store (db), or dryRun');
  if (dryRun && !out) throw new Error('a dry run needs an output folder');
  const now = deps.now || Date.now;
  const names = only === 'due' ? dueSources(db, now()) : (Array.isArray(only) ? only : typeof only === 'string' ? only.split(',') : CONNECTOR_NAMES).map(s => s.trim()).filter(Boolean);
  const results = [], headless = [];
  const useDirect = s => (direct || (deps.fetchDirect && deps.fetchDirect[s])) && DIRECT[s];
  for (const source of names) {
    if (!CONNECTORS[source] || !useDirect(source)) { headless.push(source); continue; }
    if (onProgress) onProgress({ source, phase: 'start' });
    const r = await runDirect(source, { db, now, deps });
    if (r.ok) store(r, { db, dir, dryRun, out });
    if (r.ok || !r.auth) {
      if (!dryRun) record(db, now, r);
      results.push(r);
      if (onProgress) onProgress({ source, phase: 'end', ok: r.ok });
      continue;
    }
    // The login is the problem. Fall back to the model run unless a good snapshot younger than its window already stands.
    const last = db ? readConnectorRuns(db)[source] : null;
    if (!force && last && last.lastOkAt && now() - Date.parse(last.lastOkAt) < CONNECTORS[source].staleMs) {
      results.push({ ...r, skipped: 'login expired; the last good snapshot is recent enough, no model run' });
      if (onProgress) onProgress({ source, phase: 'end', ok: false });
      continue;
    }
    headless.push(source);
  }
  if (!headless.length) return { results };
  const release = dryRun ? () => {} : takeLock(deps.lockFile || join(dir, 'briefing-inputs', '.connectors.lock'), { now });
  if (!release) return results.length ? { skipped: 'locked', results } : { skipped: 'locked' };
  const statusCache = new Map(); // one `claude mcp list` per login per cycle
  const mcp = login => {
    const key = login.configDir || 'default';
    if (!statusCache.has(key)) statusCache.set(key, (deps.mcpStatus || defaultMcpStatus)({ configDir: login.configDir }));
    return statusCache.get(key);
  };
  try {
    for (const source of headless) {
      const def = CONNECTORS[source];
      if (!def) { results.push({ source, ok: false, error: `unknown source ${source}` }); continue; }
      if (onProgress) onProgress({ source, phase: 'start' });
      const r = { ...(await runSource(def, { now, deps, mcp })), path: 'connector' };
      if (r.ok) store(r, { db, dir, dryRun, out });
      if (!dryRun) record(db, now, r);
      results.push(r);
      if (onProgress) onProgress({ source, phase: 'end', ok: r.ok });
    }
  } finally { release(); }
  return { results };
}
