// Runs the developer-system fetchers and hands each envelope (briefing/CONTRACT.md section 1) to the store (`db`, through
// ingestEnvelope) and/or writes it as a file (`out`, for tests and for connector hand-offs).
// Always resolves: a fetcher that throws becomes an error envelope, so one source never blocks the others.
import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { run as defaultRun } from '../../hc.mjs';
import { linearKey as defaultLinearKey } from '../../linear.mjs';
import { fetchGithub } from './github.mjs';
import { fetchLinear } from './linear.mjs';
import { fetchJira } from './jira.mjs';
import { envelope, scrubber } from './common.mjs';
import { ingestEnvelope } from '../store.mjs';

export const SOURCES = ['github', 'linear', 'jira'];
const ORGS = { github: ['ada', 'dialpad'], linear: ['ada'], jira: ['dialpad'] };

// Temp file then rename, so a reader never sees half a file. Mode 0600: the content is personal.
export function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
}

const parseOnly = only => {
  const list = Array.isArray(only) ? only : typeof only === 'string' ? only.split(',') : SOURCES;
  return list.map(s => String(s).trim()).filter(Boolean);
};

export async function runAll({ out, db, only, deps = {} } = {}) {
  if (!out && !db) throw new Error('runAll needs a store (db) or an output folder (out)');
  const now = deps.now || Date.now;
  const sleep = deps.sleep;
  const sources = parseOnly(only);
  if (out) mkdirSync(out, { recursive: true });
  const fetchers = {
    github: () => (deps.fetchGithub || fetchGithub)({ run: deps.run || defaultRun, now, sleep }),
    linear: () => (deps.fetchLinear || fetchLinear)({ key: deps.linearKey !== undefined ? deps.linearKey : defaultLinearKey(), fetchImpl: deps.fetchImpl, now, sleep }),
    jira: () => (deps.fetchJira || fetchJira)({ fetchImpl: deps.fetchImpl, now, sleep, ...(deps.jira || {}) }),
  };
  const results = {};
  for (const source of sources) {
    if (!fetchers[source]) { results[source] = { status: 'error', file: null, errors: [`unknown source ${source}`] }; continue; }
    let env;
    try { env = await fetchers[source](); } catch (e) { env = envelope({ source, orgs: ORGS[source], status: 'error', now, summary: 'fetcher crashed', errors: [`${source}: ${scrubber()((e && e.message) || e)}`] }); }
    const result = { status: env.status, file: null, counts: env.fetched && env.fetched.counts, summary: env.fetched && env.fetched.summary, errors: env.errors };
    if (out) { result.file = join(out, `${source}.json`); writeAtomic(result.file, JSON.stringify(env, null, 2) + '\n'); }
    if (db) {
      try { result.ingested = ingestEnvelope(db, env); }
      catch (e) { result.status = 'error'; result.errors = [...(env.errors || []), `${source}: not stored: ${scrubber()((e && e.message) || e)}`]; }
    }
    results[source] = result;
  }
  return results;
}
