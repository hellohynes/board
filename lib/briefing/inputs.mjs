// The briefing's inputs: one envelope per source (briefing/CONTRACT.md section 1), and the table that says what each gave.
// The running board keeps them in SQLite (store.mjs readInputs); loadInputsFrom reads the same envelopes from a folder of
// <source>.json files (tests, the build script's --inputs). Everything after either is pure. A source with no input reads as
// "not connected", never as an empty success.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { orgLabel } from './util.mjs';

// The orgs each source is expected to cover, and how it reads in "Not connected: <Org> <label>".
export const SOURCES = {
  github: { orgs: ['ada', 'dialpad'], label: 'GitHub' },
  linear: { orgs: ['ada'], label: 'Linear' },
  jira: { orgs: ['dialpad'], label: 'Jira' },
  calendar: { orgs: ['dialpad', 'ada'], label: 'calendar' },
  transcripts: { orgs: ['dialpad'], label: 'meeting transcripts' },
  slack: { orgs: ['dialpad', 'ada'], label: 'Slack' },
  drive: { orgs: ['dialpad'], label: 'Drive' },
  confluence: { orgs: ['dialpad'], label: 'Confluence' },
};
export const SOURCE_NAMES = Object.keys(SOURCES);

export const missing = source => ({ source, orgs: [], status: 'not_connected', fetchedAt: null, fetched: { summary: 'no input file', counts: {} }, errors: [`${source}: no input file`], data: {} });
// -> { [source]: envelope }. A file that is not valid JSON is an error envelope, so the table can say why.
export function loadInputsFrom(inputsDir) {
  const out = {};
  for (const source of SOURCE_NAMES) {
    const file = join(inputsDir, `${source}.json`);
    if (!existsSync(file)) { out[source] = missing(source); continue; }
    try {
      const v = JSON.parse(readFileSync(file, 'utf8'));
      out[source] = { ...missing(source), ...v, source, errors: Array.isArray(v.errors) ? v.errors : [], fetched: v.fetched || { summary: '', counts: {} }, data: v.data && typeof v.data === 'object' ? v.data : {} };
    } catch (e) { out[source] = { ...missing(source), status: 'error', errors: [`${source}.json cannot be read: ${e.message}`] }; }
  }
  return out;
}

const envOf = (inputs, source) => (inputs && inputs[source]) || missing(source);
export const isUsable = env => !!env && env.status === 'connected';
// The data of a source, or {} when it is not usable (so no section ever reads guessed or stale content).
export const dataOf = (inputs, source) => { const e = envOf(inputs, source); return isUsable(e) ? e.data || {} : {}; };
export const isConnected = (inputs, source) => isUsable(envOf(inputs, source));
// The orgs a source really covers right now.
export function connectedOrgs(inputs, source) {
  const e = envOf(inputs, source);
  if (!isUsable(e)) return [];
  const listed = Array.isArray(e.orgs) && e.orgs.length ? e.orgs : SOURCES[source].orgs;
  return SOURCES[source].orgs.filter(o => listed.includes(o));
}
// "Ada calendar", "Dialpad Slack": what is missing among these sources, per org. An errored source says so.
export function notConnectedLabels(inputs, sources) {
  const out = [];
  for (const s of sources) {
    const e = envOf(inputs, s), have = connectedOrgs(inputs, s);
    for (const org of SOURCES[s].orgs) if (!have.includes(org)) out.push(`${orgLabel(org)} ${SOURCES[s].label}${e.status === 'error' ? ' (error)' : ''}`);
  }
  return out;
}

// One row per source and org: what the page's source table and sources.md show.
// `runs` (optional, store.mjs readConnectorRuns): for a source a connector refreshes, the row also says when the last attempt was,
// since when the refresh has been failing (staleSince) and why.
export function sourceTable(inputs, runs = {}) {
  const rows = [];
  for (const source of SOURCE_NAMES) {
    const e = envOf(inputs, source), have = connectedOrgs(inputs, source);
    for (const org of SOURCES[source].orgs) {
      const ok = have.includes(org);
      const errors = (e.errors || []).filter(x => { const t = String(x).toLowerCase(); return !SOURCES[source].orgs.some(o => o !== org && t.includes(` ${o}:`) && !t.includes(` ${org}:`)); });
      rows.push({
        source, org, status: ok ? 'connected' : e.status === 'error' ? 'error' : 'not_connected',
        fetchedAt: ok ? e.fetchedAt || null : null, fetched: ok ? (e.fetched && e.fetched.summary) || '' : '', errors,
        ...(runs[source] ? { lastAttemptAt: runs[source].lastAttemptAt, staleSince: runs[source].staleSince || null, refreshError: runs[source].error || null, path: runs[source].path || null } : {}),
      });
    }
  }
  return rows;
}
