// Topics: the board's own vocabulary for filing items. One topic per stream, per PR repo and per Jira project
// key, derived from what the store already knows (no connector). An item is linked to every topic it matches and
// filed under the best one (items.topic_id).
//
// classify() is the seam for a later decision model or an LLM: this slice is deterministic (words shared between
// the item and the topic, scaled by the topic's weight), and anything smarter can replace that one function
// without touching the derivation or the panel.
const STOP = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'board', 'by', 'for', 'from', 'in', 'is', 'it', 'jira', 'of', 'on',
  'or', 'repo', 'stream', 'the', 'to', 'with', 'work', 'you', 'your',
]);

export const TOPIC_KINDS = ['stream', 'repo', 'ticket'];

export function tokenize(text) {
  return String(text || '').toLowerCase().match(/[a-z0-9]+/g) || [];
}

// The words a topic answers to: its name and its id suffix ("Callbar Kit" + "stream:callbar-kit"), minus stop words
// and bare numbers. Kept deterministic so the same store always gives the same filing.
export function topicTokens(topic) {
  const suffix = String(topic.id || '').split(':').slice(1).join(':');
  const seen = new Set();
  for (const t of tokenize(`${topic.name || ''} ${suffix}`)) {
    if (t.length < 2 || STOP.has(t) || /^\d+$/.test(t)) continue;
    seen.add(t);
  }
  return [...seen];
}

// Upsert the topics the board implies. weight is never overwritten: a weight set by hand (or a later slice) stays.
export function deriveTopics(db, { now = new Date() } = {}) {
  const stamp = (now instanceof Date ? now : new Date(now)).toISOString();
  const up = db.prepare(`INSERT INTO topics (id, name, kind, weight, source, active, created_at, updated_at)
    VALUES (?, ?, ?, 1, 'derived', 1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind, source = excluded.source, active = 1, updated_at = excluded.updated_at`);
  for (const s of db.prepare('SELECT id, name FROM streams').all()) up.run(`stream:${s.id}`, s.name || s.id, 'stream', stamp, stamp);
  for (const r of db.prepare("SELECT DISTINCT repo FROM prs WHERE repo IS NOT NULL AND repo <> ''").all()) up.run(`repo:${r.repo}`, r.repo, 'repo', stamp, stamp);
  const jira = new Set();
  for (const row of db.prepare("SELECT DISTINCT ref FROM tasks WHERE ref IS NOT NULL AND ref <> ''").all()) {
    const m = /^([A-Z][A-Z0-9]+)-\d+/.exec(String(row.ref).trim());
    if (m) jira.add(m[1]);
  }
  for (const key of jira) up.run(`jira:${key}`, key, 'ticket', stamp, stamp);
  // Areas and projects (the briefing's buckets) are not for the Now panel: it files items under streams, repos and Jira projects.
  return db.prepare("SELECT * FROM topics WHERE active = 1 AND kind IN ('stream', 'repo', 'ticket') ORDER BY id").all();
}

// How well an item fits one topic: the number of shared words times the topic's weight. 0 when nothing matches.
export function scoreTopic(itemWords, topic) {
  const weight = Number(topic.weight) || 1;
  const matches = topicTokens(topic).filter(t => itemWords.has(t)).length;
  return matches ? matches * weight : 0;
}

// The matching seam: item text and its task (title, snippet, stream, refs, repo) against every topic.
// Returns [{ topicId, score }], best first, only topics with a score. A model can replace this later.
export function classify(item, topics) {
  const task = item.task || {};
  const words = new Set(tokenize([
    item.title, item.snippet, item.streamId, item.taskId,
    task.title, task.streamId, task.ref, ...(task.repos || []),
  ].filter(Boolean).join(' ')));
  const byId = new Map((topics || []).map(t => [t.id, t]));
  const out = [];
  for (const topic of topics || []) {
    const score = scoreTopic(words, topic);
    if (score > 0) out.push({ topicId: topic.id, score });
  }
  // Ties go to the broader context first (stream, then repo, then ticket), then by id, so the order is stable.
  const kindOrder = t => ({ stream: 0, repo: 1, ticket: 2 }[byId.get(t.topicId).kind] ?? 3);
  return out.sort((a, b) => (b.score - a.score) || (kindOrder(a) - kindOrder(b)) || String(a.topicId).localeCompare(String(b.topicId)));
}

// The one line that says why an item sits where it does.
export function whyFor(topic) {
  if (!topic) return 'No topic match';
  if (topic.kind === 'stream') return `${topic.name}: a stream you work in`;
  if (topic.kind === 'repo') return `${topic.name}: a repo on your board`;
  if (topic.kind === 'ticket') return 'Has a Jira key you track';
  return `${topic.name}: a topic you follow`;
}
