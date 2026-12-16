#!/usr/bin/env node
// The quality check for the Now-panel summary writer: runs the cases in test/fixtures/summary-cases.json (the shape of real board states, with
// ids, effort names and titles replaced by fake ones) through the model path the scribe uses, and counts how many answers pass the same rules the
// server applies before storing one (valid JSON, every number, name and day in the facts, a headline, a cited card when any waits).
// Usage: node bin/summary-check.mjs [--model claude-haiku-5-5] [--effort low] [--json]   (calls the model once per case, twice when it is rejected)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { callModel } from '../lib/model.mjs';
import { inputFromFacts, promptFor, parseAnswer, validateAnswer, SYSTEM, NoteRejected } from '../lib/briefing/summary.mjs';
import { DEFAULTS } from '../lib/scribestate.mjs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const cfg = { ...DEFAULTS, provider: 'claude', model: arg('model', DEFAULTS.model), effort: arg('effort', DEFAULTS.effort), system: SYSTEM };
const cases = JSON.parse(readFileSync(fileURLToPath(new URL('../test/fixtures/summary-cases.json', import.meta.url)), 'utf8'));
const rows = [];
for (const [i, c] of cases.entries()) {
  const input = inputFromFacts(c.facts);
  let reason = '', ok = false, answer = null, tries = 0;
  for (let n = 1; n <= 2 && !ok; n++) {
    tries = n;
    try { const m = await callModel(cfg, promptFor(input, reason)); answer = validateAnswer(parseAnswer(m.text), input); ok = true; }
    catch (e) { reason = e instanceof NoteRejected ? e.reason : String(e.message || e).slice(0, 160); if (!(e instanceof NoteRejected)) break; }
  }
  rows.push({ case: i + 1, ok, tries, reason: ok ? '' : reason, headline: answer ? answer.headlines[0][0].t : '', summary: answer ? answer.summary.map(s => s.t + (s.cites.length ? `[${s.cites.length}]` : '')).join('') : '' });
  console.error(`${String(i + 1).padStart(2)} ${ok ? 'pass' : 'FAIL'} (try ${tries})${ok ? '' : ': ' + reason}`);
}
const first = rows.filter(r => r.ok && r.tries === 1).length, all = rows.filter(r => r.ok).length;
if (process.argv.includes('--json')) console.log(JSON.stringify(rows, null, 1));
console[process.argv.includes("--json") ? "error" : "log"](`${cfg.model} (${cfg.effort}): ${all}/${rows.length} pass, ${first}/${rows.length} on the first try`);
