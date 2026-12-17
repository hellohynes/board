// Columns from live evidence, and small cards for agent terminals. Pure functions: the server calls them on every payload.
import { openQuestions } from './questions.mjs';
import { isLinearTicket, linearFinished } from './linear.mjs';
export const AGENT_NAME = /^(lead|worker|builder|prep|review|researcher|pr|loop|board)-/;
const SIX_HOURS = 6 * 3600e3;
const STALE_DAYS = 14;
// You have answered and the chief now holds the next move ("With chief"): its own column, right after Blocked. One name, so moving it is a one-word change.
// Both ids exist only on the payload the server derives; the stored card's col stays one of the schema's values.
export const WITH_CHIEF_COL = 'chief';
export const BLOCKED_COL = 'blocked';
export const WITH_CHIEF_STATUS = 'With chief';
// Local review: built and checked on the agent's side, not pushed, waiting for you to look. It is a stored column with no PR to speak for it,
// so only PR evidence moves a card out (a terminal going quiet or busy does not). One name, so the chip text is a one-word change.
export const LOCAL_REVIEW_COL = 'local-review';
export const LOCAL_REVIEW_STATUS = 'Local, not pushed';
// The lane stored as `idle` is shown as Parked: an effort or hand card with no agent working on it. Only the label changed, so stored sorts, settings and columns keep working.
export const PARKED_STATUS = 'Parked';
// The legacy stored text "Idle" is the same state.
const parked = c => (c.col === 'idle' && c.status === 'Idle' ? { ...c, status: PARKED_STATUS } : c);
// Ready to merge holds approved PRs whose merge state is clean. GitHub's CLEAN only counts required checks, so an optional check can still be running or failing:
// the status says so, and only "Mergeable" means every check passed.
export const READY_STATUS = { pass: 'Mergeable', running: 'Approved, checks running', failing: 'Approved, checks failing' };
const READY_ORDER = [READY_STATUS.failing, READY_STATUS.running, READY_STATUS.pass];
const BY_COL_STATUS = { building: 'Working', review: 'Awaiting review', needs: 'Changes requested', ready: 'Mergeable', done: 'Done' };

// A PR written without a repo cannot be looked up live; its stored merged or closed state still finishes it (an open one proves nothing).
const livePr = (live, p) => (p.repo ? (live.prs ? live.prs[`${p.repo}#${p.n}`] : null) : ['merged', 'closed'].includes(p.state) ? { state: p.state } : null);

// One open PR -> where it belongs. v is the live PR record: state (open|approved|changes), draft, mergeable (true|false|null),
// mergeState (GitHub mergeStateStatus), checks {pass,fail,pending}, changesBy ('automated review'|'human'), updatedAt.
// branchWorked: an agent is working in a worktree checked out on this PR's branch. Any open PR then counts as Working, draft or not.
export function classifyPr(v, now = Date.now(), agentWorking = false, branchWorked = false) {
  const checks = v.checks || {}, approved = v.state === 'approved';
  const clean = v.mergeState ? v.mergeState === 'CLEAN' : v.mergeable === true;
  const conflicts = v.mergeState === 'DIRTY' || v.mergeable === false;
  if (branchWorked) return { col: 'building', status: 'Working', why: 'has an agent working on its branch' };
  // A draft is Working while an agent is on the card; with nobody working it is built and waiting for a look.
  if (v.draft) return agentWorking ? { col: 'building', status: 'Working', why: 'is a draft and an agent is working' } : { col: 'review', status: 'Draft, awaiting review', why: 'is a draft with no agent working' };
  if (approved && clean) {
    if (checks.fail > 0) return { col: 'ready', status: READY_STATUS.failing, why: 'is approved and mergeable, but a check is failing' };
    if (checks.pending > 0) return { col: 'ready', status: READY_STATUS.running, why: 'is approved and mergeable, but checks are still running' };
    return { col: 'ready', status: READY_STATUS.pass, why: 'is approved and mergeable' };
  }
  const needs = (status, why) => {
    const t = Date.parse(v.updatedAt), stale = !Number.isNaN(t) && now - t > STALE_DAYS * 864e5;
    const out = { col: 'needs', status, why: why + (stale ? `; untouched for ${Math.floor((now - t) / 864e5)} days (stale)` : '') };
    if (stale) out.stale = true;
    if (status === 'Changes requested' && v.changesBy) out.blockedBy = v.changesBy;
    return out;
  };
  if (v.state === 'changes') return needs('Changes requested', `has changes requested${v.changesBy ? ' by ' + v.changesBy : ''}`);
  if (conflicts) return needs('Conflicts', 'has merge conflicts');
  if (checks.fail > 0) return needs('Checks failing', 'has failing checks');
  if (approved) return { col: 'review', status: v.mergeState === 'BLOCKED' || v.mergeState === 'UNSTABLE' || checks.pending > 0 ? 'Approved, waiting for checks' : 'Approved, not mergeable yet', why: 'is approved but not mergeable yet' };
  return { col: 'review', status: 'Awaiting review', why: 'is open and awaiting review' };
}
// Branches that a working agent terminal is editing. live.worktrees lists the worktree folders working terminals sit in (derive.mjs);
// a terminal belongs to the one whose path contains its folder, the deepest winning. Folder names are never compared, only paths.
const inside = (dir, root) => dir === root || dir.startsWith(root.endsWith('/') ? root : root + '/');
export function workedBranches(live = {}) {
  const out = new Set(), trees = live.worktrees || [];
  for (const t of live.terminals || []) {
    if (t.status !== 'working' || !t.cwd) continue;
    const hit = trees.filter(w => w.path && w.branch && inside(t.cwd, w.path)).sort((a, b) => b.path.length - a.path.length)[0];
    if (hit) out.add(hit.branch);
  }
  return out;
}
// With several open PRs the card sits where its furthest-behind PR does.
const BEHIND = ['needs', 'building', 'review', 'ready'];

