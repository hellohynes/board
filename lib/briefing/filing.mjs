// Files a stored signal under the board's topics (table signal_topics), precisely: an exact reference (PR, ticket key, branch) or a
// whole-phrase alias of an effort is a match; words shared with a topic are never one. A signal that matches nothing has no rows.
// This is separate from lib/topics.mjs classify(), which the Now panel uses and which scores any shared word.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildTopicMap, mergeOverrides, resolveTopic, ticketIdsIn, parsePrRef } from './topicmap.mjs';

export const WHY = ['ticket', 'pr', 'branch', 'alias', 'title-scope'];
export const MAX_ROWS = 2;
const SCORE = { pr: 1, ticket: 1, branch: 1, alias: 0.7, 'title-scope': 0.5 };
const REPO_SCORE = 0.3;
const SHARED_BRANCHES = new Set(['main', 'master', 'staging', 'next', 'develop', 'development', 'head']);

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const parse = v => { if (isObj(v)) return v; try { const p = JSON.parse(v); return isObj(p) ? p : {}; } catch { return {}; } };

// The map for aliases: only phrases of two or more words (or a hyphenated id) count, so an effort called "board" or "messaging" does
// not catch every line that holds that word. Ticket keys and PRs resolve through the full map.
const aliasMaps = new WeakMap();
const multiWord = p => /[\s-]/.test(String(p || '').trim());
function aliasMapOf(map) {
  let m = aliasMaps.get(map);
  if (!m) { m = { ...map, topics: map.topics.map(t => ({ ...t, name: multiWord(t.name) ? t.name : '', aliases: (t.aliases || []).filter(multiWord) })) }; aliasMaps.set(map, m); }
  return m;
}

const topicIdOf = t => `stream:${t.streamId || t.id}`;

