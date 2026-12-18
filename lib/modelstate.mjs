// What the board model adds to the state the page reads: each effort's state, tags and related links (for the menus and pickers), and the rules that
// keep merged and archived work off the columns. Read only.
//   - a merged item is hidden (its short code opens its survivor)
//   - an item of an archived, done or merged effort is off the columns (found by search); an item of a parked effort sits in To Do, Parked
// Until the effort card exists (a later commit) the page still draws one card per item, so these rules act on the items.

import { STAGE, PARKED_STATUS, isWaitingOnYou } from './placement.mjs';

const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const has = (db, table) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);

// The efforts a person can see in the menus, with their tags and related efforts. Merged efforts are not listed (their survivor is).
export function modelPayload(db) {
  if (!has(db, 'effort_tags')) return { efforts: [], tags: [] };
  const rows = db.prepare('SELECT id, title, state, state_at, state_by, state_reason, area, parent_id, created_at, updated_at FROM efforts WHERE merged_into IS NULL ORDER BY title, id').all();
  const title = new Map(rows.map(r => [r.id, r.title]));
  const tags = new Map(), related = new Map();
  for (const r of db.prepare('SELECT effort, tag FROM effort_tags ORDER BY tag').all()) { if (!tags.has(r.effort)) tags.set(r.effort, []); tags.get(r.effort).push(r.tag); }
  for (const l of db.prepare("SELECT a, b FROM effort_links WHERE kind = 'related'").all()) {
    for (const [x, y] of [[l.a, l.b], [l.b, l.a]]) { if (!related.has(x)) related.set(x, []); related.get(x).push(y); }
  }
  const efforts = rows.map(r => ({
    id: r.id, title: r.title, state: r.state, stateReason: r.state_reason || null, stateAt: r.state_at || null, area: r.area || null, parentId: r.parent_id || null,
    tags: tags.get(r.id) || [], related: (related.get(r.id) || []).map(id => ({ id, title: title.get(id) || id, state: (rows.find(x => x.id === id) || {}).state || null })).sort((a, b) => a.title.localeCompare(b.title)),
  }));
  return { efforts, tags: [...new Set(efforts.flatMap(e => e.tags))].sort() };
}

// Does anything in the store need the rules below? (No parked, archived or merged effort, no tag and no merged item: the cards pass through untouched.)
export function modelInUse(db) {
  if (!has(db, 'effort_tags')) return false;
  return !!db.prepare("SELECT 1 FROM efforts WHERE state <> 'open' UNION ALL SELECT 1 FROM effort_tags UNION ALL SELECT 1 FROM tasks WHERE merged_into IS NOT NULL LIMIT 1").get();
}

// A decision card in Waiting on you with open questions.
export const waitsWithQuestions = c => isWaitingOnYou(c) && !!c.decision && (c.decision.open || []).length > 0;

// Cards after the model's rules. `cards` is the board's card list; `effortOf(cardId)` is the effort a card is on (the placement the state payload uses,
// which includes cards that join an effort through their stream), falling back to the stored link.
export function applyModelToCards(db, cards, effortOf = () => null) {
  if (!modelInUse(db)) return cards;
  const merged = new Set(db.prepare('SELECT id FROM tasks WHERE merged_into IS NOT NULL').all().map(r => r.id));
  const efforts = new Map(db.prepare('SELECT id, state, state_reason, state_at FROM efforts').all().map(r => [r.id, r]));
  const taskEffort = new Map(db.prepare('SELECT id, effort_id FROM tasks WHERE effort_id IS NOT NULL').all().map(r => [r.id, r.effort_id]));
  const tags = new Map();
  for (const r of db.prepare('SELECT effort, tag FROM effort_tags ORDER BY tag').all()) { if (!tags.has(r.effort)) tags.set(r.effort, []); tags.get(r.effort).push(r.tag); }
  const out = [];
  for (const c of cards) {
    // A merged item is hidden, except one whose questions still wait on you: a merge never hides an open question (it shows on its own until answered).
    if (merged.has(c.id) && !waitsWithQuestions(c)) continue;
    const eid = effortOf(c.id) || taskEffort.get(c.id), e = efforts.get(eid);
    if (!e) { out.push(c); continue; }
    if (['archived', 'merged', 'done'].includes(e.state)) continue;
    const withTags = tags.has(eid) ? { ...c, effortTags: tags.get(eid) } : c;
    // A parked effort sits in Parked whatever its items say, but an item waiting on you still shows (a question inside shows in Now). ownCol is the
    // item's own column, which the roll-up reads.
    out.push(e.state === 'parked' && !['done', 'paused', 'hold'].includes(withTags.col) && !isWaitingOnYou(withTags)
      ? { ...withTags, ownCol: withTags.col, ownStatus: withTags.status, col: STAGE.TODO, status: PARKED_STATUS, colFrom: 'its effort is parked', effortParked: { reason: e.state_reason || null, at: e.state_at || null } }
      : withTags);
  }
  return out;
}