// Returns { col, from, status?, stale?, blockedBy? } when live state says where the card belongs, or null when there is no evidence (the hand col stays).
// PRs first (merged, closed, draft, approved and clean, needs changes, in review), then the terminal (working, idle/blocked/done/gone).
export function deriveColumn(card, live = {}, now = Date.now()) {
  const prs = (card.prs || []).map(p => ({ p, v: livePr(live, p) })).filter(x => x.v);
  const open = prs.filter(x => ['open', 'approved', 'changes'].includes(x.v.state)), merged = prs.filter(x => x.v.state === 'merged'), closed = prs.filter(x => x.v.state === 'closed');
  if (open.length) {
    // Within Ready to merge the PR with failing, then running checks speaks for the card, so "Mergeable" never hides a PR that is not.
    const rank = c => BEHIND.indexOf(c.col) * 10 + (c.col === 'ready' ? READY_ORDER.indexOf(c.status) : 0);
    const agentWorking = !!(card.terminal && live.agents && live.agents[card.terminal] && live.agents[card.terminal].state === 'working');
    const worked = workedBranches(live), branchOf = x => x.v.branch || (open.length === 1 ? card.branch : null);
    const rows = open.map(x => ({ x, c: classifyPr(x.v, now, agentWorking, worked.has(branchOf(x))) })).sort((a, b) => rank(a.c) - rank(b.c));
    const { x, c } = rows[0], { why, ...rest } = c;
    return { ...rest, from: `PR #${x.p.n} ${why}` };
  }
  // a PR with a repo that live has not answered for yet is unknown: do not call the card finished while one may still be open
  const unknown = (card.prs || []).some(p => p.repo && !livePr(live, p));
  const unknownPrs = (card.prs || []).filter(p => p.repo && !livePr(live, p));
  // ... and do not leave it in Building either: a PR last seen open still puts the card in review (never in Done).
  if (!open.length && unknown && unknownPrs.some(p => p.state === 'open')) return { col: 'review', status: 'Awaiting review', prUnknown: true, from: 'a PR is unknown to live and was last seen open' };
  // When live cannot answer but every unknown PR was last seen merged or closed, finish the card and say it is stale.
  if (!open.length && unknownPrs.length && unknownPrs.every(p => ['merged', 'closed'].includes(p.state))) {
    const anyMerged = merged.length > 0 || unknownPrs.some(p => p.state === 'merged');
    return { col: 'done', status: anyMerged ? 'Done' : 'Closed, not merged', stale: true, prUnknown: true, from: 'PR state unknown; last seen merged or closed' };
  }
  if (merged.length && !unknown) return { col: 'done', status: 'Done', from: `PR #${merged[0].p.n} merged` };
  if (closed.length && !unknown && !merged.length) return { col: 'done', status: 'Closed, not merged', from: `PR #${closed[0].p.n} closed` };
  const ag = card.terminal && live.agents ? live.agents[card.terminal] : null;
  if (ag && ag.state === 'working') return { col: 'building', from: `terminal ${card.terminal} working` };
  if (ag && ['idle', 'blocked', 'done'].includes(ag.state) && !(card.prs || []).length) return { col: 'idle', from: `terminal ${card.terminal} ${ag.state}` };
  if (ag && ag.state === 'gone' && card.col === 'building' && !(card.prs || []).length) return { col: 'idle', from: `terminal ${card.terminal} has ended` };
  return null;
}

