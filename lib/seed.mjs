// Seeding: cards for what matters now, built from sources (gh, stream files, board.json), never from memory.
// Deterministic. It writes a code-built starting card plus one event of raw facts per item; the scribe then writes the text.
// Dedupe: a PR already on any card (board.json or cards/) gets no new card; a stream that already has an open card gets none.
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { run } from './hc.mjs';
import { appendEvent, makeEvent, MAX_FACTS } from './events.mjs';
import { writeCardFile, gatherContext, cardInputs } from './scribe.mjs';
import { loadState, saveState } from './scribestate.mjs';
import { fileNameFor } from './cardfiles.mjs';
import { loadStreamFiles, mergeStreams } from './streams.mjs';

export const REPOS = ['dialpad/design', 'dialpad/dialtone', 'dialpad/dialpad-uikits', 'dialpad/firespotter', 'dialpad/claude-code-plugins'];
export const MERGED_DAYS = 7; // merged PRs this recent get a card (in Done) when they have none
const KEY = /\b(?:DDT|DLT|DP|RYT|UC)-\d+\b/;
const short = s => String(s || '').replace(/\s+/g, ' ').trim();
// A PR title as a card title: no commit-style prefix, no ticket key, no NO-JIRA, no trailing code name in parentheses.
export function cleanTitle(t) {
  let s = short(t).replace(/^\w+(\([^)]*\))?!?:\s*/, '').replace(/\bNO-JIRA\b:?/g, '').replace(new RegExp(KEY.source + ':?', 'gi'), '').replace(/\s*\([a-z]+-[a-z]+\)\s*$/, '').replace(/\s+/g, ' ').replace(/^[\s,:()-]+/, '').trim();
  s = s || short(t); return s.charAt(0).toUpperCase() + s.slice(1);
}
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// gh pr list for the user's open PRs: [{ repo, number, title, headRefName, url, reviewDecision, isDraft, updatedAt, checks }]
export async function listOpenPrs(runner = run) {
  const out = [], errors = [];
  for (const repo of REPOS) {
    const r = await runner('gh', ['pr', 'list', '--repo', repo, '--author', '@me', '--state', 'open', '--limit', '100', '--json', 'number,title,headRefName,url,reviewDecision,isDraft,updatedAt,statusCheckRollup'], { timeout: 60000 });
    if (!r.ok) { errors.push(`${repo}: ${r.error || 'gh failed'}`); continue; }
    try { for (const p of JSON.parse(r.stdout)) out.push({ repo, ...p, checks: countChecks(p.statusCheckRollup) }); } catch (e) { errors.push(`${repo}: unreadable gh output`); }
  }
  return { prs: out, errors };
}
// The user's PRs the board must show: open ones, and ones merged in the last `days` days. -> { prs: [{ repo, state: 'open'|'merged', number, title, headRefName, url, mergedAt?, ... }], errors }
export async function listMyPrs(runner = run, { days = MERGED_DAYS, now = Date.now(), repos = REPOS } = {}) {
  const out = [], errors = [], cutoff = now - days * 864e5;
  for (const repo of repos) {
    const base = ['pr', 'list', '--repo', repo, '--author', '@me', '--limit', '100'];
    const o = await runner('gh', [...base, '--state', 'open', '--json', 'number,title,headRefName,url,reviewDecision,isDraft,updatedAt,statusCheckRollup'], { timeout: 60000 });
    if (!o.ok) errors.push(`${repo}: ${o.error || 'gh failed'}`);
    else try { for (const p of JSON.parse(o.stdout)) out.push({ repo, state: 'open', ...p, checks: countChecks(p.statusCheckRollup) }); } catch (e) { errors.push(`${repo}: unreadable gh output`); }
    const m = await runner('gh', [...base, '--state', 'merged', '--json', 'number,title,headRefName,url,mergedAt,updatedAt'], { timeout: 60000 });
    if (!m.ok) errors.push(`${repo}: ${m.error || 'gh failed'}`);
    else try { for (const p of JSON.parse(m.stdout)) if (Date.parse(p.mergedAt) >= cutoff) out.push({ repo, state: 'merged', ...p, checks: { pass: 0, fail: 0, pending: 0 } }); } catch (e) { errors.push(`${repo}: unreadable gh output`); }
  }
  return { prs: out, errors };
}
function countChecks(rollup) {
  const c = { pass: 0, fail: 0, pending: 0 };
  for (const x of rollup || []) { const v = String(x.conclusion || x.state || '').toUpperCase(), done = x.status ? String(x.status).toUpperCase() === 'COMPLETED' : true; if (!done || !v || v === 'PENDING' || v === 'EXPECTED') c.pending += 1; else if (['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(v)) c.pass += 1; else c.fail += 1; }
  return c;
}
export const prCardId = (repo, n) => `pr-${repo.split('/')[1]}-${n}`;

// Which stream a PR belongs to: a card with the same ticket, else a stream file that names the PR number or the ticket, else "other".
export function guessPrStream(pr, key, ctx) {
  if (key) { const c = [...ctx.cards].find(x => x.ref === key && x.stream); if (c) return c.stream; }
  for (const s of ctx.streams) { const text = [s.stand, s.tickets, s.next].join(' '); if (new RegExp(`(?:#|PR |pull/)${pr.number}\\b`).test(text) || (key && text.includes(key))) return s.id; }
  return 'other';
}

// -> { items: [{ card, event }], skipped: [..] } without touching any file.
export function planSeed({ prs, boardCards, fileCards, streams, streamCards = true }) {
  const cards = [...boardCards, ...fileCards], have = new Set(cards.map(c => c.id));
  // a hand card's PR often has no repo: then the number alone matches (numbers do not collide across these four repos in practice)
  const covers = pr => cards.some(c => (c.prs || []).some(p => p.n === pr.number && (!p.repo || p.repo === pr.repo)));
  const items = [], skipped = [], ctx = { cards, streams };
  for (const pr of prs) {
    const id = prCardId(pr.repo, pr.number);
    if (covers(pr)) { skipped.push([id, 'already on a card']); continue; }
    if (have.has(id)) { skipped.push([id, 'card exists']); continue; }
    const key = (KEY.exec(pr.title) || KEY.exec(pr.headRefName) || [])[0] || '', stream = guessPrStream(pr, key, ctx);
    // A PR joins its stream's card when the stream has exactly one open card file (never a hand card in board.json); otherwise it gets its own card.
    const pool = stream === 'other' ? [] : fileCards.filter(c => c.stream === stream && c.col !== 'done' && !c.auto && !String(c.id).startsWith('agent:'));
    const state = pr.state === 'merged' ? 'merged' : 'open';
    if (pool.length === 1 && pool[0].id) {
      const facts = state === 'merged' ? `PR #${pr.number} "${cut(short(pr.title), 110)}" merged on ${String(pr.mergedAt).slice(0, 10)} in ${pr.repo}.` : `Open PR #${pr.number} "${cut(short(pr.title), 110)}" on branch ${pr.headRefName} in ${pr.repo}, added to this stream's card.`;
      items.push({ attach: { cardId: pool[0].id, pr: { n: pr.number, repo: pr.repo, state } }, event: { card: pool[0].id, kind: 'pr', facts: cut(facts, MAX_FACTS), refs: { pr: `${pr.repo}#${pr.number}`, ...(key ? { jira: key } : {}), stream } } });
      continue;
    }
    if (state === 'merged') { // a merged PR with no card: its own card, already in Done, text from the title (no model needed)
      const day = String(pr.mergedAt).slice(0, 10), title = cut(cleanTitle(pr.title), 80);
      const ev = { kind: 'pr', facts: cut(`PR #${pr.number} "${cut(short(pr.title), 110)}" merged on ${day} in ${pr.repo}.`, MAX_FACTS), refs: { pr: `${pr.repo}#${pr.number}`, ...(key ? { jira: key } : {}), ...(stream !== 'other' ? { stream } : {}) } };
      items.push({ noModel: true, card: { id, col: 'done', title, stream, status: 'Done', ref: key, branch: pr.headRefName, prs: [{ n: pr.number, repo: pr.repo, state: 'merged' }], need: '', line: cut(`Merged ${day}`, 120), drawer: { changed: cut(`PR #${pr.number} merged on ${day}: ${title}`, 400) }, updatedAt: pr.mergedAt }, event: { card: id, ...ev } });
      continue;
    }
    const facts = cut(`Open PR #${pr.number} "${cut(short(pr.title), 110)}" on branch ${pr.headRefName} in ${pr.repo}. Review: ${(pr.reviewDecision || 'none yet').toLowerCase().replace('_', ' ')}${pr.isDraft ? ', draft' : ''}. Checks: ${pr.checks.pass} passing, ${pr.checks.fail} failing, ${pr.checks.pending} running. Last updated ${String(pr.updatedAt).slice(0, 10)}.`, MAX_FACTS);
    items.push({ card: { id, col: 'review', title: cut(cleanTitle(pr.title), 80), stream, status: 'Awaiting review', ref: key, branch: pr.headRefName, prs: [{ n: pr.number, repo: pr.repo, state: 'open' }], need: '', drawer: { changed: 'No update recorded' }, updatedAt: pr.updatedAt },
      event: { card: id, kind: 'pr', facts, refs: { pr: `${pr.repo}#${pr.number}`, ...(key ? { jira: key } : {}), ...(stream !== 'other' ? { stream } : {}) } } });
  }
  // PRs no stream file names: a sibling PR with the same title stem, else the one active stream whose text mentions the repo
  const stem = t => short(t).replace(KEY, '').replace(/^[\s:()-]+/, '').toLowerCase().split(' ').slice(0, 4).join(' ');
  const bySt = new Map(items.filter(i => i.card && !i.noModel && i.card.stream !== 'other').map(i => [stem(i.card.title), i.card.stream]));
  for (const it of items) {
    if (!it.card || it.noModel || it.card.stream !== 'other' || it.event.kind !== 'pr') continue;
    const repoName = it.card.prs[0].repo.split('/')[1], mentions = streams.filter(s => s.status === 'active' && new RegExp(`\\b${repoName}\\b`, 'i').test([s.description, s.stand, s.tickets, s.next].join(' ')));
    const st = bySt.get(stem(it.card.title)) || (mentions.length === 1 ? mentions[0].id : 'other');
    if (st !== 'other') { it.card.stream = st; it.event.refs.stream = st; }
  }
  const openByStream = new Set(cards.filter(c => c.col !== 'done').map(c => c.stream)); for (const it of items) if (it.card && !it.noModel) openByStream.add(it.card.stream);
  for (const s of streamCards ? streams : []) {
    if (s.status !== 'active' || openByStream.has(s.id)) continue;
    const id = `stream-${s.id}`.slice(0, 90); if (have.has(id)) continue;
    const facts = cut(`Stream "${s.name}" is active and has no open card. Next step recorded in the stream file: ${short(s.next || 'none')}`, MAX_FACTS);
    items.push({ card: { id, col: 'idle', title: cut(s.name, 80), stream: s.id, status: 'Idle', ref: '', branch: '', prs: [], need: '', drawer: { changed: 'No update recorded' }, updatedAt: s.date ? `${s.date}T12:00:00.000Z` : new Date().toISOString() }, event: { card: id, kind: 'note', facts, refs: { stream: s.id } } });
  }
  return { items, skipped };
}
// Writes the starting cards and events. Existing card files are never overwritten (an attach only adds a PR to a card file).
// Cards that came with their own text (merged PRs) are marked as written, so the model is not spent on them.
// Returns the number of cards created or changed.
export function applySeed(dir, items, now = new Date(), { streamsDir, log = () => {} } = {}) {
  let n = 0; const adopt = [];
  for (const it of items) {
    try {
      const cardId = it.attach ? it.attach.cardId : it.card.id, file = join(dir, 'cards', fileNameFor(cardId));
      if (it.attach ? !existsSync(file) : existsSync(file)) continue;
      if (it.attach && JSON.parse(readFileSync(file, 'utf8')).prs.some(x => x.n === it.attach.pr.n && x.repo === it.attach.pr.repo)) continue;
      // the event first: a title the credential guard refuses (a long token-like word) falls back to plain facts, and a card is never left without its event
      const ev = it.event, tryEvent = facts => appendEvent(join(dir, 'events.jsonl'), makeEvent(ev.card, ev.kind, facts, ev.refs, now));
      let r = tryEvent(ev.facts);
      if (r.error) r = tryEvent(`PR ${ev.refs.pr} ${/ merged on /.test(ev.facts) ? 'merged' : 'is open'}.`);
      if (r.error) throw new Error(r.error);
      if (it.attach) { const card = JSON.parse(readFileSync(file, 'utf8')); card.prs = [...(card.prs || []), it.attach.pr]; writeCardFile(dir, card, fileNameFor(cardId)); }
      else { writeCardFile(dir, it.card); if (it.noModel) adopt.push(it.card.id); }
      n += 1;
    } catch (e) { log(`sweep: skipped ${it.attach ? it.attach.cardId : it.card.id}: ${e.message}`); } // one bad item never stops the rest
  }
  if (adopt.length) { // after the events exist, so the stored hash matches what the scribe will compute
    const ctx = gatherContext({ dir, streamsDir }), st = loadState(dir), at = now.toISOString();
    for (const id of adopt) { const inp = cardInputs(ctx, id); st.hashes[id] = { hash: inp.hash, at, prs: inp.prStates }; }
    saveState(dir, st, now.getTime());
  }
  return n;
}
