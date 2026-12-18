// The scribe: turns facts (events.jsonl, stream files, live PR/ticket/terminal state) into card text, calling a cheap model ONLY when a card's inputs changed.
// Code sets ids, columns, refs, prs, terminal and timestamps. The model only proposes title, need, line and drawer.changed / waitingOn / next.
import { readFileSync, writeFileSync, renameSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readEvents, isFeedKind } from './events.mjs';
import { forbidden, JIRA_KEY } from './guard.mjs';
import { loadStreamFiles, mergeStreams } from './streams.mjs';
import { validateAgainst, parseBoard } from './validate.mjs';
import { fileNameFor, isCardFileId } from './cardfiles.mjs';
import { dbStreams, dbCards, dbOwnCards, dbArchive } from './dbsource.mjs';
import { upsertTask } from './storewrites.mjs';
import { readLiveCache } from './livecache.mjs';
import { loadConfig, loadState, saveState, killSwitch, callsInLastHour, openFailures } from './scribestate.mjs';
import { writeFileAtomic } from './atomic.mjs';

export const LIMITS = { title: 80, need: 120, line: 120, changed: 400, waitingOn: 400, next: 400 };
// The soft limits above are targets: a value over one is sent back to the model once with that feedback, then accepted.
// These hard limits are the stop: a value over one is refused and the old card stays.
export const HARD_LIMITS = { title: 160, need: 400, line: 400, changed: 1200, waitingOn: 1200, next: 1200 };
// A `decision` event says a decision was made or relayed, not that you owe one: it moves no column (only a decision card or a card with options waits on you).
const HINT = { done: ['done', 'Done'], blocked: ['todo', 'Blocked'], pr: ['review', 'Awaiting review'], agent: ['progress', 'Working'] };
const readJson = f => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch (e) { return null; } };
// Ticket keys never reach the model (the card's own `ref` field carries them), so it cannot copy one into a sentence.
const KEYS = new RegExp(JIRA_KEY.source, 'g');
const mask = v => (typeof v === 'string' ? v.replace(KEYS, 'the ticket') : Array.isArray(v) ? v.map(mask) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mask(x)])) : v);
const sha = o => createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 16);
export const loadStyle = dir => readFileSync(join(dir, 'scribe-style.md'), 'utf8');

// ---- reading the world (files, or the store in store mode, where the live state is the live_cache row; nothing here calls a model or a network)
export function gatherContext({ dir, streamsDir, db = null }) {
  if (db) {
    const board = { streams: dbStreams(db), cards: dbCards(db, 'board.json') };
    const files = new Map(dbOwnCards(db).filter(c => isCardFileId(c.id)).map(c => [c.id, { card: c, file: fileNameFor(c.id) }]));
    const events = db.prepare('SELECT at, task_id, kind, refs, facts FROM events ORDER BY seq').all().filter(e => isFeedKind(e.kind))
      .map(e => ({ at: e.at, card: e.task_id, kind: e.kind, facts: e.facts, ...(e.refs ? { refs: JSON.parse(e.refs) } : {}) }));
    return { dir, board, boardCards: new Map(board.cards.map(c => [c.id, c])), files, events, eventErrors: [], streams: dbStreams(db), effortCards: dbCards(db, 'decision'), archivedIds: new Set(Object.keys(dbArchive(db))), live: readLiveCache(db) || { prs: {}, jira: {}, agents: {} } };
  }
  const bd = readJson(join(dir, 'board.json')), parsed = bd && parseBoard(JSON.stringify(bd));
  const board = parsed && parsed.board ? parsed.board : { streams: [], cards: [] };
  const cardsDir = join(dir, 'cards'), files = new Map();
  if (existsSync(cardsDir)) for (const f of readdirSync(cardsDir).filter(n => n.endsWith('.json')).sort()) { const c = readJson(join(cardsDir, f)); if (c && c.id && !files.has(c.id)) files.set(c.id, { card: c, file: f }); }
  const ev = readEvents(join(dir, 'events.jsonl'));
  const sf = streamsDir && existsSync(streamsDir) ? loadStreamFiles(streamsDir).streams : [];
  const streams = sf.length ? mergeStreams(board.streams, sf) : board.streams;
  return { dir, board, boardCards: new Map(board.cards.map(c => [c.id, c])), files, events: ev.events.filter(e => isFeedKind(e.kind)), eventErrors: ev.errors, streams, live: readJson(join(dir, 'live.json')) || { prs: {}, jira: {}, agents: {} } };
}
// Only cards that can have a cards/ file: an event on a decision or agent card must not make the scribe try to write one.
export const candidateIds = ctx => [...new Set([...ctx.files.keys(), ...ctx.events.map(e => e.card)])].filter(isCardFileId);
const parsePr = s => { const m = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(s || ''); return m ? { repo: m[1], n: Number(m[2]) } : null; };