// Who the user is, for a structured review request. A PR record or a Jira ticket names one of these.
const USER_HANDLES = new Set(['josh', 'josh-hynes', 'hynes', 'hellohynes']);
const handleIsUser = h => USER_HANDLES.has(String(h || '').trim().toLowerCase().replace(/^@/, '').replace(/\s+/g, '-'));
const isDoneStatus = s => /\b(done|closed|resolved|complete[d]?)\b/i.test(String(s || ''));

// A PR or ticket that explicitly asks Josh to look. Only structured state counts: an open PR alone is
// not a request to him (it belongs In review), and today's live PR record carries no reviewer, so this
// is false unless the state says so. Never guessed from the card type or its text.
export function reviewRequested(card, live = {}) {
  if (card.reviewRequested === true) return true;
  for (const p of card.prs || []) {
    const v = livePr(live, p) || p;
    if (v.reviewRequested === true || v.reviewRequestedFromUser === true) return true;
    if (Array.isArray(v.requestedReviewers) && v.requestedReviewers.some(handleIsUser)) return true;
  }
  const j = card.ref && live.jira ? live.jira[card.ref] : null;
  if (j && !j.missing && j.assignee && handleIsUser(j.assignee) && !isDoneStatus(j.status)) return true;
  return false;
}

// Every linked PR is merged/closed and every linked ticket is done. A PR or ticket with no known
// structured state is not "finished": the answer is false rather than a guess. No links -> false.
const TICKET_ID = /[A-Z][A-Z0-9]+-\d+/g;
// Ticket ids named anywhere on a card: its ref, title, drawer text and comments. A card often names
// its ticket in the title without linking it as a ref, so the stale check must read the text too.
export function cardTicketIds(card = {}) {
  const texts = [card.ref, card.title];
  const walk = v => {
    if (typeof v === 'string') texts.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(card.drawer || {});
  for (const c of card.comments || []) texts.push(typeof c === 'string' ? c : c && (c.text || c.body));
  const ids = new Set();
  for (const t of texts) for (const m of String(t || '').match(TICKET_ID) || []) ids.add(m);
  return [...ids];
}
export function allLinkedFinished(card, live = {}) {
  let total = 0, finished = 0;
  for (const p of card.prs || []) {
    total += 1;
    const v = livePr(live, p);
    if (!v) return false;
    if (v.state === 'merged' || v.state === 'closed') finished += 1;
  }
  for (const id of cardTicketIds(card)) {
    total += 1;
    // AGI-/LOOP- ids resolve through the live Linear state; everything else stays a Jira key.
    if (isLinearTicket(id)) {
      const l = live.linear ? live.linear[id] : null;
      if (!l || l.missing) return false; // unknown ticket state is not "done"
      if (linearFinished(l)) finished += 1;
      continue;
    }
    const j = live.jira ? live.jira[id] : null;
    if (!j || j.missing) return false; // unknown ticket state is not "done"
    if (isDoneStatus(j.status)) finished += 1;
  }
  return total > 0 && finished === total;
}

// Cards with evidence take the derived column over their stored col. Pinned cards keep theirs.
// Waiting is only for cards where you have something to do right now: a decision card with a required
// open question, a card with options to pick from, or a PR/ticket that explicitly requests your review.
// A card with only optional questions open, or none, goes where its PR/terminal evidence says, else Parked.
const asksUser = (c, live) => {
  if (c.decision) return openQuestions(c.decision).required.length > 0;
  if (c.drawer && c.drawer.options && c.drawer.options.length) return true;
  return reviewRequested(c, live);
};
// The text of a card, so a blocker written in the drawer or a comment is read the same as the title.
function cardTexts(card = {}) {
  const parts = [card.title, card.status, card.need, card.branch];
  const walk = v => {
    if (typeof v === 'string') parts.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(card.drawer || {});
  for (const c of card.comments || []) parts.push(typeof c === 'string' ? c : c && (c.text || c.body));
  if (card.decision) { parts.push(card.decision.summary); for (const q of card.decision.items || []) { parts.push(q.title, q.question); for (const o of q.options || []) parts.push(o.label, o.detail); } }
  return parts.filter(Boolean).join('\n');
}
const WAITS_ON_USER = new Set(['you', 'me', ...USER_HANDLES]);
const isUserWord = v => WAITS_ON_USER.has(String(v || '').trim().toLowerCase().replace(/^@/, ''));
// A mention is a dependency only when it is said in a waiting context ("waiting on PR #12",
// "blocked by DDT-4"), or when the card's own waitingOn names it. A PR the card asks you to merge
// ("then merge #88156") is work, not a blocker: it must not keep the card in Blocked.
const WAIT_WORDS = /\b(?:wait(?:ing|s)?|block(?:ed|ing)?|held|hold|depends?|dependency|pending|until|after|once|behind|gated)\b/i;
const clausesOf = text => String(text || '').split(/\n+|(?<=[.!?;])\s+/);
const namedWhileWaiting = (text, re) => clausesOf(text).some(s => re.test(s) && WAIT_WORDS.test(s));
// Blocked only when the card names something specific it is waiting on: a deploy or release, another
// PR, a ticket, or a person who is not the user. A bare "Blocked" (or one that only waits on me) does
// not name a blocker: waiting on me is Waiting on you, not Blocked.
export function namedBlocker(card = {}, live = {}) {
  if (card.blockedBy) return true;
  const agent = card.terminal && live.agents ? live.agents[card.terminal] : null;
  const text = [cardTexts(card), agent && [agent.title, agent.status].filter(Boolean).join(' ')].filter(Boolean).join('\n');
  const waitingOn = String((card.drawer && card.drawer.waitingOn) || card.waitingOn || '');
  if (/\b(deploy(?:ment|ing)?|rollout|release|publish(?:ing)?)\b/i.test(text)) return true; // a deploy
  const prMention = /\b(?:PR|pull request)\s*#?\d+\b|#\d{2,}\b/i;
  if (namedWhileWaiting(text, prMention) || prMention.test(waitingOn)) return true; // another PR
  const ticketMention = /\b[A-Z][A-Z0-9]{1,}-\d+\b/;
  if (namedWhileWaiting(text, ticketMention) || ticketMention.test(waitingOn)) return true; // a ticket
  if (/@[A-Za-z][\w-]+/.test(text)) return true; // a handle
  const m = text.match(/\b(?:waiting|blocked|held|depends?)\s+(?:on|by|for)\s+(@?[A-Za-z][\w-]*)/i);
  if (m && !isUserWord(m[1])) return true; // a person other than me
  // waitingOn: a bare person's name ("Francis", "Francis Liu"), not a sentence and not me.
  const w = waitingOn.split(/[.,;:]/)[0].trim();
  if (/^@?[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?$/.test(w) && !isUserWord(w)) return true;
  return false;
}
// Blocked is a status inside the stored idle column (shown as Parked) (the card writer and terminals say "Blocked"); the board shows those cards in their own column.
// It is drawn only when a blocker is named, and never on a paused effort: those go to Parked.
export const splitBlocked = (c, live = {}, { pausedStreams = null } = {}) => {
  if (c.col !== 'idle' || c.status !== 'Blocked') return c;
  if (pausedStreams && pausedStreams.has(c.stream)) return { ...c, status: PARKED_STATUS, colFrom: 'paused effort: not blocked', colHand: c.colHand || c.col };
  if (!namedBlocker(c, live)) return { ...c, status: PARKED_STATUS, colFrom: 'blocked with nothing specific named', colHand: c.colHand || c.col };
  return { ...c, col: BLOCKED_COL };
};
export const applyColumns = (cards, live, now = Date.now(), opts = {}) => placeColumns(cards, live, now, opts).map(c => parked(splitBlocked(c, live, opts)));
function placeColumns(cards, live, now, opts = {}) {
  return cards.map(c => {
    if (c.pin || (c.auto && c.auto !== 'decision')) return c;
    const waiting = c.col === 'waiting';
    const finished = allLinkedFinished(c, live);
    // An agent actively working on it means it is not waiting on you: the terminal evidence below moves it.
    const agentWorking = !!(c.terminal && live.agents && live.agents[c.terminal] && live.agents[c.terminal].state === 'working');
    if (waiting && asksUser(c, live) && !finished && !agentWorking) return c;
    let d = deriveColumn(c, live, now);
    // A hand card in Waiting stays there when it asks no question: it is yours to do ("Do" on the page). Only PR evidence moves it (review, needs changes,
    // ready, done); a terminal that went quiet is the normal state of a card handed to you, not a reason to park it. Finished links close it to Done.
    if (waiting && !finished && (!d || d.col === 'idle')) return c;
    if (!d && waiting) d = { col: 'done', status: 'Done', from: 'every linked PR and ticket is finished' };
    // A card in Local review stays while nothing PR-shaped says it was pushed; the terminal evidence (working, idle) never moves it.
    if (c.col === LOCAL_REVIEW_COL && (!d || /^terminal /.test(d.from))) return c.status === LOCAL_REVIEW_STATUS ? c : { ...c, status: LOCAL_REVIEW_STATUS };
    // Building means an agent is working on it. A card left in Building with no working terminal and no
    // PR to speak for it is Parked: the stored column alone is not evidence.
    if (!d && c.col === 'building' && !agentWorking && !(c.prs || []).length) return { ...c, col: 'idle', status: PARKED_STATUS, colFrom: 'no agent is working on it', colHand: c.col };
    if (!d || (c.col === 'done' && !/^PR /.test(d.from))) return c; // a done card is only moved by PR evidence: a lead's terminal is shared by many cards
    const termBlocked = d.col === 'idle' && !!c.terminal && !!live.agents && !!live.agents[c.terminal] && live.agents[c.terminal].state === 'blocked';
    const status = d.status || (termBlocked ? 'Blocked' : d.col === c.col ? c.status : d.col === 'idle' ? PARKED_STATUS : BY_COL_STATUS[d.col]);
    const out = { ...c, col: d.col, status, colFrom: d.from, colHand: c.col };
    delete out.stale; delete out.blockedBy;
    if (d.stale || finished) out.stale = true;
    if (d.blockedBy) out.blockedBy = d.blockedBy;
    return out;
  });
}

// Terminals that get their own small card: named like an agent, live, and not done for more than six hours.
// terminals: [{ address, name, state, status, title, since (ms), cwd }]
export function selectAgents(terminals, now = Date.now()) {
  return terminals.filter(t => (AGENT_NAME.test(t.name || '') || t.registered) && t.state === 'live' && !(t.status === 'done' && t.since && now - t.since > SIX_HOURS));
}

function streamFor(t, streams) {
  if (t.registered && t.effort && streams.some(s => s.id === t.effort)) return t.effort; // registered with start_effort: the effort it named
  const lead = streams.find(s => s.lead && s.lead.terminal === t.address); if (lead) return lead.id;
  const rest = (t.name || '').replace(AGENT_NAME, '');
  for (const s of [...streams].sort((a, b) => b.id.length - a.id.length)) for (const key of [s.id, s.slug]) if (key && (rest === key || rest.startsWith(key + '-'))) return s.id;
  return 'other';
}

export function agentCards(terminals, handCards, streams, now = Date.now()) {
  const taken = new Set(handCards.map(c => c.terminal).filter(Boolean));
  return selectAgents(terminals, now).filter(t => !taken.has(t.address)).map(t => {
    const stream = streamFor(t, streams);
    // A paused effort is never Blocked: its terminal card is Parked.
    const paused = ((streams || []).find(s => s.id === stream) || {}).window === 'paused';
    const working = t.status === 'working', blocked = t.status === 'blocked' && !paused;
    return { id: `agent:${t.address}`, auto: 'agent', col: working ? 'building' : blocked ? BLOCKED_COL : 'idle', status: working ? 'Working' : blocked ? 'Blocked' : PARKED_STATUS, title: t.name || t.address, stream, ref: '', branch: '', prs: [],
      need: '', line: t.title || '', updatedAt: t.since ? new Date(t.since).toISOString() : null, terminal: t.address, comments: [], drawer: { summary: '', changed: t.title || '', cwd: t.cwd || '' } };
  });
}
