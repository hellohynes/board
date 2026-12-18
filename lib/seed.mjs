// Seeding: cards for what matters now, built from sources (gh, stream files, board.json), never from memory.
// Deterministic. It writes a code-built starting card plus one event of raw facts per item; the scribe then writes the text.
// Dedupe: a PR already on any card (board.json or cards/) gets no new card; a stream that already has an open card gets none.
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, readFileSync } from 'node:fs';
import { run } from './hc.mjs';
import { appendEvent, makeEvent, validateEvent, MAX_FACTS } from './events.mjs';
import { writeCardFile, gatherContext, cardInputs } from './scribe.mjs';
import { loadState, saveState } from './scribestate.mjs';
import { fileNameFor } from './cardfiles.mjs';
import { matchPr } from './prmatch.mjs';
import { countChecks } from './checks.mjs';
import { appendEventToStore } from './storewrites.mjs';
import { ownCard } from './dbsource.mjs';

// AdaSupport/monorepo is read with the same (work) gh login as the dialpad repos; the Ada work is under it.
export const REPOS = ['dialpad/design', 'dialpad/dialtone', 'dialpad/dialpad-uikits', 'dialpad/firespotter', 'dialpad/claude-code-plugins', 'AdaSupport/monorepo'];
// ~/.local/bin/gh swaps in the personal token when the current folder's git origin is a personal repo (the board's folder is one), and the personal
// login cannot see the work repos. Every gh call here runs from a folder with no git origin, so the active work account answers.
const GH_CWD = tmpdir();
const SEARCH_OWNERS = ['dialpad'];
export const MERGED_DAYS = 7; // merged PRs this recent get a card (in Done) when they have none
const KEY = /\b(?:DDT|DLT|DP|RYT|UC|LOOP|AGI)-\d+\b/;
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
    const r = await runner('gh', ['pr', 'list', '--repo', repo, '--author', '@me', '--state', 'open', '--limit', '100', '--json', 'number,title,headRefName,url,reviewDecision,isDraft,updatedAt,statusCheckRollup'], { timeout: 60000, cwd: GH_CWD });
    if (!r.ok) { errors.push(`${repo}: ${r.error || 'gh failed'}`); continue; }
    try { for (const p of JSON.parse(r.stdout)) out.push({ repo, ...p, checks: countChecks(p.statusCheckRollup) }); } catch (e) { errors.push(`${repo}: unreadable gh output`); }
  }
  return { prs: out, errors };
}
// Every repo that has an open PR of the user's in the dialpad org, plus the fixed list (AdaSupport/monorepo is outside that org). A failed search falls
// back to the fixed list and says so in `errors`; a repo that only has merged PRs is still in the fixed list or joins on its next open PR.
// Read only: one gh search, from a neutral folder.
export async function discoverRepos(runner = run, { owners = SEARCH_OWNERS } = {}) {
  const repos = new Set(REPOS), errors = [];
  for (const owner of owners) {
    const r = await runner('gh', ['search', 'prs', '--author', '@me', '--state', 'open', '--owner', owner, '--limit', '100', '--json', 'repository'], { timeout: 60000, cwd: GH_CWD });
    if (!r.ok) { errors.push(`search ${owner}: ${r.error || 'gh failed'}`); continue; }
    try { for (const p of JSON.parse(r.stdout)) if (p.repository && /^[\w.-]+\/[\w.-]+$/.test(p.repository.nameWithOwner || '')) repos.add(p.repository.nameWithOwner); } catch (e) { errors.push(`search ${owner}: unreadable gh output`); }
  }
  return { repos: [...repos], errors };
}
// The user's PRs the board must show: open ones, and ones merged in the last `days` days. -> { prs: [{ repo, state: 'open'|'merged', number, title, headRefName, url, mergedAt?, ... }], errors }
export async function listMyPrs(runner = run, { days = MERGED_DAYS, now = Date.now(), repos = null } = {}) {
  const out = [], errors = [], cutoff = now - days * 864e5;
  if (!repos) { const d = await discoverRepos(runner); repos = d.repos; errors.push(...d.errors); }
  for (const repo of repos) {
    const base = ['pr', 'list', '--repo', repo, '--author', '@me', '--limit', '100'];
    const o = await runner('gh', [...base, '--state', 'open', '--json', 'number,title,headRefName,url,reviewDecision,isDraft,updatedAt,statusCheckRollup'], { timeout: 60000, cwd: GH_CWD });
    if (!o.ok) errors.push(`${repo}: ${o.error || 'gh failed'}`);
    else try { for (const p of JSON.parse(o.stdout)) out.push({ repo, state: 'open', ...p, checks: countChecks(p.statusCheckRollup) }); } catch (e) { errors.push(`${repo}: unreadable gh output`); }
    const m = await runner('gh', [...base, '--state', 'merged', '--json', 'number,title,headRefName,url,mergedAt,updatedAt'], { timeout: 60000, cwd: GH_CWD });
    if (!m.ok) errors.push(`${repo}: ${m.error || 'gh failed'}`);
    else try { for (const p of JSON.parse(m.stdout)) if (Date.parse(p.mergedAt) >= cutoff) out.push({ repo, state: 'merged', ...p, checks: { pass: 0, fail: 0, pending: 0 } }); } catch (e) { errors.push(`${repo}: unreadable gh output`); }
  }
  return { prs: out, errors };
}
// One id per PR, owner and repo included so two repos with the same name never share a card: pr-dialpad-design-553. The trailing number is a PR number,
// which supersede and round collapsing never read as a round. Cards made before the owner joined the id are pr-<repo>-<n>: planSeed still treats those as taken.
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
export const prCardId = (repo, n) => `pr-${slug(repo.split('/')[0])}-${slug(repo.split('/')[1])}-${n}`;
export const legacyPrCardId = (repo, n) => `pr-${repo.split('/')[1]}-${n}`;