// A card file does not exist yet (or a hand card is being taken over): the code-built starting point.
export function skeletonCard(id, ctx) {
  const mine = ctx.events.filter(e => e.card === id), last = mine[mine.length - 1];
  const hand = ctx.boardCards.get(id);
  if (hand) return JSON.parse(JSON.stringify(hand));
  const stream = [...mine].reverse().map(e => e.refs && e.refs.stream).find(Boolean) || 'other';
  const nice = id.replace(/[-_:/]+/g, ' ').trim(); // a readable placeholder until the model names the card
  return { id, col: 'todo', title: (nice.charAt(0).toUpperCase() + nice.slice(1)).slice(0, LIMITS.title), stream, status: 'Parked', ref: '', branch: '', prs: [], need: '', drawer: { changed: 'No update recorded' }, updatedAt: (last ? last.at : new Date().toISOString()) };
}
export function baseCard(ctx, id) { const f = ctx.files.get(id); return f ? JSON.parse(JSON.stringify(f.card)) : skeletonCard(id, ctx); }

// What the model is shown, and what the hash covers. The text fields the model writes are shown but NOT hashed:
// otherwise its own output would change the hash and trigger another call, and a hand edit would be overwritten.
export function cardInputs(ctx, id) {
  const base = baseCard(ctx, id), mine = ctx.events.filter(e => e.card === id).slice(-15);
  const prs = [...(base.prs || []).map(p => `${p.repo}#${p.n}`), ...mine.map(e => e.refs && e.refs.pr).filter(Boolean)];
  // a PR that live has not answered for yet counts as merged/closed when the card itself says so (a swept merged card), so its hash does not change when live arrives
  const storedState = {}; for (const p of base.prs || []) if (p.repo && ['merged', 'closed'].includes(p.state)) storedState[`${p.repo}#${p.n}`] = p.state;
  const livePrs = {}, prStates = {};
  for (const k of new Set(prs)) { const v = ctx.live.prs && ctx.live.prs[k]; if (v) { livePrs[k] = { state: v.state, checks: v.checks, mergeable: v.mergeable, draft: !!v.draft, title: v.title }; prStates[k] = v.state + (v.draft ? ' draft' : ''); } else if (storedState[k]) { livePrs[k] = { state: storedState[k] }; prStates[k] = storedState[k]; } }
  const ref = [...mine].reverse().map(e => e.refs && e.refs.jira).find(Boolean) || base.ref, j = ref && ctx.live.jira ? ctx.live.jira[ref] : null;
  const term = [...mine].reverse().map(e => e.refs && e.refs.terminal).find(Boolean) || base.terminal, ag = term && ctx.live.agents ? ctx.live.agents[term] : null;
  const sid = [...mine].reverse().map(e => e.refs && e.refs.stream).find(Boolean) || base.stream, st = ctx.streams.find(s => s.id === sid || s.slug === sid);
  const facts = { events: mine.map(e => ({ at: e.at, kind: e.kind, facts: e.facts })), pullRequests: livePrs, ticket: j && !j.missing ? { status: j.status, assignee: j.assignee || null } : null, agent: ag ? { state: ag.state } : null,
    stream: st ? { name: st.name, status: st.status || null, description: String(st.description || '').slice(0, 240), next: String(st.next || '').slice(0, 320) } : null };
  const d = base.drawer || {};
  const current = { title: base.title, need: base.need || '', line: base.line || '', changed: d.changed || '', waitingOn: d.waitingOn || '', next: d.next || '' };
  // The hash covers what a reader of the card would notice: events, each PR's STATE (merged, closed, approved, changes, draft), ticket status, agent state, stream.
  // Check counts and mergeable flags are shown to the model but not hashed: they change constantly and would spend the hourly call limit on noise.
  const m = mask(facts), { pullRequests, ...rest } = m;
  return { facts: m, current: mask(current), hash: sha({ facts: { ...rest, pullRequests: prStates }, id }), legacyHash: sha({ facts: m, id }), prStates, base };
}
export function buildPrompt(style, inputs) {
  return `${style.trim()}\n\nReturn ONLY one JSON object. Allowed keys, and nothing else:\n{"title": string, "need": string, "line": string, "drawer": {"changed": string, "waitingOn": string, "next": string}}\n\nNever set id, col, status, prs, stream or any other field; they are not yours.\nIf the facts change nothing the card already says, return exactly {"noop": true}. Do not repeat the current text just to fill a key.\n\nFACTS (the only source of truth):\n${JSON.stringify(inputs.facts, null, 1)}\n\nCURRENT CARD TEXT (rewrite only what the facts change):\n${JSON.stringify(inputs.current, null, 1)}\n`;
}

