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
const parseAt = v => { const t = Date.parse(v || ''); return Number.isNaN(t) ? 0 : t; };

export function roundBase(id) {
  const s = String(id || '').toLowerCase().trim();
  // A named round marker is the whole answer: do not then strip the PR number in pr-15706-round2.
  if (/-(?:rev|r|round|v)\d+$/.test(s)) return s.replace(/-(?:rev|r|round|v)\d+$/, '');
  if (/-proposal-\d+$/.test(s)) return s.replace(/-proposal-\d+$/, '-proposal');
  // A bare trailing number is a round only when it is one or two digits and the id is not a PR or ticket id:
  // pr-ada-17140 and pr-design-12 are different PRs, ddt-1234 and dp-12 are different tickets, never rounds of one card.
  if (/^pr-/.test(s) || /^[a-z]{2,5}-\d+$/.test(s.split('/').pop())) return s;
  return s.replace(/-\d{1,2}$/, '');
}

// cards: [{ id, stream, title, at, archived, done }] -> [{ id, byId, title, stream, at }], newest round first.
// Only an older card that is still open is superseded: a done card is already out of the way.
export function supersededCards(cards = []) {
  const groups = new Map();
  for (const c of cards) {
    if (!c || !c.id || c.archived) continue;
    const key = `${c.stream || ''}|${roundBase(c.id)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const out = [];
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
