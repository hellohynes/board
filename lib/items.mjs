// Items: the transient signals behind the Now panel. A derivation pass reads what the store already has
// (decision cards, sends without a reply, the newest event per task) and creates or updates one item per
// (source, source_id). A state the user set is never reset by a later pass; only `new` items are refreshed.
// Each item is filed under a topic (lib/topics.mjs) and given a priority; the rank is stored on the row
// (lower is first): priority group, then needs you, then topic score, then recency.
import { classify, deriveTopics, whyFor } from './topics.mjs';

const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const clip = (s, n = 240) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

export const PRIORITIES = ['now', 'watch', 'brief'];
export const ITEM_STATES = ['new', 'seen', 'parked', 'done', 'dismissed', 'promoted'];
// What the page may set: new (back in the queue), seen (released), parked, done, dismissed.
// `paused` is the old name for parked and is still accepted so an older page keeps working.
export const USER_ITEM_STATES = ['new', 'seen', 'parked', 'done', 'dismissed'];
const STATE_ALIAS = { paused: 'parked' };
const RESOLVED = new Set(['done', 'dismissed', 'promoted']);

export function itemGroup(row) {
  if (RESOLVED.has(row.state)) return 'resolved';
  if (row.state === 'parked' || row.state === 'paused') return 'parked';
  return row.priority || (row.needs_you ? 'now' : 'brief');
}

export function toItem(row) {
  const needsYou = !!row.needs_you;
  const topic = row.topic_id ? { id: row.topic_id, name: row.topic_name || row.topic_id, kind: row.topic_kind || null } : null;
  return {
    id: Number(row.id), source: row.source, sourceId: String(row.source_id), taskId: row.task_id || null, streamId: row.stream_id || null,
    title: row.title || '', snippet: row.snippet || '', url: row.url || null, at: row.at || null, needsYou,
    state: row.state || 'new', priority: row.priority || 'brief', raw: row.raw || '', brief: row.brief || row.raw || row.title || '',
    topicId: row.topic_id || null, topic, why: whyFor(topic), queuedAt: row.queued_at || null,
    // The best topic score: the score of the primary topic link. The page's weak-match cutoff reads it.
    score: Number(row.topic_score) || 0,
    rank: row.rank == null ? null : Number(row.rank), group: itemGroup({ ...row, needs_you: needsYou }),
    payload: parse(row.payload, {}),
  };
}

const ITEM_SELECT = `SELECT i.*, t.name AS topic_name, t.kind AS topic_kind,
  COALESCE((SELECT it.score FROM item_topics it WHERE it.item_id = i.id AND it.topic_id = i.topic_id), 0) AS topic_score
  FROM items i LEFT JOIN topics t ON t.id = i.topic_id`;