// Which stream a PR belongs to: a card with the same ticket, else a stream file that names the PR number or the ticket, else "other".
export function guessPrStream(pr, key, ctx) {
  if (key) { const c = [...ctx.cards].find(x => x.ref === key && x.stream); if (c) return c.stream; }
  for (const s of ctx.streams) { const text = [s.stand, s.tickets, s.next].join(' '); if (new RegExp(`(?:#|PR |pull/)${pr.number}\\b`).test(text) || (key && text.includes(key))) return s.id; }
  return 'other';
}

// -> { items: [{ card, event }], skipped: [..] } without touching any file.
// effortCards: cards the store builds that are not card files (decision cards); links: Map(cardId -> [{ repo, n }]) from `pr` events (lib/prlinks.mjs);
// archived: ids of archived cards. A PR joins the card of its effort first (lib/prmatch.mjs); only without a ticket match does the stream rule below apply.
// keyed: lowercase 'owner/repo#n' of every PR an item already carries (item_keys), so a PR with an item gets no second card whatever that item's id is.
// streamGuess false: a PR no card or ticket matches is not put on a stream by reading stream files; it is Unassigned and the placement planner suggests an effort.
export function planSeed({ prs, boardCards, fileCards, streams, streamCards = true, effortCards = [], links = new Map(), archived = new Set(), mergedCards = true, keyed = new Set(), streamGuess = true }) {
  const cards = [...boardCards, ...fileCards], have = new Set(cards.map(c => c.id));
  const known = [...cards, ...effortCards], knownIds = new Set(known.map(c => c.id));
  const linked = new Set([...links].filter(([id]) => knownIds.has(id)).flatMap(([, l]) => l.map(p => `${p.repo}#${p.n}`)));
  // a hand card's PR often has no repo: then the number alone matches (numbers do not collide across these four repos in practice)
  const covers = pr => linked.has(`${pr.repo}#${pr.number}`) || known.some(c => (c.prs || []).some(p => p.n === pr.number && (!p.repo || p.repo === pr.repo)));
  const items = [], skipped = [], ctx = { cards, streams };
  for (const pr of prs) {
    const id = prCardId(pr.repo, pr.number);
    if (covers(pr) || keyed.has(`${pr.repo}#${pr.number}`.toLowerCase())) { skipped.push([id, 'already on a card']); continue; }
    if (have.has(id) || have.has(legacyPrCardId(pr.repo, pr.number))) { skipped.push([id, 'card exists']); continue; }
    const key = (KEY.exec(pr.title) || KEY.exec(pr.headRefName) || [])[0] || '', stream = streamGuess ? guessPrStream(pr, key, ctx) : 'other';
    const state = pr.state === 'merged' ? 'merged' : 'open';
    const m = matchPr(pr, known, { archived });
    if (m.how === 'key') {
      const to = known.find(c => c.id === m.id), toStream = (to && to.stream) || stream;
      const facts = state === 'merged' ? `PR #${pr.number} "${cut(short(pr.title), 110)}" merged on ${String(pr.mergedAt).slice(0, 10)} in ${pr.repo}.` : `Open PR #${pr.number} "${cut(short(pr.title), 110)}" on branch ${pr.headRefName} in ${pr.repo}, added to this effort's card.`;
      const event = { card: m.id, kind: 'pr', facts: cut(facts, MAX_FACTS), refs: { pr: `${pr.repo}#${pr.number}`, ...(key ? { jira: key } : {}), ...(toStream && toStream !== 'other' ? { stream: toStream } : {}) } };
      const pr1 = { n: pr.number, repo: pr.repo, state };
      // a card file takes the PR on its own chip list; any other card (decision, hand) keeps it as a link event
      items.push(fileCards.some(c => c.id === m.id) ? { attach: { cardId: m.id, pr: pr1 }, event } : { link: { cardId: m.id, pr: pr1 }, event });
      continue;
    }
    // A PR joins its stream's card when the stream has exactly one open card file (never a hand card in board.json); otherwise it gets its own card.
    // Two cards carrying its ticket key is ambiguous: the PR gets its own card and the stream rule is not tried.
    const pool = !streamGuess || stream === 'other' || m.how === 'ambiguous' ? [] : fileCards.filter(c => c.stream === stream && c.col !== 'done' && !c.auto && !String(c.id).startsWith('agent:'));
    if (pool.length === 1 && pool[0].id) {
      const facts = state === 'merged' ? `PR #${pr.number} "${cut(short(pr.title), 110)}" merged on ${String(pr.mergedAt).slice(0, 10)} in ${pr.repo}.` : `Open PR #${pr.number} "${cut(short(pr.title), 110)}" on branch ${pr.headRefName} in ${pr.repo}, added to this stream's card.`;
      items.push({ attach: { cardId: pool[0].id, pr: { n: pr.number, repo: pr.repo, state } }, event: { card: pool[0].id, kind: 'pr', facts: cut(facts, MAX_FACTS), refs: { pr: `${pr.repo}#${pr.number}`, ...(key ? { jira: key } : {}), stream } } });
      continue;
    }
    if (state === 'merged') { // a merged PR with no card: its own card, already in Done, text from the title (no model needed); the live sweep turns this off so merged work never floods the board
      if (!mergedCards) continue;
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
  for (const it of streamGuess ? items : []) {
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
    items.push({ card: { id, col: 'todo', title: cut(s.name, 80), stream: s.id, status: 'Parked', ref: '', branch: '', prs: [], need: '', drawer: { changed: 'No update recorded' }, updatedAt: s.date ? `${s.date}T12:00:00.000Z` : new Date().toISOString() }, event: { card: id, kind: 'note', facts, refs: { stream: s.id } } });
  }
  return { items, skipped };
}
// Writes the starting cards and events. Existing cards are never overwritten (an attach only adds a PR to a card).
// A link (a PR joining a decision or hand card) is only its `pr` event: the event is the link (lib/prlinks.mjs).
// With `db` (store mode) every item goes to the database in one transaction with its event, and the copies are written from it afterwards; without it,
// to cards/ and events.jsonl. Cards that came with their own text (merged PRs) are marked as written, so the model is not spent on them.
// Returns the number of cards created or changed.
export function applySeed(dir, items, now = new Date(), { streamsDir, log = () => {}, db = null } = {}) {
  let n = 0; const adopt = [];
  // A fact the credential guard refuses (a long token-like word in a title) falls back to plain facts: a card is never left without its event.
  const eventFor = ev => {
    const made = facts => makeEvent(ev.card, ev.kind, facts, ev.refs, now);
    let e = made(ev.facts); if (validateEvent(e).length) e = made(`PR ${ev.refs.pr} ${/ merged on /.test(ev.facts) ? 'merged' : 'is open'}.`);
    const errs = validateEvent(e); if (errs.length) throw new Error(errs[0]);
    return e;
  };
  const inTransaction = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch { /* already rolled back */ } throw e; }
  };
  // Store mode: the row and its event commit together or not at all. The reads that decide whether to write sit inside the same transaction,
  // so a scribe write or a second sweep between the read and the write cannot be overwritten or doubled. A card that exists only as a copy in cards/
  // is not read back: the card is made from the live PR list, and the mirror then replaces the copy.
  const applyToStore = it => {
    if (it.link) { const e = eventFor(it.event); inTransaction(() => appendEventToStore(db, e, 'scribe')); return 1; }
    if (it.attach) {
      const e = eventFor(it.event);
      return inTransaction(() => {
        const card = ownCard(db, it.attach.cardId);
        if (!card || (card.prs || []).some(x => x.n === it.attach.pr.n && x.repo === it.attach.pr.repo)) return 0;
        const { pausedAt, pausedReason, laterAt, holdUntil, holdReason, ...plain } = card; // those live in their own columns; the row keeps them
        appendEventToStore(db, e, 'scribe'); writeCardFile(dir, { ...plain, prs: [...(plain.prs || []), it.attach.pr] }, undefined, db);
        return 1;
      });
    }
    const e = eventFor(it.event);
    const made = inTransaction(() => {
      if (db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(it.card.id)) return 0;
      if (existsSync(join(dir, 'cards', fileNameFor(it.card.id)))) log(`sweep: cards/${fileNameFor(it.card.id)} exists only as a file; the stored card is made from GitHub and the copy is replaced, not imported`);
      appendEventToStore(db, e, 'scribe'); writeCardFile(dir, it.card, undefined, db);
      return 1;
    });
    if (made && it.noModel) adopt.push(it.card.id);
    return made;
  };
  for (const it of items) {
    try {
      if (db) { n += applyToStore(it); continue; }
      if (it.link) {
        const e = eventFor(it.event);
        const r = appendEvent(join(dir, 'events.jsonl'), e); if (r.error) throw new Error(r.error);
        n += 1; continue;
      }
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
    } catch (e) { log(`sweep: skipped ${it.attach ? it.attach.cardId : it.link ? it.link.cardId : it.card.id}: ${e.message}`); } // one bad item never stops the rest
  }
  if (adopt.length) { // after the events exist, so the stored hash matches what the scribe will compute
    const ctx = gatherContext({ dir, streamsDir, db }), st = loadState(dir), at = now.toISOString();
    for (const id of adopt) { const inp = cardInputs(ctx, id); st.hashes[id] = { hash: inp.hash, at, prs: inp.prStates }; }
    saveState(dir, st, now.getTime());
  }
  return n;
}