// ---- the model's answer: strict. Anything off keeps the old card.
export function parseModelText(text) {
  let t = String(text || '').trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t); if (fence) t = fence[1];
  const a = t.indexOf('{'), b = t.lastIndexOf('}'); if (a < 0 || b < a) throw new Error('the model returned no JSON');
  try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { throw new Error('the model returned invalid JSON'); }
}
// -> { fields, over } (only the allowed, clean values, and the paths over their soft target), { noop: true } (nothing to change) or { error }.
export function validateModelOutput(raw, rawText = '') {
  const bad = forbidden(rawText || JSON.stringify(raw)); if (bad) return { error: `output contains ${bad}` };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'output is not an object' };
  const out = {}, over = [], put = (key, v, path) => {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v !== 'string') return `${path} is not text`;
    const s = v.trim(); if (!s) return null;
    if (s.length > HARD_LIMITS[key]) return `${path} is over ${HARD_LIMITS[key]} characters`;
    if ((key === 'title' || key === 'need' || key === 'line') && /[\r\n]/.test(s)) return `${path} must be one line`;
    const f = forbidden(s); if (f) return `${path} contains ${f}`;
    if (JIRA_KEY.test(s)) return `${path} contains a ticket key`;
    out[path] = s; if (s.length > LIMITS[key]) over.push([path, LIMITS[key]]); return null;
  };
  for (const k of ['title', 'need', 'line']) { const e = put(k, raw[k], k); if (e) return { error: e }; }
  const d = raw.drawer; if (d !== undefined && (typeof d !== 'object' || d === null || Array.isArray(d))) return { error: 'drawer is not an object' };
  for (const k of ['changed', 'waitingOn', 'next']) { const e = put(k, d && d[k], 'drawer.' + k); if (e) return { error: e }; }
  if (!Object.keys(out).length) return raw.noop === true ? { noop: true } : { error: 'output has no usable fields' };
  return { fields: out, over };
}

// Fields from the model + the code-set parts -> the new card. Pinned cards keep their column.
export function applyFields(ctx, id, base, fields, meta) {
  const card = JSON.parse(JSON.stringify(base)), mine = ctx.events.filter(e => e.card === id), rev = [...mine].reverse();
  card.drawer = card.drawer || {};
  if (fields.title) card.title = fields.title; if (fields.need !== undefined) card.need = fields.need; if (fields['line']) card.line = fields.line;
  for (const k of ['changed', 'waitingOn', 'next']) if (fields['drawer.' + k]) card.drawer[k] = fields['drawer.' + k];
  const jira = rev.map(e => e.refs && e.refs.jira).find(Boolean); if (jira) card.ref = jira;
  const term = rev.map(e => e.refs && e.refs.terminal).find(Boolean); if (term) card.terminal = term;
  const sid = rev.map(e => e.refs && e.refs.stream).find(Boolean); if (sid && (!card.stream || card.stream === 'other')) card.stream = sid;
  for (const e of mine) { const p = e.refs && parsePr(e.refs.pr); if (p && !(card.prs || []).some(x => x.repo === p.repo && x.n === p.n)) (card.prs = card.prs || []).push({ n: p.n, repo: p.repo, state: 'open' }); }
  const last = mine[mine.length - 1];
  // a card with a PR gets its column from the live PR state (placement.mjs), never from the scribe
  if (last) { card.updatedAt = last.at; delete card.age; const h = HINT[last.kind]; if (h && !card.pin && !(card.prs || []).length) { card.col = h[0]; card.status = h[1]; } }
  card.scribed = { at: meta.at, model: meta.model };
  return card;
}
export function writeCardFile(dir, card, existingName, db = null) {
  const errs = validateAgainst(card, 'card'); if (errs.length) throw new Error('card would not validate: ' + errs[0]);
  if (db) { upsertTask(db, card, { source: 'scribe' }); return card.id; }
  const cdir = join(dir, 'cards'); mkdirSync(cdir, { recursive: true });
  const f = join(cdir, existingName || fileNameFor(card.id));
  writeFileAtomic(f, JSON.stringify(card, null, 2) + '\n');
  return f;
}