// One pass over the store. Idempotent: the unique (source, source_id) updates the row's facts but keeps its state and created_at.
export function deriveItems(db, { now = new Date() } = {}) {
  const at = now instanceof Date ? now : new Date(now);
  const stamp = at.toISOString();
  const up = db.prepare(`INSERT INTO items (source, source_id, task_id, stream_id, title, snippet, url, at, needs_you, payload, raw, brief, queued_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source, source_id) DO UPDATE SET task_id = excluded.task_id, stream_id = excluded.stream_id, title = excluded.title,
      snippet = excluded.snippet, url = excluded.url, at = excluded.at, needs_you = excluded.needs_you, payload = excluded.payload,
      raw = excluded.raw, brief = excluded.brief, updated_at = excluded.updated_at`);
  const add = (source, sourceId, it) => {
    const raw = clip(it.raw || [it.title, it.snippet].filter(Boolean).join('. '));
    // brief is the raw fact for now; a model can rewrite it later without changing the item.
    const brief = raw;
    up.run(source, String(sourceId), it.taskId || null, it.streamId || null, it.title || '', clip(it.snippet),
      it.url || null, it.at || null, it.needsYou ? 1 : 0, JSON.stringify(it.payload || {}), raw, brief, stamp, stamp, stamp);
  };

  const taskTitle = new Map(db.prepare('SELECT id, title FROM tasks').all().map(r => [r.id, r.title]));

  // ---- decision cards with open questions ----
  for (const row of db.prepare("SELECT id, title, stream_id, data FROM tasks WHERE source = 'decision'").all()) {
    const card = parse(row.data) || {};
    const dec = card.decision; if (!dec) continue;
    const answered = new Set(((dec.answered && dec.answered.sends) || []).flatMap(s => s.answers || []).map(a => a && a.id).filter(Boolean));
    const open = Array.isArray(dec.open) ? dec.open : (dec.items || []).filter(it => it && !answered.has(it.id)).map(it => it.id);
    if (!open.length) continue;
    const key = dec.key || 'x';
    add('decision', `${row.id}:${key}`, {
      taskId: row.id, streamId: row.stream_id || card.stream || null, at: card.updatedAt || stamp, needsYou: true,
      title: `Answer ${open.length} ${open.length === 1 ? 'question' : 'questions'}: ${row.title || card.title || row.id}`,
      snippet: dec.summary || ((dec.items || [])[0] && dec.items[0].title) || '',
      payload: { cardId: row.id, open: open.length, key },
    });
  }

  // ---- a send with no reply yet ----
  for (const row of db.prepare('SELECT id, task_id, at, data FROM inbox').all()) {
    const rec = parse(row.data) || {};
    const taskId = row.task_id || (rec.card && rec.card.id) || null;
    if (!taskId) continue;
    const replied = row.at
      ? db.prepare('SELECT 1 FROM replies WHERE task_id = ? AND at >= ? LIMIT 1').get(taskId, row.at)
      : db.prepare('SELECT 1 FROM replies WHERE task_id = ? LIMIT 1').get(taskId);
    if (replied) continue;
    add('inbox', row.id, {
      taskId, at: row.at || rec.at || stamp, needsYou: false,
      title: `Reply from the chief on ${taskTitle.get(taskId) || (rec.card && rec.card.title) || taskId}`,
      snippet: rec.text || '', payload: { recordId: row.id, kind: rec.kind || null, cardId: taskId },
    });
  }

  // ---- the newest event per task in the last 7 days ----
  const cutoff = new Date(at.getTime() - 7 * 864e5).toISOString();
  const newest = db.prepare(`SELECT e.seq, e.at, e.task_id, e.kind, e.facts FROM events e
    WHERE e.at >= ? AND e.task_id IS NOT NULL AND e.seq = (SELECT MAX(x.seq) FROM events x WHERE x.task_id = e.task_id AND x.at >= ?)`).all(cutoff, cutoff);
  for (const e of newest) add('event', e.seq, {
    taskId: e.task_id, at: e.at, needsYou: false, title: taskTitle.get(e.task_id) || e.task_id, snippet: e.facts,
    payload: { seq: e.seq, kind: e.kind || null, taskId: e.task_id },
  });

  fileItems(db, at);
  rankItems(db);
  return db.prepare('SELECT COUNT(*) AS n FROM items').get().n;
}

// A direct ask: an open decision, a send awaiting a reply, or an event that asks a question or names the user.
const USER_WORDS = /\b(hynes|you|your)\b/i;
export function isDirectAsk(source, text, needsYou = false) {
  if (source === 'decision') return true;
  if (source === 'inbox') return true;
  if (source === 'event') return /\?/.test(String(text || '')) || USER_WORDS.test(String(text || ''));
  return !!needsYou;
}

