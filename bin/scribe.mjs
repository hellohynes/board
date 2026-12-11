#!/usr/bin/env node
// The card scribe. Reads facts (events.jsonl, stream files, live.json), and when a card's inputs changed asks a cheap model to write its text into cards/<id>.json.
//   node bin/scribe.mjs                 watch and update (run it as an hc terminal named board-scribe)
//   node bin/scribe.mjs once [--max N]  one pass
//   node bin/scribe.mjs sweep [--dry]   cards for every PR of yours that is open or merged in the last 7 days and has none (the watcher does this every 10 minutes)
//   node bin/scribe.mjs seed [--max N] [--dry] [--no-model]   create cards for open PRs and active streams with no card, then write their text (at most N model calls)
//   node bin/scribe.mjs compare [--cards a,b,c] [--n 5] [--out file.md]   the same cards through claude and codex, nothing written to the board
//   node bin/scribe.mjs status
// Kill switch: create scribe.off in the board folder. Model, effort and limits: scribe.config.json (see README). BOARD_DIR, BOARD_STREAMS override the defaults.
import { watch, existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tick, gatherContext, cardInputs, buildPrompt, loadStyle, parseModelText, validateModelOutput, candidateIds } from '../lib/scribe.mjs';
import { callModel } from '../lib/model.mjs';
import { loadConfig, loadState, scribeStatus, DEFAULTS } from '../lib/scribestate.mjs';
import { listMyPrs, planSeed, applySeed } from '../lib/seed.mjs';
import { openDb, storeIsSource } from '../lib/db.mjs';
import { linksFromEvents } from '../lib/prlinks.mjs';

const HERE = fileURLToPath(new URL('..', import.meta.url));
const dir = resolve(process.env.BOARD_DIR || HERE), streamsDir = resolve(process.env.BOARD_STREAMS || join(homedir(), 'notes', 'memory', 'streams'));
// With BOARD_STORE=sqlite, or a board.db beside the board, the card text is written as a tasks row instead of cards/<id>.json.
const storeDb = (() => { if (!storeIsSource(dir)) return null; const f = resolve(process.env.BOARD_DB || join(dir, 'board.db')); return existsSync(f) ? openDb(f) : null; })();
const [mode = 'run', ...rest] = process.argv.slice(2);
const flag = (n, d) => { const i = rest.indexOf('--' + n); return i < 0 ? d : (rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[i + 1] : true); };
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), 'scribe:', ...a);
const deps = extra => ({ dir, streamsDir, db: storeDb, log, callModel: (cfg, prompt) => callModel(cfg, prompt), ...extra });
const money = c => (c == null ? 'n/a' : '$' + c.toFixed(5));

