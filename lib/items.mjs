// Items: the transient signals behind the Now panel. A derivation pass reads what the store already has
// (decision cards, sends without a reply, the newest event per task) and creates or updates one item per
// (source, source_id). A state the user set is never reset by a later pass; only `new` items are refreshed.
// The rank is stored on the row (lower is first): needs you, then new before seen, then the most recent.
const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const clip = (s, n = 240) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

export const ITEM_STATES = ['new', 'seen', 'paused', 'done', 'dismissed', 'promoted'];
// What the page may set: new (back to the list), seen, paused, done, dismissed. Promoted is for the later task flow.
export const USER_ITEM_STATES = ['new', 'seen', 'paused', 'done', 'dismissed'];
const RESOLVED = new Set(['done', 'dismissed', 'promoted']);

export function itemGroup(row) {
  if (RESOLVED.has(row.state)) return 'resolved';
  if (row.needs_you) return 'needs';
  if (row.state === 'new') return 'changed';
  return 'rest';
}

export function toItem(row) {
  const needsYou = !!row.needs_you;
  return {
    id: Number(row.id), source: row.source, sourceId: String(row.source_id), taskId: row.task_id || null, streamId: row.stream_id || null,
    title: row.title || '', snippet: row.snippet || '', url: row.url || null, at: row.at || null, needsYou,
    state: row.state || 'new', rank: row.rank == null ? null : Number(row.rank), group: itemGroup({ ...row, needs_you: needsYou }),
    payload: parse(row.payload, {}),
  };
}

// One pass over the store. Idempotent: the unique (source, source_id) updates the row's facts but keeps its state and created_at.
export function deriveItems(db, { now = new Date() } = {}) {
  const at = now instanceof Date ? now : new Date(now);
  const stamp = at.toISOString();
  const up = db.prepare(`INSERT INTO items (source, source_id, task_id, stream_id, title, snippet, url, at, needs_you, payload, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source, source_id) DO UPDATE SET task_id = excluded.task_id, stream_id = excluded.stream_id, title = excluded.title,
      snippet = excluded.snippet, url = excluded.url, at = excluded.at, needs_you = excluded.needs_you, payload = excluded.payload, updated_at = excluded.updated_at`);
  const add = (source, sourceId, it) => up.run(source, String(sourceId), it.taskId || null, it.streamId || null, it.title || '', clip(it.snippet),
    it.url || null, it.at || null, it.needsYou ? 1 : 0, JSON.stringify(it.payload || {}), stamp, stamp);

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

  rankItems(db);
  return db.prepare('SELECT COUNT(*) AS n FROM items').get().n;
}

// Rank every row: needs you first, then new before seen, then the most recent. Ties break by id so the order is stable.
export function rankItems(db) {
  const rows = db.prepare('SELECT id, source, source_id, at, needs_you, state FROM items').all();
  const stateOrder = s => (s === 'new' ? 0 : s === 'seen' ? 1 : s === 'paused' ? 2 : s === 'done' ? 3 : s === 'dismissed' ? 4 : 5);
  const t = r => { const n = Date.parse(r.at || ''); return isNaN(n) ? 0 : n; };
  rows.sort((a, b) => (b.needs_you - a.needs_you) || (stateOrder(a.state) - stateOrder(b.state)) || (t(b) - t(a)) || (a.id - b.id));
  const set = db.prepare('UPDATE items SET rank = ? WHERE id = ?');
  rows.forEach((r, i) => set.run(i, r.id));
  return rows.length;
}

export function listItems(db, { limit = 50 } = {}) {
  const n = Math.max(1, Math.min(Number(limit) || 50, 500));
  return db.prepare('SELECT * FROM items ORDER BY rank IS NULL, rank, id LIMIT ?').all(n).map(toItem);
}

export function getItem(db, id) {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(Number(id));
  return row ? toItem(row) : null;
}

// POST /api/items: the user's state wins over every later derivation pass.
export function setItemState(db, id, state, now = new Date()) {
  const s = String(state || '');
  if (!USER_ITEM_STATES.includes(s)) return { error: `unknown item state "${s}" (use ${USER_ITEM_STATES.join(', ')})` };
  const row = db.prepare('SELECT id FROM items WHERE id = ?').get(Number(id));
  if (!row) return { error: `no item with id ${id}` };
  db.prepare('UPDATE items SET state = ?, updated_at = ? WHERE id = ?').run(s, (now instanceof Date ? now : new Date(now)).toISOString(), row.id);
  rankItems(db);
  return { item: getItem(db, row.id) };
}
