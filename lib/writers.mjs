// The writers' side of the operations layer. event.mjs, post_update, request_review, the PR sweep and the rules engine do not write items
// themselves: they call these, which call runOp (lib/ops.mjs), so one set of rules (search before create, who may do what, an audit event)
// applies to a person at the page and to an agent on a tool.
//
//   postFact        a fact on a card. A card the board already has gets the event; a new id needs an effort and becomes an item (add_item).
//   reviewRequested a PR is ready: it joins the item that carries it (by key), or becomes a pr item on the effort. Never "the effort's only card".
//   dedupePrItems   rule: two items for one PR on one effort become one (the old sweep id and the new one).
//   markMergedDone  rule: a merged PR's item is done, never archived.
import { appendEventToStore } from './storewrites.mjs';
import { makeEvent, validateEvent } from './events.mjs';
import { runOp } from './ops.mjs';
import { normalizePr, resolveEffort, resolveItem, survivorOf } from './matches.mjs';
import { parsePrRef } from './prlinks.mjs';
import { registerItem } from './itemkeys.mjs';

const oneLine = (s, n = 200) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
// A card id the board derives or keeps outside the items: a terminal's card, a chat. Facts on them need no effort.
const DERIVED = /^(agent|chat):/i;

// The kind a new item gets from the fact that created it.
function kindForFact(kind, refs) {
  if (refs.pr && parsePrRef(String(refs.pr))) return 'pr';
  if (kind === 'blocked') return 'question';
  if (kind === 'ticket') return 'ticket';
  return 'todo';
}

// -> { ok: true, seq, itemId, created, warning? } or { ok: false, error }.
export function postFact(db, { card, kind, facts, refs = {}, effort = null, actor = 'agent', actorKind = 'agent', source = 'mcp', now = new Date() }) {
  const wanted = String(card || '').trim();
  let itemId = null, created = false, warning = null;
  const row = wanted ? resolveItem(db, wanted) : null;
  if (row) itemId = survivorOf(db, 'tasks', row); // a merged item's code lands on its survivor
  else if (wanted && !DERIVED.test(wanted)) {
    const eff = effort || refs.stream || null;
    const asEffort = !effort && resolveEffort(db, wanted);
    if (asEffort) { /* a fact about the effort itself: no item */ }
    else {
      if (!eff) return { ok: false, error: `"${oneLine(wanted, 80)}" is not a card on the board. Name the effort (effort) the fact belongs to: a new card is an item on an effort, and the board does not make cards from a bare id.` };
      const r = runOp(db, { op: 'add_item', actorKind, actor, now, args: { effort: eff, kind: kindForFact(kind, refs), title: oneLine(facts, 90) || wanted, id: wanted, pr: refs.pr, ticket: refs.jira, terminal: refs.terminal } });
      if (!r.ok) return { ok: false, error: r.error };
      itemId = r.itemId; created = !r.existing;
    }
  }
  const target = itemId || wanted;
  const event = makeEvent(target, kind, facts, { ...refs, ...(effort && !refs.stream ? { stream: String(effort) } : {}) }, now);
  const errs = validateEvent(event);
  if (errs.length) return { ok: false, error: errs.join('; ') };
  if (itemId && refs.pr) {
    const key = normalizePr(db, refs.pr);
    if (key) {
      const r = runOp(db, { op: 'attach_key', actorKind, actor, now, args: { item: itemId, kind: 'pr', key: refs.pr } });
      if (!r.ok) warning = r.error;
    }
  }
  const seq = appendEventToStore(db, event, source);
  return { ok: true, seq, event, itemId, created, ...(warning ? { warning } : {}) };
}

// request_review: a PR is ready for the user. -> { ok, itemId, created, key } or { ok: false, error }.
export function reviewRequested(db, { effortId, pr, note, card = null, actor = 'agent', now = new Date() }) {
  const p = parsePrRef(String(pr || '').trim());
  if (!p) return { ok: false, error: 'pr must look like owner/repo#123' };
  const key = `${p.repo}#${p.n}`;
  let itemId = null, created = false;
  if (card) {
    const row = resolveItem(db, String(card));
    if (!row) return { ok: false, error: `no card ${oneLine(card, 80)}` };
    itemId = survivorOf(db, 'tasks', row);
    const r = runOp(db, { op: 'attach_key', actorKind: 'agent', actor, now, args: { item: itemId, kind: 'pr', key } });
    if (!r.ok) return { ok: false, error: r.error };
  } else {
    // By key: the item that already carries the PR, wherever it came from; only then a new pr item on the effort.
    const r = runOp(db, { op: 'add_item', actorKind: 'agent', actor, now, args: { effort: effortId, kind: 'pr', title: oneLine(note, 90) || `Review ${key}`, pr: key, note: note ? `Review requested: ${oneLine(note, 300)}` : undefined } });
    if (!r.ok) return { ok: false, error: r.error };
    itemId = r.itemId; created = !r.existing;
  }
  return { ok: true, itemId, created, key };
}

// ---- rules ----
// The sweep's current id for a PR is pr-<owner>-<repo>-<n>: that item is the one to keep.
const canonicalFor = (key, id) => { const [path, n] = String(key).split('#'); return id === `pr-${path.replace('/', '-')}-${n}`; };

// Two items that carry the same PR on the same effort become one (the old sweep id and the new one). The rule only merges these; it never
// picks between efforts. -> the merges it made: [{ dup, into }].
export function dedupePrItems(db, { actor = 'rule:pr-sweep', now = new Date() } = {}) {
  // A decision card and an item waiting on you are never merged by the rule: their questions would disappear with them (only a person merges those).
  const rows = db.prepare(`SELECT k.key, t.id, t.effort_id, t.rowid r FROM item_keys k JOIN tasks t ON t.id = k.item_id
    WHERE k.kind = 'pr' AND t.merged_into IS NULL AND t.archived_at IS NULL AND t.id NOT LIKE 'decision:%' AND COALESCE(t.stage_id, '') <> 'waiting' ORDER BY t.rowid`).all();
  const groups = new Map();
  for (const r of rows) { const g = `${r.key}\0${r.effort_id || ''}`; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); }
  const merged = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const keep = list.find(x => canonicalFor(x.key, x.id)) || list[0];
    for (const dup of list) {
      if (dup.id === keep.id) continue;
      const r = runOp(db, { op: 'merge_items', actorKind: 'rule', actor, now, args: { item: dup.id, into: keep.id, reason: `the same PR ${keep.key}` } });
      if (r.ok) merged.push({ dup: dup.id, into: keep.id });
    }
  }
  return merged;
}

// A merged PR's item is done; nothing is archived (archive is the user's). -> true when it was newly marked.
export function markMergedDone(db, itemId, { actor = 'rule:archive-on-merge', reason = null, now = new Date() } = {}) {
  registerItem(db, itemId, { by: 'rule' }); // its PR keys come from the PRs it lists
  const r = runOp(db, { op: 'mark_item_done', actorKind: 'rule', actor, now, args: { item: itemId, reason } });
  return r.ok && !r.already;
}
