// The PR sweep: every open PR of yours gets a card, or joins the card of its effort (lib/prmatch.mjs). A merged PR only joins a card that already
// matches it; it never gets a card of its own. Open-PR cards get their text from the normal scribe pass, within the hourly limit. Safe to run any time;
// existing cards are never overwritten. The server runs this on a timer (server.mjs); `node bin/scribe.mjs sweep [--dry]` runs it by hand.
import { listMyPrs, planSeed, applySeed } from './seed.mjs';
import { gatherContext } from './scribe.mjs';
import { linksFromEvents } from './prlinks.mjs';
import { flushMirrors } from './mirrors.mjs';

export async function sweepPrs({ dir, streamsDir, db, log = () => {}, dry = false, listPrs = listMyPrs } = {}) {
  const { prs, errors } = await listPrs();
  errors.forEach(e => log('gh:', e));
  if (errors.length >= 5 && !prs.length) { log('sweep skipped: GitHub is not answering'); return { items: [], created: 0 }; } // never plan from a half-read list
  const ctx = gatherContext({ dir, streamsDir, db });
  const plan = planSeed({ prs, boardCards: ctx.board.cards, fileCards: [...ctx.files.values()].map(f => f.card), streams: ctx.streams, streamCards: false, mergedCards: false, effortCards: ctx.effortCards || [], links: linksFromEvents(ctx.events), archived: ctx.archivedIds || new Set() });
  const open = prs.filter(p => p.state === 'open').length;
  if (plan.items.length || dry) log(`sweep: ${open} open and ${prs.length - open} recently merged PRs; ${plan.items.length} new cards or additions planned, ${plan.skipped.length} already covered`);
  plan.items.forEach(i => log(`  + ${i.attach || i.link ? `${(i.attach || i.link).cardId} gets #${(i.attach || i.link).pr.n} (${(i.attach || i.link).pr.state})` : `${i.card.id} [${i.card.stream}] ${i.card.title}`}`));
  if (dry) return { items: plan.items, created: 0 };
  const created = applySeed(dir, plan.items, new Date(), { streamsDir, log, db });
  if (created) log(`sweep wrote ${created}`);
  if (created && db) for (const f of flushMirrors(db, { dir }).failed) log(`mirror ${f.kind} not written: ${f.error}`); // the copies follow the store (a no-op while mirrors are off); a failed one stays dirty and the server retries it
  return { items: plan.items, created };
}