// signal: { source, kind, title, text, url, payload (object or JSON text) }; topics: the rows of the topics table.
// -> at most MAX_ROWS of [{ topicId, score, why }]: the effort first, then the PR's repo, then the Jira project.
export function fileSignal(signal, { topicMap, topics } = {}) {
  const known = Array.isArray(topics) ? new Set(topics.map(t => t.id)) : null;
  const has = id => !known || known.has(id);
  const p = parse(signal.payload);
  const title = str(signal.title), text = str(signal.text), url = str(signal.url) || str(p.url);
  const repo = str(p.repo), n = p.number ?? p.n;
  const out = [];

  if (topicMap && Array.isArray(topicMap.topics) && topicMap.topics.length) {
    const hit = (why, t) => (t && has(topicIdOf(t)) ? { topicId: topicIdOf(t), score: SCORE[why], why } : null);
    const prs = [repo && n != null ? `${repo}#${n}` : null, parsePrRef(url)].filter(Boolean);
    const branch = str(p.branch) || str(p.headRefName);
    const textPrs = [...text.matchAll(/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+|[\w.-]+\/[\w.-]+#\d+/g)].map(m => m[0]);
    const steps = [
      () => { for (const pr of prs) { const h = hit('pr', resolveTopic(topicMap, { pr })); if (h) return h; } },
      () => { for (const id of ticketIdsIn(title, str(p.key), str(p.id))) { const h = hit('ticket', resolveTopic(topicMap, { ticket: id })); if (h) return h; } },
      () => (branch && !SHARED_BRANCHES.has(branch.toLowerCase()) ? hit('branch', resolveTopic(topicMap, { branch })) : null),
      () => { for (const id of ticketIdsIn(text)) { const h = hit('ticket', resolveTopic(topicMap, { ticket: id })); if (h) return h; } },
      () => { for (const pr of textPrs) { const h = hit('pr', resolveTopic(topicMap, { pr })); if (h) return h; } },
      () => hit('alias', resolveTopic(aliasMapOf(topicMap), { text: `${title}\n${text}` })),
      () => hit('title-scope', resolveTopic(topicMap, { title })),
    ];
    for (const step of steps) { const h = step(); if (h) { out.push(h); break; } }
  }

  // The signal's own payload names its repo or project: a fact, so these are filed whenever such a topic exists.
  if (signal.source === 'github' && repo && has(`repo:${repo}`)) out.push({ topicId: `repo:${repo}`, score: REPO_SCORE, why: 'pr' });
  const key = signal.source === 'jira' ? /^([A-Z][A-Z0-9]+)-\d+$/.exec(str(p.key) || str(p.id)) : null;
  if (key && has(`jira:${key[1]}`)) out.push({ topicId: `jira:${key[1]}`, score: REPO_SCORE, why: 'ticket' });
  return out.slice(0, MAX_ROWS);
}

const rowsOf = d => d.prepare('SELECT * FROM topics WHERE active = 1').all();
const j = s => { try { const v = JSON.parse(s); return isObj(v) ? v : {}; } catch { return {}; } };

// The topic map the server builds, rebuilt from the store's own tables (streams, tasks with their PRs, the branch ledger) so ingest
// needs no running board; plus the hand-edited overrides file beside the store when there is one.
export function topicMapFromDb(db, { dir = null, now = new Date() } = {}) {
  const streams = db.prepare('SELECT id, name, grp, lead_terminal, data FROM streams').all().map(r => {
    const d = j(r.data);
    return { ...d, id: r.id, name: r.name || d.name, group: d.group ?? r.grp, lead: r.lead_terminal ? { terminal: r.lead_terminal } : d.lead };
  });
  const prsOf = new Map();
  for (const r of db.prepare('SELECT task_id, repo, n FROM prs').all()) { if (!prsOf.has(r.task_id)) prsOf.set(r.task_id, []); prsOf.get(r.task_id).push({ repo: r.repo, n: r.n }); }
  const cards = db.prepare('SELECT id, stream_id, ref, title, branch, terminal FROM tasks WHERE stream_id IS NOT NULL').all()
    .map(r => ({ id: r.id, stream: r.stream_id, ref: r.ref, title: r.title, branch: r.branch, terminal: r.terminal, prs: prsOf.get(r.id) || [] }));
  const items = db.prepare("SELECT repo, branch, effort, pr_number FROM branches WHERE effort IS NOT NULL AND effort <> ''").all()
    .map(r => ({ source: 'branch', streamId: r.effort, payload: { branch: r.branch, url: r.pr_number ? `https://github.com/${r.repo}/pull/${r.pr_number}` : null } }));
  let overrides = null;
  if (dir) { try { overrides = JSON.parse(readFileSync(join(dir, 'briefing-topic-map.overrides.json'), 'utf8')); } catch { /* none */ } }
  return mergeOverrides(buildTopicMap({ board: { streams, cards }, items, live: { terminals: [] } }, { now }), overrides);
}

// The folder the store lives in (where the overrides file is), or null for an in-memory store.
export function storeDir(db) {
  try { const f = db.prepare('PRAGMA database_list').all().find(r => r.name === 'main'); return f && f.file ? dirname(f.file) : null; } catch { return null; }
}

export function filingContext(db, { dir } = {}) {
  return { topics: rowsOf(db), topicMap: topicMapFromDb(db, { dir: dir === undefined ? storeDir(db) : dir }) };
}

// Replaces the filing of each given signal ({ id, source, kind, title, text, url, payload }). The caller owns the transaction.
export function writeFiling(db, signals, ctx) {
  const del = db.prepare('DELETE FROM signal_topics WHERE signal_id = ?'), ins = db.prepare('INSERT INTO signal_topics (signal_id, topic_id, score, why) VALUES (?, ?, ?, ?)');
  let filed = 0, rows = 0;
  for (const s of signals) {
    del.run(s.id);
    const r = fileSignal(s, ctx);
    for (const x of r) ins.run(s.id, x.topicId, x.score, x.why);
    if (r.length) filed += 1;
    rows += r.length;
  }
  return { signals: signals.length, filed, unfiled: signals.length - filed, rows };
}

// Throws away every filing and files every stored signal again (current and history) in one transaction.
// -> { signals, filed, unfiled, rows, topics: [{ topicId, name, n }] } (the ten busiest topics)
export function refileAll(db, { dir } = {}) {
  const ctx = filingContext(db, { dir });
  const signals = db.prepare('SELECT id, source, kind, title, text, url, payload FROM signals ORDER BY id').all();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('DELETE FROM signal_topics');
    const stats = writeFiling(db, signals, ctx);
    const names = new Map(ctx.topics.map(t => [t.id, t.name]));
    const top = db.prepare('SELECT topic_id, COUNT(*) AS n FROM signal_topics GROUP BY topic_id ORDER BY n DESC, topic_id LIMIT 10').all()
      .map(r => ({ topicId: r.topic_id, name: names.get(r.topic_id) || null, n: r.n }));
    db.exec('COMMIT');
    return { ...stats, topics: top };
  } catch (e) { try { db.exec('ROLLBACK'); } catch (e2) { /* none left */ } throw e; }
}
