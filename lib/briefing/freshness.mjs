// How fresh each source is, and whether it can still be checked. Pure: inputs, connector runs and a clock in, a list out.
//
// The rule (gap plan, section 4): a thing the reader can act on shows when it was last checked, and a source that could not be
// checked is marked, never silently kept and never silently dropped. A failed refresh leaves the last good snapshot in place
// (store.mjs keeps it and connector_runs holds the failure), so the rows stay and this says why they may be out of date.
//
// States: ok (checked recently), stale (nothing failed, but the last check is older than the source's window), failing (the last
// refresh failed: `since` is the first failed attempt of the current streak, `why` the scrubbed reason), off (never connected,
// nothing to say about it).
import { SOURCES, SOURCE_NAMES } from './inputs.mjs';
import { scrubber } from './fetch/common.mjs';

const MIN = 60e3;
// How long a good check is trusted: a few times the source's own poll interval. Slack is read by a model every 30 minutes.
export const STALE_AFTER_MS = { github: 45 * MIN, linear: 45 * MIN, jira: 45 * MIN, calendar: 10 * MIN, confluence: 30 * MIN, slack: 90 * MIN, drive: 90 * MIN, transcripts: 12 * 60 * MIN };
const LABELS = { github: 'GitHub', linear: 'Linear', jira: 'Jira', calendar: 'Calendar', transcripts: 'Meeting recaps', slack: 'Slack', drive: 'Drive', confluence: 'Confluence' };
export const sourceLabel = source => LABELS[source] || source;
const RANK = { ok: 0, off: 0, stale: 1, failing: 2 };
const clean = scrubber();

const iso = ms => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const msOf = v => { const t = Date.parse(v); return Number.isNaN(t) ? null : t; };

// -> [{ source, label, state, asOf, since, why }] for every source, in the order of SOURCE_NAMES.
export function sourceHealth(inputs = {}, runs = {}, nowMs = Date.now()) {
  return SOURCE_NAMES.map(source => {
    const env = inputs[source] || {}, run = runs[source] || null;
    const connected = env.status === 'connected';
    const asOf = connected ? env.fetchedAt || null : (run && run.lastOkAt) || null;
    const base = { source, label: sourceLabel(source), asOf };
    if (run && run.staleSince) return { ...base, state: 'failing', since: run.staleSince, why: clean(run.error || 'the last refresh failed') };
    if (env.status === 'error') return { ...base, state: 'failing', since: env.fetchedAt || null, why: clean((env.errors || [])[0] || 'the last refresh failed') };
    if (!connected) return { ...base, state: 'off', since: null, why: '' };
    const age = nowMs - (msOf(asOf) ?? nowMs);
    const limit = STALE_AFTER_MS[source] || 60 * MIN;
    if (asOf && age > limit) return { ...base, state: 'stale', since: iso(msOf(asOf) + limit), why: 'not checked recently' };
    return { ...base, state: 'ok', since: null, why: '' };
  });
}

// The freshness a row carries: the worst state among the systems it was built from, and the oldest check among them.
// Systems with no health entry (the board itself, the holding list) are live and ignored. -> { source, label, state, asOf, since, why } or null.
export function rowFreshness(health, systems) {
  const by = new Map((health || []).map(h => [h.source, h]));
  const list = [...new Set(systems || [])].map(s => by.get(s)).filter(h => h && h.state !== 'off');
  if (!list.length) return null;
  const worst = list.reduce((a, b) => (RANK[b.state] > RANK[a.state] ? b : a));
  const oldest = list.map(h => h.asOf).filter(Boolean).sort()[0] || null;
  return { source: worst.source, label: worst.label, state: worst.state, asOf: oldest, since: worst.since || null, why: worst.why || '' };
}

export { SOURCES };