// The sweep: every open PR of yours gets a card (or joins the card of its effort). A merged PR only joins a card that already matches it; it never gets a card of its own.
// Open-PR cards and stream cards get their text from the normal pass, within the hourly limit. Safe to run any time; existing cards are never overwritten.
async function sweep({ dry = false } = {}) {
  const { prs, errors } = await listMyPrs();
  errors.forEach(e => log('gh:', e));
  if (errors.length >= 5 && !prs.length) { log('sweep skipped: GitHub is not answering'); return { items: [], created: 0 }; } // never plan from a half-read list
  const ctx = gatherContext({ dir, streamsDir, db: storeDb });
  const plan = planSeed({ prs, boardCards: ctx.board.cards, fileCards: [...ctx.files.values()].map(f => f.card), streams: ctx.streams, streamCards: false, mergedCards: false, effortCards: ctx.effortCards || [], links: linksFromEvents(ctx.events), archived: ctx.archivedIds || new Set() });
  const open = prs.filter(p => p.state === 'open').length;
  if (plan.items.length || dry) log(`sweep: ${open} open and ${prs.length - open} recently merged PRs; ${plan.items.length} new cards or additions planned, ${plan.skipped.length} already covered`);
  plan.items.forEach(i => log(`  + ${i.attach || i.link ? `${(i.attach || i.link).cardId} gets #${(i.attach || i.link).pr.n} (${(i.attach || i.link).pr.state})` : `${i.card.id} [${i.card.stream}] ${i.card.title}`}`));
  if (dry) return { items: plan.items, created: 0 };
  const created = applySeed(dir, plan.items, new Date(), { streamsDir, log, db: storeDb });
  if (created) log(`sweep wrote ${created}`);
  return { items: plan.items, created };
}

async function seed() {
  const { items } = await sweep({ dry: flag('dry', false) });
  if (flag('dry', false)) return;
  if (flag('no-model', false)) { log('--no-model: cards and facts written, no model called (run `once` to write the text)'); return; }
  const r = await tick(deps({ only: items.filter(i => i.card && !i.noModel).map(i => i.card.id), maxCalls: Number(flag('max', 20)) }));
  log(`seed pass: ${r.called.length} model calls, ${r.failed.length} failed, ${r.skipped.length} left for later`);
}

async function compare() {
  const ctx = gatherContext({ dir, streamsDir, db: storeDb }), style = loadStyle(dir), n = Number(flag('n', 5));
  const ids = String(flag('cards', '')).split(',').filter(Boolean), pick = ids.length ? ids : candidateIds(ctx).filter(id => ctx.events.some(e => e.card === id)).slice(0, n);
  const cfgs = [{ provider: 'claude', model: 'claude-haiku-5-5', effort: 'low' }, { provider: 'codex', model: 'gpt-6-luna', effort: 'low' }].map(c => ({ ...DEFAULTS, ...c }));
  const lines = ['# Scribe model comparison', '', `Same prompt, same facts, ${pick.length} cards. Nothing was written to the board.`, ''], tot = cfgs.map(() => ({ ms: 0, inTok: 0, outTok: 0, cost: 0, ok: 0, n: 0 }));
  for (const id of pick) {
    const inp = cardInputs(ctx, id), prompt = buildPrompt(style, inp);
    lines.push(`## ${id}`, '', 'Facts given:', '', '```json', JSON.stringify(inp.facts.events.map(e => e.facts)), '```', '');
    for (const [i, cfg] of cfgs.entries()) {
      let row;
      try {
        const m = await callModel(cfg, prompt), v = validateModelOutput(parseModelText(m.text), m.text);
        row = { ...m, valid: !v.error, why: v.error, fields: v.fields };
      } catch (e) { row = { ms: 0, inTok: 0, outTok: 0, cost: null, valid: false, why: String(e.message).slice(0, 120) }; }
      const t = tot[i]; t.n += 1; t.ms += row.ms; t.inTok += row.inTok; t.outTok += row.outTok; t.cost += row.cost || 0; if (row.valid) t.ok += 1;
      log(`${id} ${cfg.provider}/${cfg.model}: ${row.valid ? 'valid' : 'REJECTED (' + row.why + ')'} ${row.ms}ms in=${row.inTok} out=${row.outTok} ${money(row.cost)}`);
      lines.push(`**${cfg.provider} / ${cfg.model}** (${cfg.effort}): ${row.valid ? 'valid' : 'REJECTED: ' + row.why}, ${(row.ms / 1000).toFixed(1)} s, in ${row.inTok}, out ${row.outTok}, ${money(row.cost)}`, '', '```json', JSON.stringify(row.fields || null, null, 1), '```', '');
    }
  }
  lines.push('## Totals', '', '| model | valid | avg seconds | input tokens | output tokens | dollars |', '|---|---|---|---|---|---|');
  cfgs.forEach((c, i) => { const t = tot[i]; lines.push(`| ${c.provider} / ${c.model} | ${t.ok}/${t.n} | ${(t.ms / Math.max(1, t.n) / 1000).toFixed(1)} | ${t.inTok} | ${t.outTok} | ${c.provider === 'claude' ? money(t.cost) : 'not reported (tokens only)'} |`); });
  const out = flag('out', null); if (out && out !== true) writeFileSync(resolve(out), lines.join('\n') + '\n'); else console.log(lines.join('\n'));
}

async function daemon() {
  let running = false, again = false, timer = null;
  const pass = async () => {
    if (running) { again = true; return; }
    running = true;
    try { const r = await tick(deps()); if (r.off) log('scribe.off present: not calling any model'); else if (r.called.length || r.skipped.length) log(`pass: ${r.called.length} called, ${r.failed.length} failed, ${r.skipped.length} waiting (${r.skipped.slice(0, 3).map(s => s.join(': ')).join('; ')})`); }
    catch (e) { log('pass failed:', e.message); }
    running = false; if (again) { again = false; setTimeout(pass, 1000); }
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(pass, 1500); };
  const names = /^(events\.jsonl|live\.json|scribe\.off|scribe\.config\.json|scribe-style\.md)$/;
  watch(dir, (ev, name) => { if (names.test(String(name))) soon(); });
  if (existsSync(streamsDir)) try { watch(streamsDir, (ev, name) => { if (String(name).endsWith('.md')) soon(); }); } catch (e) { log('not watching stream files:', e.message); }
  const { config } = loadConfig(dir);
  log(`watching ${dir} (model ${config.provider}/${config.model}/${config.effort}, at most ${config.maxCallsPerHour} calls/hour, ${config.perCardMinutes} min per card)`);
  setInterval(pass, Math.min(config.sweepMinutes, 10) * 60e3 / 10); // a pass every minute: reading files is free; only a changed input calls the model
  let sweeping = false; // the PR sweep talks to GitHub, so it runs every sweepMinutes (10), not every minute
  const runSweep = async () => { if (sweeping || existsSync(join(dir, 'scribe.off'))) return; sweeping = true; try { await sweep(); } catch (e) { log('sweep failed:', e.message); } sweeping = false; };
  setInterval(runSweep, Math.max(1, config.sweepMinutes) * 60e3);
  runSweep().then(pass);
}

if (mode === 'seed') await seed();
else if (mode === 'sweep') await sweep({ dry: flag('dry', false) });
else if (mode === 'once') { const r = await tick(deps({ maxCalls: flag('max', undefined) === undefined ? undefined : Number(flag('max')) })); log(JSON.stringify({ called: r.called.length, failed: r.failed, skipped: r.skipped.length, off: r.off })); }
else if (mode === 'compare') await compare();
else if (mode === 'status') console.log(JSON.stringify(scribeStatus(dir), null, 1));
else if (mode === 'run') await daemon();
else { console.error('usage: scribe.mjs [run|once|sweep|seed|compare|status]'); process.exit(2); }
