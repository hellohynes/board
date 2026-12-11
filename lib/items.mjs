// Items: the things that need the user, one per card. The board already shows every card and its
// column, so an item is not a copy of the board and not every event: it exists only when the next
// move is the user's (an open decision, a failed send, an unread chief reply, a PR ready to merge),
// ranked by consequence rather than recency. A state the user set is never reset by a later pass.
// Each item is filed under a topic (lib/topics.mjs); the rank is stored on the row (lower is first).
import { classify, deriveTopics, whyFor } from './topics.mjs';
import { openQuestions } from './questions.mjs';
import { deriveBranchItems } from './branches.mjs';
import { supersededMap } from './supersede.mjs';
import { collapsedTaskIds } from './collapse.mjs';
import { isUmbrellaCard } from './umbrella.mjs';

const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const clip = (s, n = 240) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

// The cards a newer round of the same work has replaced (rows from tasks: id, title, stream_id, data, updated_at, archived_at).
// Cards that an effort's newer round has replaced: the same work (lib/supersede.mjs) and the older rounds folded into one effort card (lib/collapse.mjs). Old id -> the newer card's id.
export const supersededTaskIds = taskRows => {
  const m = supersededMap(taskRows.map(r => { const c = parse(r.data) || {}; return { id: r.id, stream: r.stream_id, title: r.title, at: (c.decision && c.decision.updatedAt) || r.updated_at, archived: !!r.archived_at }; }));
  for (const [id, head] of collapsedTaskIds(taskRows)) if (!m.has(id)) m.set(id, head);
  return m;
};

export const PRIORITIES = ['now', 'watch', 'brief'];
export const ITEM_STATES = ['new', 'seen', 'parked', 'done', 'dismissed', 'promoted'];
// What the page may set: new (back in the queue), seen (released), parked, done, dismissed.
// `paused` is the old name for parked and is still accepted so an older page keeps working.
export const USER_ITEM_STATES = ['new', 'seen', 'parked', 'done', 'dismissed'];
const STATE_ALIAS = { paused: 'parked' };
const RESOLVED = new Set(['done', 'dismissed', 'promoted']);

const atMs = s => { const t = Date.parse(s || ''); return Number.isNaN(t) ? NaN : t; };
const nowMs = now => (now instanceof Date ? now.getTime() : Number(now) || Date.now());
// A snooze is a parked item with an until-time. Before it, the item stays parked; after it, the item
// is back in the queue (its state reads `new`) without a write: the next derivation also clears it.
export const snoozed = (row, now = Date.now()) => row.state === 'parked' && !!row.snooze_until && atMs(row.snooze_until) > nowMs(now);
export function effectiveState(row, now = Date.now()) {
  if (row.state === 'parked' && row.snooze_until && !(atMs(row.snooze_until) > nowMs(now))) return 'new';
  return row.state;
}

export function itemGroup(row, now = Date.now()) {
  const state = effectiveState(row, now);
  if (RESOLVED.has(state)) return 'resolved';
  if (state === 'parked' || state === 'paused') return 'parked';
  return row.priority || (row.needs_you ? 'now' : 'brief');
}

