// scribe.config.json (which model writes the card text) and scribe-state.json (hashes of what each card was last written from, and a log of every model call).
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { validateAgainst } from './validate.mjs';
import { isCardFileId } from './cardfiles.mjs';

export const DEFAULTS = { provider: 'claude', model: 'claude-haiku-5-5', effort: 'low', maxCallsPerHour: 30, perCardMinutes: 5, sweepMinutes: 10, timeoutSeconds: 90, retryDelaySeconds: 4 };
const HOUR = 3600e3;
const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch (e) { return null; } };

// -> { config, error }. A missing file means the defaults; a bad one means the defaults plus an error to show.
export function loadConfig(dir) {
  const f = join(dir, 'scribe.config.json');
  if (!existsSync(f)) return { config: { ...DEFAULTS } };
  const j = readJson(f);
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { config: { ...DEFAULTS }, error: 'scribe.config.json is not valid JSON' };
  const errs = validateAgainst(j, 'scribeConfig');
  if (errs.length) return { config: { ...DEFAULTS }, error: 'scribe.config.json: ' + errs[0] };
  const config = { ...DEFAULTS, ...j };
  if (config.provider === 'command' && !(config.command && config.command.length)) return { config: { ...DEFAULTS }, error: 'scribe.config.json: provider "command" needs a command list' };
  return { config };
}
export const killSwitch = dir => existsSync(join(dir, 'scribe.off'));

export function loadState(dir) {
  const j = readJson(join(dir, 'scribe-state.json'));
  return j && typeof j === 'object' && j.hashes && Array.isArray(j.calls) ? j : { version: 1, hashes: {}, calls: [], failures: [], tickAt: null };
}
export function saveState(dir, st, now = Date.now()) {
  st.calls = st.calls.filter(c => now - Date.parse(c.at) < 24 * HOUR).slice(-400); st.failures = (st.failures || []).filter(c => now - Date.parse(c.at) < 24 * HOUR).slice(-50);
  const f = join(dir, 'scribe-state.json'), tmp = f + '.tmp'; writeFileSync(tmp, JSON.stringify(st, null, 1) + '\n'); renameSync(tmp, f);
}
// A failure is resolved once a later write for the same card succeeded (a success call, or a stored hash newer than the failure).
export const openFailures = st => (st.failures || []).filter(f => isCardFileId(f.card) && !st.calls.some(c => c.card === f.card && c.ok === true && Date.parse(c.at) > Date.parse(f.at)) && !(st.hashes[f.card] && Date.parse(st.hashes[f.card].at) > Date.parse(f.at)));
export const callsInLastHour = (st, now = Date.now()) => st.calls.filter(c => now - Date.parse(c.at) < HOUR);

// What the page footer and banner show. No file access beyond the three small files above.
export function scribeStatus(dir, now = Date.now()) {
  const st = loadState(dir), { config, error } = loadConfig(dir), hour = callsInLastHour(st, now);
  const warnings = [];
  if (error) warnings.push(error);
  const fails = openFailures(st).filter(f => now - Date.parse(f.at) < HOUR); // shown for an hour, unless a later write for the same card succeeded
  const seen = new Set(); for (const f of fails.slice().reverse()) if (!seen.has(f.card) && seen.size < 3) { seen.add(f.card); warnings.push(`The card writer could not update "${f.card}": ${f.error} (the old text stays)`); }
  const cost = hour.reduce((n, c) => n + (typeof c.cost === 'number' ? c.cost : 0), 0), anyCost = hour.some(c => typeof c.cost === 'number');
  return { on: !killSwitch(dir), running: !!st.tickAt && now - Date.parse(st.tickAt) < 3 * 60e3, provider: config.provider, model: config.model, effort: config.effort,
    callsLastHour: hour.length, maxCallsPerHour: config.maxCallsPerHour, tokensLastHour: hour.reduce((n, c) => n + (c.inTok || 0) + (c.outTok || 0), 0), costLastHour: anyCost ? Math.round(cost * 1e5) / 1e5 : null,
    lastCallAt: hour.length ? hour[hour.length - 1].at : (st.calls.length ? st.calls[st.calls.length - 1].at : null), warnings };
}
