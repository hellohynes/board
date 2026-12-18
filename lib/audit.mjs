// The audit rules, pure. prs: [{ repo, number, state: 'open'|'merged', title }] from gh. cards: the cards as the page gets them (/api/state).
// `missing`: an open PR with no card. A merged PR with none is not missing: the sweep gives a merged PR no card of its own.
// `unlinked`: a PR whose ticket key names one card (its effort) that does not list it, so the PR should join that card.
// A card "has" a PR when a chip has the same number and the same repo (or no repo: a hand card's PR often has none).
import { matchPr } from './prmatch.mjs';
const has = (c, pr) => (c.prs || []).some(p => p.n === pr.number && (!p.repo || p.repo === pr.repo));
export function auditPrs(prs, cards) {
  const missing = [], disagree = [], unlinked = [], seen = new Set();
  const bad = (c, why) => { const k = c.id + why; if (!seen.has(k)) { seen.add(k); disagree.push({ card: c.id, col: c.col, why }); } };
  for (const pr of prs) {
    const m = matchPr(pr, cards.filter(c => !has(c, pr)));
    if (m.how === 'key') unlinked.push({ pr, card: m.id });
    const mine = cards.filter(c => has(c, pr));
    if (!mine.length) { if (pr.state === 'open') missing.push(pr); continue; }
    for (const c of mine) {
      const chip = (c.prs || []).find(p => p.n === pr.number && (!p.repo || p.repo === pr.repo));
      if (chip.repo && chip.state !== pr.state && !(pr.state === 'open' && ['open', 'approved', 'changes'].includes(chip.state))) bad(c, `chip for #${pr.number} says ${chip.state}, GitHub says ${pr.state}`);
      const sticky = c.pin || c.activity === 'chief-replying' || c.auto === 'decision' || (c.drawer && c.drawer.options && c.drawer.options.length);
      const others = (c.prs || []).filter(p => p !== chip);
      if (pr.state === 'merged' && c.col !== 'done' && !sticky && !others.length) bad(c, `#${pr.number} is merged but the card is in ${c.col}`);
      if (pr.state === 'open' && c.col === 'done') bad(c, `#${pr.number} is open but the card is Done`);
    }
  }
  return { missing, disagree, unlinked };
}