export function toItem(row, now = Date.now()) {
  const needsYou = !!row.needs_you;
  const topic = row.topic_id ? { id: row.topic_id, name: row.topic_name || row.topic_id, kind: row.topic_kind || null } : null;
  const state = effectiveState(row, now);
  return {
    id: Number(row.id), source: row.source, sourceId: String(row.source_id), taskId: row.task_id || null, streamId: row.stream_id || null,
    title: row.title || '', snippet: row.snippet || '', url: row.url || null, at: row.at || null, needsYou,
    state, priority: row.priority || 'brief', raw: row.raw || '', brief: row.brief || row.raw || row.title || '',
    topicId: row.topic_id || null, topic, why: whyFor(topic), queuedAt: row.queued_at || null,
    // Since-line inputs: when the item first appeared, and when its facts last changed (not every pass).
    createdAt: row.created_at || null, changedAt: row.changed_at || row.updated_at || row.created_at || null,
    snoozeUntil: row.snooze_until || null, snoozed: snoozed(row, now),
    // The best topic score: the score of the primary topic link. The page's weak-match cutoff reads it.
    score: Number(row.topic_score) || 0,
    rank: row.rank == null ? null : Number(row.rank), group: itemGroup({ ...row, needs_you: needsYou }, now),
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
  // A snooze that has come due returns to the queue even if the page has not asked yet.
  db.prepare("UPDATE items SET state = 'new', snooze_until = NULL, updated_at = ? WHERE state = 'parked' AND snooze_until IS NOT NULL AND snooze_until <= ?").run(stamp, stamp);
  // changed_at moves only when the item's facts change: the since-line counts it, so an idle re-derivation
  // must not make every item look new. updated_at still stamps every pass.
  const up = db.prepare(`INSERT INTO items (source, source_id, task_id, stream_id, title, snippet, url, at, needs_you, importance, payload, raw, brief, queued_at, created_at, changed_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source, source_id) DO UPDATE SET task_id = excluded.task_id, stream_id = excluded.stream_id, title = excluded.title,
      snippet = excluded.snippet, url = excluded.url, at = excluded.at, needs_you = excluded.needs_you, importance = excluded.importance,
      payload = excluded.payload, raw = excluded.raw, brief = excluded.brief,
      changed_at = CASE WHEN items.title IS NOT excluded.title OR items.snippet IS NOT excluded.snippet OR items.at IS NOT excluded.at
        OR items.needs_you IS NOT excluded.needs_you OR items.payload IS NOT excluded.payload THEN excluded.changed_at ELSE items.changed_at END,
      updated_at = excluded.updated_at`);
  const seen = new Set(); // 'source:id' of every item this pass produced; a card item missing from it no longer qualifies
  const add = (source, sourceId, it) => {
    seen.add(`${source}:${sourceId}`);
    const raw = clip(it.raw || [it.title, it.snippet].filter(Boolean).join('. '));
    // brief is the raw fact for now; a model can rewrite it later without changing the item.
    const brief = raw;
    up.run(source, String(sourceId), it.taskId || null, it.streamId || null, it.title || '', clip(it.snippet),
      it.url || null, it.at || null, it.needsYou ? 1 : 0, Number(it.importance) || 0, JSON.stringify(it.payload || {}), raw, brief, stamp, stamp, stamp, stamp);
  };

  // The old sources (every send, every event) were recreating the board here. Items are now the user's next moves only.
  // Branch items are kept: they are pruned below by source id, so a user state on one survives a pass.
  db.prepare("DELETE FROM items WHERE source NOT IN ('card', 'branch')").run();

  const days = s => { const d = Date.parse(s || ''); return isNaN(d) ? 0 : Math.max(0, Math.min(30, (at.getTime() - d) / 864e5)); };
  // Consequence: what kind of move it is, plus how long it has waited, plus whether an agent is sitting on it.
  const score = (base, s, terminal) => base + days(s) + (terminal ? 15 : 0);
  const lastOf = (sql, id) => { const r = db.prepare(sql).get(id); return r ? r.at : ''; };

  const taskRows = db.prepare('SELECT id, title, stream_id, status, terminal, data, updated_at, archived_at FROM tasks').all();
  const prCount = db.prepare('SELECT COUNT(*) AS n FROM prs WHERE task_id = ?');
  const streamName = db.prepare('SELECT name FROM streams WHERE id = ?');
  // An earlier round of the same work is superseded: its card is resolved and never becomes an item.
  const superseded = supersededTaskIds(taskRows);
  for (const row of taskRows) {
    if (superseded.has(row.id) || row.archived_at) continue; // an archived card is closed: it never asks anything of you
    const card = parse(row.data) || {}, title = row.title || card.title || row.id, reasons = [];
    // An effort-level umbrella is not a piece of work to act on: it belongs to the Efforts tab.
    const effortId = card.stream || row.stream_id || null;
    const effortName = effortId ? ((streamName.get(effortId) || {}).name || null) : null;
    if (isUmbrellaCard({ ...card, id: card.id ?? row.id }, prCount.get(row.id).n, effortId, effortName)) continue;
    // a) open decision questions
    const dec = card.decision;
    if (dec) {
      // Required open questions only: optional (notes/catch-all) ones never make an item.
      const open = openQuestions(dec).required;
      if (open.length) reasons.push({ kind: 'decision', at: card.updatedAt || row.updated_at,
        title: `Answer ${open.length} ${open.length === 1 ? 'question' : 'questions'}: ${title}`,
        snippet: ((dec.items || []).find(it => it.id === open[0]) || {}).title || dec.summary || '',
        importance: score(100, card.updatedAt || row.updated_at, row.terminal) });
    }
    // b) a send that failed: it is saved and needs a Retry
    const failed = db.prepare("SELECT id, at, text FROM inbox WHERE task_id = ? AND status = 'failed' ORDER BY at DESC LIMIT 1").get(row.id);
    if (failed) reasons.push({ kind: 'failed', at: failed.at, title: `Retry the send on ${title}`, snippet: failed.text || 'The last send was not delivered.', importance: score(90, failed.at, row.terminal) });
    // c) a chief reply after your last send (or comment) that you have not dealt with
    const lastSend = lastOf('SELECT at FROM inbox WHERE task_id = ? ORDER BY at DESC LIMIT 1', row.id);
    const lastReply = [lastOf('SELECT at FROM replies WHERE task_id = ? ORDER BY at DESC LIMIT 1', row.id),
      ...((card.comments || []).map(c => c.at))].filter(Boolean).sort().pop() || '';
    if (lastReply && (!lastSend || Date.parse(lastReply) > Date.parse(lastSend))) {
      const m = db.prepare('SELECT text FROM replies WHERE task_id = ? ORDER BY at DESC LIMIT 1').get(row.id) || (card.comments || []).slice(-1)[0] || {};
      reasons.push({ kind: 'reply', at: lastReply, title: `Read the chief's reply on ${title}`, snippet: m.text || '', importance: score(80, lastReply, row.terminal) });
    }
    // d) a PR that only needs your merge
    const pr = db.prepare("SELECT repo, n FROM prs WHERE task_id = ? AND state IN ('approved') ORDER BY n LIMIT 1").get(row.id);
    if (pr || /^(Mergeable|Ready to merge)$/i.test(row.status || '')) reasons.push({ kind: 'merge', at: row.updated_at,
      title: pr ? `Merge PR #${pr.n} on ${title}` : `Merge ${title}`, snippet: pr ? `${pr.repo || ''} #${pr.n} is approved`.trim() : row.status || '',
      importance: score(70, row.updated_at, row.terminal) });
    // e) cleanup after the merge was refused (dirty tree or unpushed commits): the card is waiting on you to push, then retry
    const blocked = db.prepare("SELECT detail FROM jobs WHERE card_id = ? AND kind = 'worktree' AND status = 'refused' ORDER BY id DESC LIMIT 1").get(row.id);
    if (blocked) reasons.push({ kind: 'cleanup', at: row.updated_at, title: `Cleanup blocked on ${title}`, snippet: blocked.detail || 'The worktree could not be removed.', importance: score(95, row.updated_at, row.terminal) });
    if (!reasons.length) continue;
    reasons.sort((a, b) => b.importance - a.importance);
    const top = reasons[0];
    add('card', row.id, {
      taskId: row.id, streamId: row.stream_id, at: top.at, needsYou: true, title: top.title, snippet: top.snippet, importance: top.importance,
      payload: { reasons: reasons.map(r => r.kind), cardId: row.id },
    });
  }

  // A card item lives only while its card still asks something of you (an open decision, a failed send, an unread reply,
  // a PR to merge). Answered, archived, superseded or deleted cards drop out of Now instead of lingering there.
  for (const old of db.prepare("SELECT id, source_id FROM items WHERE source = 'card'").all()) {
    if (!seen.has(`card:${old.source_id}`)) db.prepare('DELETE FROM items WHERE id = ?').run(old.id);
  }

  const branchItems = deriveBranchItems(db, { now: at, windows: new Map(db.prepare('SELECT id, window FROM streams').all().map(s => [s.id, s.window])) });
  const branchKeep = new Set(branchItems.map(b => b.sourceId));
  for (const old of db.prepare("SELECT id, source_id FROM items WHERE source = 'branch'").all()) {
    if (!branchKeep.has(old.source_id)) db.prepare('DELETE FROM items WHERE id = ?').run(old.id);
  }
  for (const b of branchItems) {
    add('branch', b.sourceId, {
      streamId: b.effort, at: b.at, needsYou: true, title: b.title, snippet: b.snippet, importance: b.importance, payload: b.payload,
    });
  }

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
  const rows = db.prepare(`SELECT i.id, i.priority, i.at, i.queued_at, i.needs_you, i.state, i.importance,
      COALESCE((SELECT it.score FROM item_topics it WHERE it.item_id = i.id AND it.topic_id = i.topic_id), 0) AS score
    FROM items i`).all();
  const pOrder = p => (p === 'now' ? 0 : p === 'watch' ? 1 : 2);
  const t = r => { const n = Date.parse(r.queued_at || r.at || ''); return isNaN(n) ? 0 : n; };
  // Consequence first (importance), then who it waits on, then how strong the topic match is, then recency.
  rows.sort((a, b) => (pOrder(a.priority) - pOrder(b.priority)) || ((b.importance || 0) - (a.importance || 0)) || (b.needs_you - a.needs_you) || (b.score - a.score) || (t(b) - t(a)) || (a.id - b.id));
  const set = db.prepare('UPDATE items SET rank = ? WHERE id = ?');
  rows.forEach((r, i) => set.run(i, r.id));
  return rows.length;
}

export function listItems(db, { limit = 50, now = Date.now() } = {}) {
  const n = Math.max(1, Math.min(Number(limit) || 50, 500));
  return db.prepare(`${ITEM_SELECT} ORDER BY i.rank IS NULL, i.rank, i.id LIMIT ?`).all(n).map(r => toItem(r, now));
}

export function getItem(db, id, now = Date.now()) {
  const row = db.prepare(`${ITEM_SELECT} WHERE i.id = ?`).get(Number(id));
  return row ? toItem(row, now) : null;
}

// POST /api/items: the user's state wins over every later derivation pass.
// `until` (ISO time) snoozes: the item is parked until then, and comes back on its own afterwards.
export function setItemState(db, id, state, opts = {}) {
  // Older callers pass a Date as the clock; a string is the snooze time.
  if (typeof opts === 'string') opts = { until: opts };
  else if (opts instanceof Date) opts = { now: opts };
  const { until = null, now = new Date() } = opts;
  const raw = String(state || '');
  const s = STATE_ALIAS[raw] || raw;
  if (!USER_ITEM_STATES.includes(s)) return { error: `unknown item state "${raw}" (use ${USER_ITEM_STATES.join(', ')})` };
  const row = db.prepare('SELECT id FROM items WHERE id = ?').get(Number(id));
  if (!row) return { error: `no item with id ${id}` };
  const at = (now instanceof Date ? now : new Date(now)).toISOString();
  let snooze = null;
  if (s === 'parked' && until != null && until !== '') {
    const t = Date.parse(until);
    if (Number.isNaN(t)) return { error: `until is not a time: "${String(until).slice(0, 40)}"` };
    snooze = new Date(t).toISOString();
  }
  // Going back to new puts the item in the queue again, so its queue time restarts.
  if (s === 'new') db.prepare('UPDATE items SET state = ?, snooze_until = NULL, queued_at = ?, updated_at = ? WHERE id = ?').run(s, at, at, row.id);
  else db.prepare('UPDATE items SET state = ?, snooze_until = ?, updated_at = ? WHERE id = ?').run(s, snooze, at, row.id);
  rankItems(db);
  return { item: getItem(db, row.id, now) };
}

// When the Now panel was last opened or closed, kept in the meta table (a small fact, not a row of items).
// The since-line's anchor (now_seen_at) moves only on a close or a Seen press: opening the panel never
// clears what is new. `seen: true` resets it now (the Seen button).
export function setLook(db, { open, now = new Date(), seen = false } = {}) {
  const at = (now instanceof Date ? now : new Date(now)).toISOString();
  const value = JSON.stringify({ open: !!open, at });
  db.prepare("INSERT INTO meta (key, value) VALUES ('now_last_look', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(value);
  if (seen || !open) setSeen(db, at);
  return getLook(db);
}
export function getLook(db) {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'now_last_look'").get();
  try { return row ? JSON.parse(row.value) : null; } catch { return null; }
}
export function setSeen(db, at = new Date()) {
  const iso = (at instanceof Date ? at : new Date(at)).toISOString();
  db.prepare("INSERT INTO meta (key, value) VALUES ('now_seen_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(iso);
  return iso;
}
export function getSeenAt(db) {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'now_seen_at'").get();
  return row ? row.value : null;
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
