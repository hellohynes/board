// Supersede: a new round of the same work opens a new card, and the earlier round's card is
// resolved as superseded so only the newest round is shown.
//
// "The same work" is the same stream plus the same base id: the card id with an explicit round
// marker removed (rev2, r2, round2, v2, proposal-2, a trailing -2). Onboarding rev1..rev4 collapse
// to one card; onboarding-spike and onboarding-tickets are different work and stay. Cards for different
// PR numbers or different ticket keys are never the same work.
//
// Pure and shared: the server uses it to hide the older cards and write their one resolution
// event, and the items pass uses it so a superseded card never becomes an item.
import { roundBase } from './roundbase.mjs';
import { effortGroups, decisionParts, collapsedTaskIds } from './collapse.mjs';

const parseAt = v => { const t = Date.parse(v || ''); return Number.isNaN(t) ? 0 : t; };
const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

export { roundBase };

// cards: [{ id, stream, title, at, archived, done }] -> [{ id, byId, title, stream, at }], newest round first.
// Only an older card that is still open is superseded: a done card is already out of the way.
// A decision card (decision:<date>/<folder>) has one head, picked by lib/collapse.mjs (folder date, then round number, then time; the newest round that is
// not archived). Every consumer of a decision effort uses that same head, so the card the page folds into is never the card this list resolves.
// Any other card keeps the generic rule: the newest `at` wins.
export function supersededCards(cards = []) {
  const out = [], plain = [], decisions = new Map();
  for (const c of cards) { if (!c || !c.id) continue; if (decisionParts(c.id)) decisions.set(c.id, c); else plain.push(c); }
  for (const g of effortGroups([...decisions.values()].map(c => ({ id: c.id, stream: c.stream, at: c.at, archived: !!c.archived })))) {
    for (const id of [...g.ids].reverse()) {
      const old = decisions.get(id);
      if (id === g.headId || old.archived || old.done) continue;
      out.push({ id, byId: g.headId, title: old.title || id, stream: old.stream || null, at: old.at || null });
    }
  }
  const groups = new Map();
  for (const c of plain) {
    if (c.archived) continue;
    const key = `${c.stream || ''}|${roundBase(c.id)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => (parseAt(b.at) - parseAt(a.at)) || String(b.id).localeCompare(String(a.id)));
    const winner = sorted[0];
    for (const old of sorted.slice(1)) {
      if (old.done) continue;
      out.push({ id: old.id, byId: winner.id, title: old.title || old.id, stream: old.stream || null, at: old.at || null });
    }
  }
  return out;
}

// The same result as a Map: old id -> the newer card's id.
export function supersededMap(cards = []) {
  return new Map(supersededCards(cards).map(s => [s.id, s.byId]));
}

// The older rounds, for tasks rows (id, title, stream_id, data, updated_at, archived_at): replaced by a newer round, or folded into one effort card. Old id -> head id.
// The one reading of "which round is current" for the items pass, the efforts list and the effort placement, so none of them can disagree.
export function supersededTaskIds(rows = []) {
  const m = supersededMap(rows.map(r => { const c = parse(r.data) || {}; return { id: r.id, stream: r.stream_id, title: r.title, at: (c.decision && c.decision.updatedAt) || r.updated_at, archived: !!r.archived_at }; }));
  for (const [id, head] of collapsedTaskIds(rows)) if (!m.has(id)) m.set(id, head); // archived older rounds: out of the way too, under the same head
  return m;
}
