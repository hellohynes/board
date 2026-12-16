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
import { ingestEnvelope, recordConnectorRun, readSourceField } from '../store.mjs';

export const SOURCES = ['github', 'linear', 'jira'];
const ORGS = { github: ['ada', 'dialpad'], linear: ['ada'], jira: ['dialpad'] };

// Temp file then rename, so a reader never sees half a file. Mode 0600: the content is personal.
export function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, file);
}

const hasGoodSnapshot = (db, source) => { const r = db.prepare('SELECT status FROM sources WHERE source = ? LIMIT 1').get(source); return !!r && r.status === 'connected'; };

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
    // The stored snapshot's year chart, so the fetcher can keep its once-a-day read.
    github: () => (deps.fetchGithub || fetchGithub)({ run: deps.run || defaultRun, now, sleep, prevYear: deps.prevYear !== undefined ? deps.prevYear : db ? readSourceField(db, 'github', 'year') : null }),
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
      try {
        // A failed fetch never replaces a good snapshot: the rows stay, the failure is recorded (connector_runs: stale since the first failed
        // attempt, the scrubbed reason) and the page marks them as not checked. With no good snapshot yet, the failure itself is stored so the
        // source table can say why.
        if ((env.status === 'error' || env.status === 'not_connected') && hasGoodSnapshot(db, source)) {
          recordConnectorRun(db, source, { at: now(), ok: false, error: scrubber()((env.errors || []).join(' | ') || `${source}: ${env.status}`), path: 'direct' });
          result.kept = true;
        } else {
          result.ingested = ingestEnvelope(db, env);
          if (env.status === 'connected' && !result.ingested.skipped) recordConnectorRun(db, source, { at: now(), ok: true, records: result.ingested.rows, path: 'direct' });
        }
      }
      catch (e) {
        result.status = 'error'; result.errors = [...(env.errors || []), `${source}: not stored: ${scrubber()((e && e.message) || e)}`];
        try { recordConnectorRun(db, source, { at: now(), ok: false, error: result.errors.join(' | '), path: 'direct' }); } catch (e2) { /* the store itself is unavailable: the failure is only in the result */ }
      }
    }
    results[source] = result;
  }
  return results;
}
