// The sources that can be read straight from an API, with no model run: what each one is, how often it is worth asking, and how
// to run it into a snapshot. lib/briefing/connectors/index.mjs runs these first and falls back to the headless run only when the
// login is the problem; the server polls them cheaply in the background.
//
// A direct run never stores a failed or empty answer, and a snapshot of another org that this fetcher does not cover (Ada's
// calendar, say) is carried over so a dialpad-only read cannot erase it.
import { readInputs, validateEnvelope } from './store.mjs';
import { envelope, scrubber } from './fetch/common.mjs';
import { fetchGcal } from './fetch/gcal.mjs';
import { fetchConfluence } from './fetch/confluence.mjs';

const clean = scrubber();

export const DIRECT = {
  calendar: {
    source: 'calendar', orgs: ['dialpad'], primary: ['events'], fetch: fetchGcal, staleMs: 60e3, pollMs: 2 * 60e3,
    // Google listing nothing at all for a five-day window (it always holds a working-location entry) means the read went wrong.
    isEmpty: env => !(env.fetched.counts && env.fetched.counts.listed > 0),
  },
  // A successful search that finds nothing is a real answer here: mentions age out of the 14-day window.
  confluence: { source: 'confluence', orgs: ['dialpad'], primary: ['mentions'], fetch: fetchConfluence, staleMs: 5 * 60e3, pollMs: 10 * 60e3, isEmpty: () => false },
};
export const DIRECT_NAMES = Object.keys(DIRECT);

// Records of orgs this fetch does not cover stay, so reading one login never drops another's.
export function keepOtherOrgs(env, prior) {
  if (!prior || prior.status !== 'connected') return env;
  const other = (prior.orgs || []).filter(o => !env.orgs.includes(o));
  if (!other.length) return env;
  const data = { ...env.data };
  for (const k of Object.keys(data)) if (Array.isArray(data[k])) data[k] = [...data[k], ...(((prior.data || {})[k]) || []).filter(r => r && other.includes(r.org))];
  return { ...env, orgs: [...env.orgs, ...other], data };
}

// One direct source -> { source, path: 'direct', ok, envelope?, records?, auth?, error?, durationMs }. Never throws.
// `auth` is true when the login is the problem (the caller may fall back to the connector run); any other failure is not retried that way.
export async function runDirect(source, { db, now = Date.now, deps = {} } = {}) {
  const def = DIRECT[source], t0 = Date.now();
  const base = () => ({ source, path: 'direct', durationMs: Date.now() - t0 });
  let env;
  try { env = await (deps.fetchDirect && deps.fetchDirect[source] ? deps.fetchDirect[source] : def.fetch)({ now, ...((deps.direct || {})[source] || {}) }); }
  catch (e) { env = envelope({ source, orgs: def.orgs, status: 'error', now, summary: 'fetcher crashed', errors: [`${source}: ${clean(e && e.message)}`] }); }
  const why = (env.errors || []).join(' | ');
  if (env.status === 'not_connected') return { ...base(), ok: false, auth: true, error: why || `${source}: not connected` };
  if (env.status !== 'connected') return { ...base(), ok: false, error: why || `${source}: failed` };
  const problems = validateEnvelope(env);
  if (problems.length) return { ...base(), ok: false, error: `envelope refused: ${problems.join('; ')}` };
  if (def.isEmpty(env)) return { ...base(), ok: false, error: `${source}: empty result, kept the last good snapshot` };
  let out = env;
  if (db) { try { out = keepOtherOrgs(env, readInputs(db)[source]); } catch { out = env; } }
  const records = def.primary.reduce((n, k) => n + (Array.isArray(out.data[k]) ? out.data[k].length : 0), 0);
  return { ...base(), ok: true, envelope: out, records };
}
