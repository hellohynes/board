// The topic map: one name per piece of work ("my name for it"), with the ids, PRs, branches and terminals that belong to it.
// Built from the board's streams, cards, branch items and terminals, then merged with the user's hand-edited overrides.
// resolveTopic turns any of those handles (or free text) back into the topic, so a briefing line never leads with an id.
import { writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { uniq } from './util.mjs';

const PROPER = new Set(['dialtone', 'beacon', 'studio', 'firebase', 'firespotter', 'byron', 'lovelace', 'dialpad', 'ada', 'ryte', 'storybook', 'figma', 'linear', 'jira', 'github', 'slack', 'confluence', 'percy', 'vue', 'react', 'notifykit', 'starlight']);
const TICKET_RE = /\b([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/g;
export const isProper = w => PROPER.has(w.toLowerCase()) || /[a-z][A-Z]|[A-Z]{2,}/.test(w);
const lowerFirst = w => w.charAt(0).toLowerCase() + w.slice(1);

// "Ada config agent" -> "config agent"; "Dialtone kpis" and "NotifyKit" keep their proper nouns; a trailing "(paused)" goes.
export function topicName(raw, { ada = false } = {}) {
  let n = String(raw || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  if (!/\s/.test(n) && /-/.test(n)) n = n.replace(/-+/g, ' ');
  if (ada) { const rest = n.replace(/^ada\s+/i, '').trim(); if (rest) n = rest; }
  return n.split(/\s+/).map((w, i) => (isProper(w) ? w : (i === 0 || /^[A-Z]/.test(w) ? lowerFirst(w) : w))).join(' ');
}

export const ticketIdsIn = (...texts) => uniq(texts.flatMap(t => [...String(t || '').matchAll(TICKET_RE)].map(m => m[1])).filter(id => !/^NO-JIRA/.test(id)));
const prKey = (repo, n) => `${String(repo).toLowerCase()}#${Number(n)}`;
// "org/repo#12" and a GitHub pull URL both name a PR; anything else is not one.
export function parsePrRef(text) {
  const s = String(text || '');
  const url = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/i.exec(s);
  if (url) return prKey(url[1], url[2]);
  const short = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(s.trim());
  return short ? prKey(short[1], short[2]) : null;
}
const looksLikeBranch = b => typeof b === 'string' && /^[\w.\-/]+$/.test(b) && b.length > 2;
const isAdaStream = (s, cards) => /^ada-/.test(s.id) || /^ada-/.test(s.slug || '') || /^ada\s/i.test(s.name || '') || cards.some(c => (c.prs || []).some(p => /^AdaSupport\//i.test(p.repo || '')));
export const isPersonalStream = s => /^personal$/i.test(String(s.group || ''));

// state: the /api/state payload (board.streams, board.cards, items, live.terminals). Personal streams are left out.
export function buildTopicMap(state = {}, { overrides = null, now = new Date() } = {}) {
  const board = state.board || { streams: [], cards: [] };
  const cardsOf = new Map();
  for (const c of board.cards || []) { if (!c.stream) continue; if (!cardsOf.has(c.stream)) cardsOf.set(c.stream, []); cardsOf.get(c.stream).push(c); }
  const itemsOf = new Map();
  for (const it of state.items || []) { if (it.source !== 'branch' || !it.streamId) continue; if (!itemsOf.has(it.streamId)) itemsOf.set(it.streamId, []); itemsOf.get(it.streamId).push(it); }
  const termNames = new Map(((state.live && state.live.terminals) || []).map(t => [t.address, t.name]));
  const topics = [];
  for (const s of board.streams || []) {
    if (s.id === 'other' || s.noFile || isPersonalStream(s)) continue;
    const cards = cardsOf.get(s.id) || [], items = itemsOf.get(s.id) || [];
    const ada = isAdaStream(s, cards);
    const prs = [], branches = [], terminals = [];
    for (const c of cards) {
      for (const p of c.prs || []) if (p.repo && p.n) prs.push(prKey(p.repo, p.n));
      if (looksLikeBranch(c.branch)) branches.push(c.branch);
      if (c.terminal) terminals.push(c.terminal);
    }
    for (const it of items) {
      const p = it.payload || {};
      if (p.url) { const k = parsePrRef(p.url); if (k) prs.push(k); }
      for (const b of p.branches || []) { const k = parsePrRef(b.url); if (k) prs.push(k); if (looksLikeBranch(b.branch)) branches.push(b.branch); }
      if (looksLikeBranch(p.branch)) branches.push(p.branch);
    }
    if (s.lead && s.lead.terminal) terminals.push(s.lead.terminal);
    const tickets = ticketIdsIn(...cards.flatMap(c => [c.ref, c.title, c.branch]), ...items.flatMap(i => [i.title, (i.payload || {}).branch, ...(((i.payload || {}).branches) || []).map(b => b.branch)]), ...branches);
    const name = topicName(s.name || s.id, { ada });
    topics.push({
      id: s.id, name, org: ada ? 'ada' : 'dialpad', streamId: s.id,
      aliases: uniq([s.name, s.id, s.slug].filter(a => a && String(a).toLowerCase() !== name.toLowerCase())),
      tickets, prs: uniq(prs), branches: uniq(branches),
      terminals: uniq([...terminals, ...terminals.map(t => termNames.get(t))]),
      cards: cards.map(c => c.id), source: 'stream name',
    });
  }
  return mergeOverrides({ generatedAt: new Date(now).toISOString(), topics }, overrides);
}

const LIST_FIELDS = ['aliases', 'tickets', 'prs', 'branches', 'terminals', 'cards'];
// Overrides win: a name replaces the name; lists are added to; an unknown id adds a topic. Never written back.
export const DEFAULT_AGENT_LOGINS = ['konomith', 'danilredko-ada', 'avukadin'];
// `agentLogins`: GitHub accounts that are the user's own agents; what they post is never shown as a person or as something that needs the user.
const agentLoginsOf = overrides => (overrides && Array.isArray(overrides.agentLogins) ? overrides.agentLogins.map(String) : DEFAULT_AGENT_LOGINS);
export function mergeOverrides(map, overrides) {
  const withAgents = m => ({ ...m, agentLogins: agentLoginsOf(overrides), ...(overrides && typeof overrides.userName === 'string' && overrides.userName.trim() ? { userName: overrides.userName.trim() } : {}) });
  const list = overrides && Array.isArray(overrides.topics) ? overrides.topics : [];
  if (!list.length) return withAgents(map);
  const topics = map.topics.map(t => ({ ...t }));
  for (const o of list) {
    if (!o || !o.id) continue;
    let t = topics.find(x => x.id === o.id);
    if (!t) { t = { id: o.id, name: o.name || o.id, org: o.org || null, streamId: o.streamId || null, aliases: [], tickets: [], prs: [], branches: [], terminals: [], cards: [], source: 'override' }; topics.push(t); }
    const prevName = t.name;
    for (const [k, v] of Object.entries(o)) {
      if (k === 'id') continue;
      if (LIST_FIELDS.includes(k)) t[k] = uniq([...(t[k] || []), ...(Array.isArray(v) ? v : [])]);
      else t[k] = v;
    }
    if (o.name) t.aliases = uniq([...t.aliases, prevName]).filter(a => a.toLowerCase() !== o.name.toLowerCase()); // the old name keeps resolving
    t.source = 'override';
  }
  return withAgents({ ...map, topics });
}

// Atomic write of the generated map (the overrides file is never touched).
export function writeTopicMap(file, map) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify(map, null, 2) + '\n'); renameSync(tmp, file);
}

// ---- resolving ----
const indexes = new WeakMap();
// Words that name a piece of work: long enough to be distinctive, and not the org or a word every effort has.
const GENERIC = new Set(['dialtone', 'dialpad', 'review', 'refresh', 'update', 'content', 'summary', 'burndown', 'platform', 'templates', 'prototype']);
const wordsOf = text => String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 6 && !GENERIC.has(w) && /^[a-z]/.test(w));
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function indexOf(map) {
  let ix = indexes.get(map);
  if (ix) return ix;
  const by = { card: new Map(), ticket: new Map(), pr: new Map(), branch: new Map(), terminal: new Map() };
  const phrases = [], tokens = new Map();
  for (const t of map.topics || []) {
    for (const c of t.cards || []) by.card.set(c, t);
    for (const k of t.tickets || []) by.ticket.set(String(k).toUpperCase(), t);
    for (const k of t.prs || []) by.pr.set(String(k).toLowerCase(), t);
    for (const k of t.branches || []) by.branch.set(String(k).toLowerCase(), t);
    for (const k of t.terminals || []) by.terminal.set(String(k).toLowerCase(), t);
    for (const p of [t.name, ...(t.aliases || [])]) if (p && /^[A-Z][A-Z0-9]{1,9}-\d+$/.test(String(p))) by.ticket.set(String(p).toUpperCase(), t); // an alias that is a ticket key catches every PR title that holds it
    for (const w of wordsOf([t.name, t.id, ...(t.aliases || [])].join(' '))) { if (!tokens.has(w)) tokens.set(w, new Set()); tokens.get(w).add(t); }
    for (const p of [t.name, ...(t.aliases || [])]) if (p && String(p).length >= 4) phrases.push({ re: new RegExp(`(?<![\\w-])${esc(String(p))}(?![\\w-])`, 'i'), len: String(p).length, topic: t });
  }
  phrases.sort((a, b) => b.len - a.len);
  ix = { by, phrases, tokens }; indexes.set(map, ix);
  return ix;
}
// Handles are tried most specific first: card, ticket, PR, branch, terminal, then words in free text.
export function resolveTopic(map, q = {}) {
  if (!map || !Array.isArray(map.topics)) return null;
  const { by, phrases, tokens } = indexOf(map);
  if (q.cardId && by.card.has(q.cardId)) return by.card.get(q.cardId);
  if (q.ticket && by.ticket.has(String(q.ticket).toUpperCase())) return by.ticket.get(String(q.ticket).toUpperCase());
  const pr = q.pr ? (parsePrRef(q.pr) || String(q.pr).toLowerCase()) : null;
  if (pr && by.pr.has(pr)) return by.pr.get(pr);
  if (q.branch) {
    const b = String(q.branch).toLowerCase();
    if (by.branch.has(b)) return by.branch.get(b);
    for (const id of ticketIdsIn(q.branch)) if (by.ticket.has(id)) return by.ticket.get(id);
  }
  if (q.terminal && by.terminal.has(String(q.terminal).toLowerCase())) return by.terminal.get(String(q.terminal).toLowerCase());
  if (q.text) {
    const text = String(q.text);
    for (const id of ticketIdsIn(text)) if (by.ticket.has(id)) return by.ticket.get(id);
    for (const m of text.matchAll(/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+|[\w.-]+\/[\w.-]+#\d+/g)) { const k = parsePrRef(m[0]); if (k && by.pr.has(k)) return by.pr.get(k); }
    for (const p of phrases) if (p.re.test(text)) return p.topic;
  }
  // A PR title's scope names the component: "fix(combobox-multi-select): ..." belongs to the one effort whose name holds "combobox".
  if (q.title) {
    const scope = /^\s*[a-z]+\(([^)]+)\)!?:/i.exec(String(q.title));
    const hit = new Set();
    for (const w of wordsOf(scope ? scope[1] : '')) for (const t of tokens.get(w) || []) hit.add(t);
    if (hit.size === 1) return [...hit][0];
  }
  return null;
}
