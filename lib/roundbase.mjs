// The id of a card with its explicit round marker removed: the identity of "the same work". Shared by supersede and collapse, which both group rounds by it.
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
