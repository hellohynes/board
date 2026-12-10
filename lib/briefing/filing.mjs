// Files a stored signal under the board's areas and projects (table signal_topics) and records the facts it names (table signal_refs).
// The rules are the rows of topics and topic_rules (lib/briefing/rules.mjs). A signal can have any number of buckets; a project match
// also gives its area. Every row says why (the rule's name), so a filing can be audited. A signal that matches nothing has no rows.
// This is separate from lib/topics.mjs classify(), which the Now panel uses and which scores any shared word.
import { compileRules, scopesOf } from './rules.mjs';
import { extractRefs, ticketKeysIn, prKey } from './refs.mjs';

export const WHY = ['project-ref', 'project-alias', 'area-ref', 'area-repo', 'area-jira', 'area-alias', 'area-via-project'];
// Higher wins when one topic matches by more than one rule; it is also the order of a signal's rows.
const SCORE = { 'project-ref': 1, 'area-ref': 1, 'project-alias': 0.7, 'area-repo': 0.6, 'area-jira': 0.6, 'area-alias': 0.5, 'area-via-project': 0.4 };

// signal: { title, text, url, person, payload (object or JSON text) }; index: compileRules(). refs: extractRefs(signal), when already known.
// -> [{ topicId, score, why }], best first.
export function fileSignal(signal, { index, refs = extractRefs(signal) } = {}) {
  const hits = new Map();
  const hit = (id, why) => { const score = SCORE[why], cur = hits.get(id); if (!cur || score > cur.score) hits.set(id, { topicId: id, score, why }); };
  const of = kind => new Set(refs.filter(r => r.kind === kind).map(r => (kind === 'ticket' ? r.value.toUpperCase() : r.value.toLowerCase())));
  const tickets = of('ticket'), prs = of('pr'), branches = of('branch'), repos = of('repo');
  const keys = new Set([...tickets].map(k => k.split('-')[0]));
  const haystack = `${signal.title || ''}\n${signal.text || ''}`, scopes = scopesOf(signal.title);
  const meets = (set, ...lists) => lists.some(l => [...l].some(x => set.has(x)));

  for (const t of (index && index.topics) || []) {
    const isProject = t.kind === 'project';
    if (meets(tickets, t.tickets, t.streamTickets) || meets(prs, t.prs, t.streamPrs) || meets(branches, t.branches, t.streamBranches)) hit(t.id, isProject ? 'project-ref' : 'area-ref');
    if (!isProject) {
      if (meets(repos, t.repos)) hit(t.id, 'area-repo');
      if (meets(keys, t.jira)) hit(t.id, 'area-jira');
    }
    if (t.phrases.some(p => scopes.has(p.key) || (p.re && p.re.test(haystack)))) hit(t.id, isProject ? 'project-alias' : 'area-alias');
  }
  for (const h of [...hits.values()]) {
    const t = index.topics.find(x => x.id === h.topicId);
    if (t.kind === 'project' && t.parent) hit(t.parent, 'area-via-project');
  }
  return [...hits.values()].sort((a, b) => b.score - a.score || a.topicId.localeCompare(b.topicId));
}

// What the board already knows each stream owns: the ticket, branch and PRs of its tasks, and the branches its branch ledger names (ticket
// keys inside a branch name count). Keyed by the stream's id in the streams table; used when a topic rule of kind stream names that id.
export function streamRefsFromDb(db) {
  const out = new Map();
  const of = id => { if (!out.has(id)) out.set(id, { tickets: new Set(), prs: new Set(), branches: new Set() }); return out.get(id); };
  const branch = (s, b) => { const v = String(b || '').trim(); if (v) { s.branches.add(v); for (const k of ticketKeysIn(v)) s.tickets.add(k); } };
  for (const r of db.prepare('SELECT stream_id, ref, branch FROM tasks WHERE stream_id IS NOT NULL').all()) {
    const s = of(r.stream_id);
    for (const k of ticketKeysIn(r.ref)) s.tickets.add(k);
    branch(s, r.branch);
  }
  for (const r of db.prepare('SELECT t.stream_id, p.repo, p.n FROM prs p JOIN tasks t ON t.id = p.task_id WHERE t.stream_id IS NOT NULL AND p.repo IS NOT NULL').all()) of(r.stream_id).prs.add(prKey(r.repo, r.n));
  for (const r of db.prepare("SELECT effort, branch FROM branches WHERE effort IS NOT NULL AND effort <> ''").all()) branch(of(r.effort), r.branch);
  return new Map([...out].map(([id, s]) => [id, { tickets: [...s.tickets], prs: [...s.prs], branches: [...s.branches] }]));
}