// ---- PR state changes since a card's text was last written
const storedStates = base => Object.fromEntries((base.prs || []).filter(p => p.repo).map(p => [`${p.repo}#${p.n}`, p.state || 'open']));
const sameKeys = (a, b) => Object.keys(a).sort().join() === Object.keys(b).sort().join();
// [{ pr, from, to }]: a PR whose state differs (open -> merged), and one that is new on the card ("-" -> its state). Only live-known PRs are in `now`.
export function prChanges(was, now) {
  const out = [];
  for (const [k, to] of Object.entries(now)) { const from = was[k]; if (from !== to) out.push({ pr: k, from: from || '-', to }); }
  return out;
}

// ---- rate limits
export function canCall(st, cfg, id, now = Date.now()) {
  if (callsInLastHour(st, now).length >= cfg.maxCallsPerHour) return { ok: false, why: `hourly limit of ${cfg.maxCallsPerHour} calls reached` };
  const last = [...st.calls].reverse().find(c => c.card === id);
  if (last && now - Date.parse(last.at) < cfg.perCardMinutes * 60e3) return { ok: false, why: `called for this card ${Math.round((now - Date.parse(last.at)) / 60e3)} min ago` };
  return { ok: true };
}

// ---- one pass. deps: { dir, streamsDir, callModel(cfg, prompt) -> {text,inTok,outTok,cost,ms}, now(), log, only (ids), maxCalls }
export async function tick(deps) {
  const { dir, streamsDir, log = () => {} } = deps, now = deps.now || Date.now;
  const res = { called: [], skipped: [], failed: [], off: false, dirty: 0 };
  if (killSwitch(dir)) { res.off = true; return res; }
  const st = loadState(dir), { config } = loadConfig(dir), style = loadStyle(dir);
  st.failures = openFailures(st); // failures already resolved by a later write (including ones stored before this was tracked) are dropped from the file
  const ctx = gatherContext({ dir, streamsDir, db: deps.db });
  const lastEventAt = id => String(((ctx.events.filter(e => e.card === id).pop()) || {}).at || '');
  let dirty = [], adopted = 0;
  for (const id of candidateIds(ctx).filter(id => !deps.only || deps.only.includes(id))) {
    const inp = cardInputs(ctx, id), e = st.hashes[id];
    if (e && e.hash === inp.hash) continue;
    // An entry written before PR states were kept: what the card itself says counts as the old state ("open" is taken to still hold for any open-family live state).
    const legacy = e && !e.prs, stored = storedStates(inp.base);
    const was = e && e.prs ? e.prs : e ? Object.fromEntries(Object.entries(inp.prStates).map(([k, to]) => [k, stored[k] === 'open' && /^(open|approved|changes)/.test(to) ? to : stored[k]]).filter(([, v]) => v)) : {};
    const changes = prChanges(was, inp.prStates), newEvent = lastEventAt(id) > String(e && e.at || '');
    // legacy entry with nothing real changed (same old-style hash, or only check-count churn): adopt the new hash without a model call
    if (legacy && (e.hash === inp.legacyHash || (!changes.length && !newEvent))) { st.hashes[id] = { hash: inp.hash, at: e.at, prs: inp.prStates }; adopted += 1; continue; }
    dirty.push({ id, inp, changes });
  }
  // A PR that merged, closed or was approved goes first (a stale "ready to queue" line is the worst kind), then the rest by newest event.
  const rank = d => (d.changes.some(c => /merged|closed/.test(c.to)) ? 0 : d.changes.length ? 1 : 2);
  dirty.sort((a, b) => rank(a) - rank(b) || lastEventAt(b.id).localeCompare(lastEventAt(a.id)));
  res.dirty = dirty.length;
  if (adopted) { log(`${adopted} cards re-baselined to the new PR-state hash, no model call`); saveState(dir, st, now()); }
  for (const { id, inp, changes } of dirty) {
    if (deps.maxCalls !== undefined && res.called.length >= deps.maxCalls) { res.skipped.push([id, 'run limit']); continue; }
    const ok = canCall(st, config, id, now()); if (!ok.ok) { res.skipped.push([id, ok.why]); continue; }
    const at = new Date(now()).toISOString(), entry = { at, card: id, provider: config.provider, model: config.model };
    if (changes.length) log(`card ${id}: ${changes.map(c => `${c.pr} ${c.from} -> ${c.to}`).join(', ')}: rewriting its text`);
    st.calls.push(entry); res.called.push(id); // logged before the call: a crash or timeout still counts against the limits
    const prompt = buildPrompt(style, inp);
    let last = entry, raw = '', feedback = '';
    for (let attempt = 1; attempt <= 2; attempt += 1) { // one retry after a short pause: a slow or flaky call should not reach the banner
      try {
        // The retry carries the first answer and what was wrong with it, so the model can fix it instead of repeating it.
        const ask = feedback ? `${prompt}\n\nYOUR LAST ANSWER WAS REJECTED: ${feedback}\nYour answer was:\n${raw.slice(0, 1200)}\nRewrite it, fixing that problem. Return only the JSON object.` : prompt;
        const m = await deps.callModel(config, ask);
        raw = String(m.text || '');
        Object.assign(last, { ms: m.ms, inTok: m.inTok, outTok: m.outTok, cost: m.cost });
        const v = validateModelOutput(parseModelText(m.text), m.text); if (v.error) throw new Error(v.error);
        // The soft limits are a target: ask once more, then take what is under the hard limit.
        if (v.over && v.over.length && attempt === 1) throw new Error(`${v.over[0][0]} is over ${v.over[0][1]} characters`);
        if (v.noop) { st.hashes[id] = { hash: inp.hash, at, prs: inp.prStates }; last.ok = true; st.failures = (st.failures || []).filter(f => f.card !== id); log(`card ${id}: nothing to change`); break; }
        const fresh = gatherContext({ dir, streamsDir, db: deps.db }); // the card may have been hand-edited while the model worked: write over the version we read, not an older one
        const baseNow = baseCard(fresh, id), card = applyFields(fresh, id, baseNow, v.fields, { at, model: config.model });
        writeCardFile(dir, card, fresh.files.get(id) && fresh.files.get(id).file, deps.db);
        st.hashes[id] = { hash: inp.hash, at, prs: inp.prStates }; last.ok = true; st.failures = (st.failures || []).filter(f => f.card !== id); // a success clears this card's stored failures
        log(`card ${id} written by ${config.provider}/${config.model}${attempt > 1 ? ' (second try)' : ''}: in=${m.inTok} out=${m.outTok} ${m.cost != null ? '$' + m.cost.toFixed(5) : 'no $'} ${m.ms}ms`);
        break;
      } catch (e) {
        last.ok = false; last.error = String(e.message).slice(0, 160);
        if (attempt === 1) { feedback = last.error; log(`card ${id}: ${last.error}; asking again with that feedback`); await (deps.sleep || (ms => new Promise(r => setTimeout(r, ms))))(config.retryDelaySeconds * 1000); last = { at: new Date(now()).toISOString(), card: id, provider: config.provider, model: config.model, retry: true }; st.calls.push(last); continue; } // the second call counts against the hourly limit too
        // One entry per card, not one per sweep: the banner shows it for an hour instead of being renewed every 10 minutes. The raw answer is kept to diagnose it.
        st.failures = st.failures || [];
        if (!st.failures.some(f => f.card === id)) st.failures.push({ at: last.at, card: id, error: last.error, raw: raw.slice(0, 300) });
        res.failed.push([id, last.error]); // the hash stays old, so the next sweep tries again
        log(`card ${id} NOT updated: ${last.error}`);
      }
    }
    st.tickAt = new Date(now()).toISOString(); saveState(dir, st, now()); // after each call: the log and the limits survive a crash
  }
  st.tickAt = new Date(now()).toISOString(); saveState(dir, st, now());
  return res;
}