// File every item under its topics and set its priority and brief. Runs after the facts are upserted, so a
// re-derivation refreshes the filing but never touches the state the user set.
export function fileItems(db, now = new Date()) {
  const stamp = (now instanceof Date ? now : new Date(now)).toISOString();
  const topics = deriveTopics(db, { now: stamp });
  const repos = {};
  for (const p of db.prepare('SELECT task_id, repo FROM prs WHERE repo IS NOT NULL').all()) (repos[p.task_id] ||= []).push(p.repo);
  const rows = db.prepare(`SELECT i.*, t.title AS task_title, t.stream_id AS task_stream, t.ref AS task_ref, s.name AS stream_name
    FROM items i LEFT JOIN tasks t ON t.id = i.task_id LEFT JOIN streams s ON s.id = COALESCE(i.stream_id, t.stream_id)`).all();
  const clear = db.prepare('DELETE FROM item_topics WHERE item_id = ?');
  const link = db.prepare('INSERT INTO item_topics (item_id, topic_id, score) VALUES (?, ?, ?)');
  const set = db.prepare('UPDATE items SET topic_id = ?, priority = ?, brief = ?, updated_at = ? WHERE id = ?');
  for (const row of rows) {
    const item = {
      title: row.title, snippet: row.snippet, streamId: row.stream_id || row.task_stream || null, taskId: row.task_id,
      task: { title: row.task_title, streamId: row.task_stream, ref: row.task_ref, repos: repos[row.task_id] || [] },
      streamName: row.stream_name,
    };
    // The stream's name is a topic word even when the item only carries the stream id.
    if (row.stream_name) item.title = [item.title, row.stream_name].filter(Boolean).join(' ');
    const matches = classify(item, topics);
    const best = matches[0] || null;
    const priority = isDirectAsk(row.source, row.snippet, row.needs_you) ? 'now' : best ? 'watch' : 'brief';
    const brief = row.raw || row.brief || row.title || '';
    clear.run(row.id);
    for (const m of matches) link.run(row.id, m.topicId, m.score);
    set.run(best ? best.topicId : null, priority, brief, stamp, row.id);
  }
  return rows.length;
}

// Rank every row: priority group (now, watch, brief), then needs you, then topic score, then the most recent.
// Ties break by id so the order is stable.
export function rankItems(db) {
  const rows = db.prepare(`SELECT i.id, i.priority, i.at, i.queued_at, i.needs_you, i.state,
      COALESCE((SELECT it.score FROM item_topics it WHERE it.item_id = i.id AND it.topic_id = i.topic_id), 0) AS score
    FROM items i`).all();
  const pOrder = p => (p === 'now' ? 0 : p === 'watch' ? 1 : 2);
  const t = r => { const n = Date.parse(r.queued_at || r.at || ''); return isNaN(n) ? 0 : n; };
  rows.sort((a, b) => (pOrder(a.priority) - pOrder(b.priority)) || (b.needs_you - a.needs_you) || (b.score - a.score) || (t(b) - t(a)) || (a.id - b.id));
  const set = db.prepare('UPDATE items SET rank = ? WHERE id = ?');
  rows.forEach((r, i) => set.run(i, r.id));
  return rows.length;
}

export function listItems(db, { limit = 50 } = {}) {
  const n = Math.max(1, Math.min(Number(limit) || 50, 500));
  return db.prepare(`${ITEM_SELECT} ORDER BY i.rank IS NULL, i.rank, i.id LIMIT ?`).all(n).map(toItem);
}

export function getItem(db, id) {
  const row = db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(Number(id));
  return row ? toItem(row) : null;
}

// POST /api/items: the user's state wins over every later derivation pass.
export function setItemState(db, id, state, now = new Date()) {
  const raw = String(state || '');
  const s = STATE_ALIAS[raw] || raw;
  if (!USER_ITEM_STATES.includes(s)) return { error: `unknown item state "${raw}" (use ${USER_ITEM_STATES.join(', ')})` };
  const row = db.prepare('SELECT id FROM items WHERE id = ?').get(Number(id));
  if (!row) return { error: `no item with id ${id}` };
  const at = (now instanceof Date ? now : new Date(now)).toISOString();
  // Going back to new puts the item in the queue again, so its queue time restarts.
  if (s === 'new') db.prepare('UPDATE items SET state = ?, queued_at = ?, updated_at = ? WHERE id = ?').run(s, at, at, row.id);
  else db.prepare('UPDATE items SET state = ?, updated_at = ? WHERE id = ?').run(s, at, row.id);
  rankItems(db);
  return { item: getItem(db, row.id) };
}

// POST /api/items/release: with ids, release those queued items; without, release every queued item.
// Released (seen) items stay in their section, they are just out of the queue.
export function releaseItems(db, ids = null, now = new Date()) {
  const at = (now instanceof Date ? now : new Date(now)).toISOString();
  let released = 0;
  if (Array.isArray(ids) && ids.length) {
    const stmt = db.prepare("UPDATE items SET state = 'seen', updated_at = ? WHERE id = ? AND state = 'new'");
    for (const id of ids) released += Number(stmt.run(at, Number(id)).changes);
  } else {
    released = Number(db.prepare("UPDATE items SET state = 'seen', updated_at = ? WHERE state = 'new'").run(at).changes);
  }
  rankItems(db);
  return { released };
}