export const filingContext = db => ({ index: compileRules(db, { streamRefs: streamRefsFromDb(db) }) });

// Replaces the refs and the filing of each given signal ({ id, title, text, url, person, payload }). The caller owns the transaction.
export function writeFiling(db, signals, ctx) {
  const delT = db.prepare('DELETE FROM signal_topics WHERE signal_id = ?'), delR = db.prepare('DELETE FROM signal_refs WHERE signal_id = ?');
  const insT = db.prepare('INSERT INTO signal_topics (signal_id, topic_id, score, why) VALUES (?, ?, ?, ?)');
  const insR = db.prepare('INSERT OR IGNORE INTO signal_refs (signal_id, kind, value) VALUES (?, ?, ?)');
  let filed = 0, rows = 0;
  for (const s of signals) {
    delT.run(s.id); delR.run(s.id);
    const refs = extractRefs(s);
    for (const r of refs) insR.run(s.id, r.kind, r.value);
    const out = fileSignal(s, { index: ctx.index, refs });
    for (const x of out) insT.run(s.id, x.topicId, x.score, x.why);
    if (out.length) filed += 1;
    rows += out.length;
  }
  return { signals: signals.length, filed, unfiled: signals.length - filed, rows };
}

// Throws away every filing and every ref and rebuilds them for every stored signal (current and history) in one transaction.
// -> { signals, filed, unfiled, rows, areas: [{ topicId, name, n }] (all), projects: [..] (the 15 busiest), refs: { kind: rows },
//      removed: { old: rows that were not area or project rows, repo, jira } }
export function refileAll(db) {
  const ctx = filingContext(db);
  const signals = db.prepare('SELECT id, source, kind, title, text, url, person, payload FROM signals ORDER BY id').all();
  db.exec('BEGIN IMMEDIATE');
  try {
    const one = sql => db.prepare(sql).get().n;
    const removed = {
      old: one("SELECT COUNT(*) AS n FROM signal_topics WHERE topic_id NOT LIKE 'area:%' AND topic_id NOT LIKE 'project:%'"),
      repo: one("SELECT COUNT(*) AS n FROM signal_topics WHERE topic_id LIKE 'repo:%'"),
      jira: one("SELECT COUNT(*) AS n FROM signal_topics WHERE topic_id LIKE 'jira:%'"),
    };
    db.exec('DELETE FROM signal_topics; DELETE FROM signal_refs');
    const stats = writeFiling(db, signals, ctx);
    const counts = new Map(db.prepare('SELECT topic_id, COUNT(*) AS n FROM signal_topics GROUP BY topic_id').all().map(r => [r.topic_id, r.n]));
    const level = kind => ctx.index.topics.filter(t => t.kind === kind).map(t => ({ topicId: t.id, name: t.name, n: counts.get(t.id) || 0 })).sort((a, b) => b.n - a.n || a.topicId.localeCompare(b.topicId));
    const refs = Object.fromEntries(['ticket', 'pr', 'branch', 'repo', 'person'].map(k => [k, 0]));
    for (const r of db.prepare('SELECT kind, COUNT(*) AS n FROM signal_refs GROUP BY kind').all()) refs[r.kind] = r.n;
    db.exec('COMMIT');
    return { ...stats, areas: level('area'), projects: level('project').slice(0, 15), refs, removed };
  } catch (e) { try { db.exec('ROLLBACK'); } catch (e2) { /* none left */ } throw e; }
}
