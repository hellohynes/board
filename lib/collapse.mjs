// One card per effort. A decision effort that asks in several rounds leaves one card per round (folders chat-organization, -r2 ... -r11);
// this folds them into the newest card (the head). The older cards stay in the store and in the payload, flagged `collapsedInto`, so an old
// id or short code still opens; their questions and answers show on the head's History as "Round N". Nothing on disk is rewritten.
// Pure: the server runs it on the payload cards and the item and archive checks run it on store rows.
import { roundBase } from './roundbase.mjs';

const DECISION = /^decision:(\d{4}-\d{2}-\d{2})\/(.+)$/;
const ROUND_SUFFIX = /-(?:rev|r|round|v)(\d+)[a-z]?$|-proposal-(\d+)$|-(\d{1,2})$/;
const parseAt = v => { const t = Date.parse(v || ''); return Number.isNaN(t) ? 0 : t; };

// { date, folder } of a decision card id, or null for any other card.
export function decisionParts(id) {
  const m = DECISION.exec(String(id || ''));
  return m ? { date: m[1], folder: m[2] } : null;
}

// The one test for "is this a decision card": the id has the decision:<date>/<folder> shape. The `auto` field is not consulted, so a card
// that supersede drops from the list is always one the page folds into its head (and keeps `collapsedInto`), whatever its `auto` says.
export const isDecisionCard = c => !!(c && decisionParts(c.id));

// The folder with its round marker removed: -r<N>, -r<N><letter> and -round<N> as asked for, plus the markers lib/supersede.mjs already
// treats as rounds (-rev<N>, -v<N>, -proposal-<N>, a trailing -<N>), so both systems agree on what "the same work" is.
// A bare trailing number of three or more digits is a PR or ticket number (usage-bar-15629), not a round, so it is left alone.
export function effortBase(folder) {
  const s = String(folder || '').toLowerCase().replace(/-(r\d+)[a-z]$/, '-$1');
  return /-\d{3,}$/.test(s) ? s : roundBase(s);
}

// The round number a folder name carries (a name with no marker is round 1 of its effort).
// A name effortBase leaves whole carries no marker even when it ends in digits (pr-12, dp-12 are PR and ticket numbers), so it is round 1.
function markerNumber(folder) {
  if (effortBase(folder) === String(folder || '').toLowerCase()) return 1;
  const m = ROUND_SUFFIX.exec(String(folder || '').toLowerCase());
  return m ? Number(m[1] || m[2] || m[3]) : 1;
}

// cards: [{ id, stream, at, archived }] (decision cards only; anything else is ignored).
// -> [{ key, headId, ids }] for each effort with two or more cards; `ids` run oldest to newest and include the head.
// The head is the newest card that is not archived (so an open round is never hidden behind an archived one), else the newest overall.
export function effortGroups(cards = []) {
  const groups = new Map();
  for (const c of cards) {
    if (!isDecisionCard(c)) continue;
    const parts = decisionParts(c.id);
    const key = `${c.stream || ''}|${effortBase(parts.folder)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ id: c.id, archived: !!c.archived, order: [parts.date, markerNumber(parts.folder), parseAt(c.at)] });
  }
  const cmp = (a, b) => (a.order[0] < b.order[0] ? -1 : a.order[0] > b.order[0] ? 1 : (a.order[1] - b.order[1]) || (a.order[2] - b.order[2]) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    list.sort(cmp);
    const head = [...list].reverse().find(x => !x.archived) || list[list.length - 1];
    out.push({ key, headId: head.id, ids: list.map(x => x.id) });
  }
  return out;
}

// Old card id -> its head's id, for every collapsed card.
export function collapsedMap(cards = []) {
  const m = new Map();
  for (const g of effortGroups(cards)) for (const id of g.ids) if (id !== g.headId) m.set(id, g.headId);
  return m;
}

// One store row as a collapse input. The stream is the one the card file names (what the page groups rounds by), else the stream column:
// a round stored before its stream existed has a null column but still names the stream, and must group with the rounds stored after.
export function roundInput(r) {
  let d = null; try { d = r.data ? JSON.parse(r.data) : null; } catch { /* a broken row just has no decision time or stream */ }
  return { id: r.id, stream: (d && d.stream) || r.stream_id, title: r.title, at: (d && d.decision && d.decision.updatedAt) || r.updated_at, archived: !!r.archived_at };
}

// The same from store rows ({ id, stream_id, data, updated_at, archived_at }), for the item and archive checks.
export function collapsedTaskIds(rows = []) {
  return collapsedMap(rows.map(roundInput).filter(isDecisionCard));
}

// The titles of a round's questions nobody answered (it was replaced by a newer round first).
const unansweredOf = c => {
  const dec = c.decision || {}, open = (dec.rounds && dec.rounds.open) || dec.open || [];
  return open.map(id => { const it = (dec.items || []).find(i => i.id === id); return it ? { id, title: it.title || id } : null; }).filter(Boolean);
};

// The payload cards with the collapse applied. An older card gets `collapsedInto`; the head gets `effort { rounds }` and
// `decision.rounds.earlier`: one entry per older round, newest first, with that card's own History groups.
export function collapseEfforts(cards = []) {
  const byId = new Map(cards.map(c => [c.id, c]));
  const groups = effortGroups(cards.filter(isDecisionCard).map(c => ({ id: c.id, stream: c.stream, at: (c.decision && c.decision.updatedAt) || c.updatedAt, archived: !!c.archived })));
  if (!groups.length) return cards;
  const patch = new Map();
  for (const g of groups) {
    const earlier = [];
    g.ids.forEach((id, i) => {
      if (id === g.headId) return;
      const c = byId.get(id);
      patch.set(id, { ...c, collapsedInto: g.headId });
      earlier.push({ id, round: i + 1, title: c.title, at: (c.decision && c.decision.updatedAt) || c.updatedAt || null, archived: !!c.archived, history: (c.decision && c.decision.rounds && c.decision.rounds.history) || [], unanswered: unansweredOf(c) });
    });
    const head = byId.get(g.headId);
    earlier.sort((a, b) => b.round - a.round);
    patch.set(g.headId, { ...head, effort: { rounds: g.ids.length, round: g.ids.indexOf(g.headId) + 1, key: g.key }, decision: { ...head.decision, rounds: { ...((head.decision && head.decision.rounds) || { open: [], fresh: [], current: {}, history: [] }), earlier } } });
  }
  return cards.map(c => patch.get(c.id) || c);
}
