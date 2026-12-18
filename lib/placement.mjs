// The one place that decides which column a card, and an effort's roll-up card, lands in. Pure functions: the server and the migration call them.
// Stages of the decision, in the order the server runs them (server.mjs): the card's own column from live evidence (applyColumns), the terminal cards
// (placeAgentTerminal), the pause and hold overrides (pauseCard, applyHold), the refused-cleanup override (refusedCleanupFields) and the effort roll-up (rollupEffort).
// Responding and With chief (lib/responding.mjs, lib/answered.mjs) read the inbox records, so they stay where the records are and import their column ids from here.
import { openQuestions } from './questions.mjs';
import { isLinearTicket, linearFinished } from './linear.mjs';
const STALE_DAYS = 14;
// The five stages a card can sit in. The server sends them (the `stages` table), the page keeps no list of its own.
// Inside a stage the card's Status text is its label: it says what is going on (Working, Chief replying, Needs decision, Checks failing, ...).
export const STAGE = { TODO: 'todo', PROGRESS: 'progress', BLOCKED: 'blocked', REVIEW: 'review', DONE: 'done' };
export const STAGE_IDS = Object.values(STAGE);
// The eleven stage ids the board used before the five stages. A stored card file, a saved layout or an old caller may still say one of these, so every
// reader goes through normalizeCol. `idle` is To Do, `building`, `responding`, `chief`, `local-review` and `needs` are In Progress, `waiting` is Blocked
// (label Needs decision), `ready` is Review (label Ready to merge).
export const LEGACY_COL = { idle: 'todo', building: 'progress', responding: 'progress', chief: 'progress', 'local-review': 'progress', needs: 'progress', waiting: 'blocked', ready: 'review' };
export const normalizeCol = col => LEGACY_COL[col] || col;
// The labels (a card's Status text). A status that only repeats the stage name is still a label: the page decides what to draw.
export const LABEL = { working: 'Working', chief: 'Chief replying', decision: 'Needs decision', nextStep: 'Needs a next step', checks: 'Checks failing', changes: 'Changes requested', ready: 'Ready to merge', blocked: 'Blocked' };
// Activity is what an agent or the chief is doing right now, whatever the stage says: a card in Review can have an agent working on its branch.
export const ACTIVITY = { working: 'working', chief: 'chief-replying' };
export const CHIEF_STATUS = LABEL.chief;
// A card in Blocked that is yours to decide or do (its label is Needs decision, or the reason a cleanup was refused), as opposed to work that is blocked on something else.
export const isWaitingOnYou = c => normalizeCol(c.col) === STAGE.BLOCKED && c.status !== LABEL.blocked;
// Local review: built and checked on the agent's side, not pushed, waiting for you to look. It is a stored (hand) column with no PR to speak for it,
// so only PR evidence moves a card out (a terminal going quiet or busy does not). One name, so the chip text is a one-word change.
export const LOCAL_REVIEW_STATUS = 'Local, not pushed';
// Parked: an effort or hand card with no agent working on it. The label of a To Do card.
export const PARKED_STATUS = 'Parked';
// The legacy stored text "Idle" is the same state.
const parked = c => (normalizeCol(c.col) === 'todo' && c.status === 'Idle' ? { ...c, status: PARKED_STATUS } : c);
// Ready to merge holds approved PRs whose merge state is clean. GitHub's CLEAN only counts required checks, so an optional check can still be running or failing:
// the status says so, and only "Ready to merge" means every check passed.
export const READY_STATUS = { pass: LABEL.ready, running: 'Approved, checks running', failing: 'Approved, checks failing' };
const READY_ORDER = [READY_STATUS.failing, READY_STATUS.running, READY_STATUS.pass];
const READY_SET = new Set([...Object.values(READY_STATUS), 'Mergeable']);
// Statuses that mean the work is on the author again (a PR with changes requested, conflicts or failing checks).
const NEEDS_SET = new Set([LABEL.changes, 'Conflicts', LABEL.checks]);
const BY_COL_STATUS = { progress: LABEL.working, review: 'Awaiting review', done: 'Done' };
// Texts older cards may still carry in their stored status, said the way the labels say them now.
const LEGACY_STATUS = { 'Awaiting you': LABEL.decision, Mergeable: LABEL.ready, Responding: LABEL.chief, 'With chief': LABEL.chief, Idle: PARKED_STATUS, Building: LABEL.working };

// A PR written without a repo cannot be looked up live; its stored merged or closed state still finishes it (an open one proves nothing).
const livePr = (live, p) => (p.repo ? (live.prs ? live.prs[`${p.repo}#${p.n}`] : null) : ['merged', 'closed'].includes(p.state) ? { state: p.state } : null);

// One open PR -> where it belongs. v is the live PR record: state (open|approved|changes), draft, mergeable (true|false|null),
// mergeState (GitHub mergeStateStatus), checks {pass,fail,pending}, changesBy ('automated review'|'human'), updatedAt.
// branchWorked: an agent is working in a worktree checked out on this PR's branch. That is activity, not a stage: a PR the reviewers hold stays in Review
// (or In Progress when the work is on the author) and carries activity 'working'. Only a draft with an agent on it is itself In Progress, Working.
// `sub` is the rank inside deriveColumn (needs < working < review < ready); it never leaves this file.
export function classifyPr(v, now = Date.now(), agentWorking = false, branchWorked = false) {
  const checks = v.checks || {}, approved = v.state === 'approved';
  const clean = v.mergeState ? v.mergeState === 'CLEAN' : v.mergeable === true;
  const conflicts = v.mergeState === 'DIRTY' || v.mergeable === false;
  const act = branchWorked || (v.draft && agentWorking) ? { activity: ACTIVITY.working } : {};
  // A draft is Working while an agent is on it; with nobody working it is built and waiting for a look.
  if (v.draft) return agentWorking || branchWorked ? { col: STAGE.PROGRESS, status: LABEL.working, ...act, sub: 'working', why: 'is a draft and an agent is working' } : { col: STAGE.REVIEW, status: 'Draft, awaiting review', sub: 'review', why: 'is a draft with no agent working' };
  if (approved && clean) {
    if (checks.fail > 0) return { col: STAGE.REVIEW, status: READY_STATUS.failing, ...act, sub: 'ready', why: 'is approved and mergeable, but a check is failing' };
    if (checks.pending > 0) return { col: STAGE.REVIEW, status: READY_STATUS.running, ...act, sub: 'ready', why: 'is approved and mergeable, but checks are still running' };
    return { col: STAGE.REVIEW, status: READY_STATUS.pass, ...act, sub: 'ready', why: 'is approved and mergeable' };
  }
  const needs = (status, why) => {
    const t = Date.parse(v.updatedAt), stale = !Number.isNaN(t) && now - t > STALE_DAYS * 864e5;
    const out = { col: STAGE.PROGRESS, status, ...act, sub: 'needs', why: why + (stale ? `; untouched for ${Math.floor((now - t) / 864e5)} days (stale)` : '') };
    if (stale) out.stale = true;
    if (status === LABEL.changes && v.changesBy) out.blockedBy = v.changesBy;
    return out;
  };
  if (v.state === 'changes') return needs(LABEL.changes, `has changes requested${v.changesBy ? ' by ' + v.changesBy : ''}`);
  if (conflicts) return needs('Conflicts', 'has merge conflicts');
  if (checks.fail > 0) return needs(LABEL.checks, 'has failing checks');
  if (approved) return { col: STAGE.REVIEW, status: v.mergeState === 'BLOCKED' || v.mergeState === 'UNSTABLE' || checks.pending > 0 ? 'Approved, waiting for checks' : 'Approved, not mergeable yet', ...act, sub: 'review', why: 'is approved but not mergeable yet' };
  return { col: STAGE.REVIEW, status: 'Awaiting review', ...act, sub: 'review', why: 'is open and awaiting review' };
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
const BEHIND = ['needs', 'working', 'review', 'ready'];

// Returns { col, from, status?, activity?, stale?, blockedBy? } when live state says where the card belongs, or null when there is no evidence (the hand col stays).
// PRs first (merged, closed, draft, approved and clean, needs changes, in review), then the terminal (working, idle/blocked/done/gone).
export function deriveColumn(card, live = {}, now = Date.now()) {
  const prs = (card.prs || []).map(p => ({ p, v: livePr(live, p) })).filter(x => x.v);
  const open = prs.filter(x => ['open', 'approved', 'changes'].includes(x.v.state)), merged = prs.filter(x => x.v.state === 'merged'), closed = prs.filter(x => x.v.state === 'closed');
  if (open.length) {
    // Within Ready to merge the PR with failing, then running checks speaks for the card, so "Ready to merge" never hides a PR that is not.
    const rank = c => BEHIND.indexOf(c.sub) * 10 + (c.sub === 'ready' ? READY_ORDER.indexOf(c.status) : 0);
    const agentWorking = !!(card.terminal && live.agents && live.agents[card.terminal] && live.agents[card.terminal].state === 'working');
    const worked = workedBranches(live), branchOf = x => x.v.branch || (open.length === 1 ? card.branch : null);
    const rows = open.map(x => ({ x, c: classifyPr(x.v, now, agentWorking, worked.has(branchOf(x))) })).sort((a, b) => rank(a.c) - rank(b.c));
    const { x, c } = rows[0], { why, sub, ...rest } = c;
    // An agent on any of the card's PR branches is activity on the card, whichever PR speaks for its stage.
    if (!rest.activity && rows.some(r => r.c.activity)) rest.activity = ACTIVITY.working;
    return { ...rest, from: `PR #${x.p.n} ${why}` };
  }
  // a PR with a repo that live has not answered for yet is unknown: do not call the card finished while one may still be open
  const unknown = (card.prs || []).some(p => p.repo && !livePr(live, p));
  const unknownPrs = (card.prs || []).filter(p => p.repo && !livePr(live, p));
  // ... and do not leave it In Progress either: a PR last seen open still puts the card in review (never in Done).
  if (!open.length && unknown && unknownPrs.some(p => p.state === 'open')) return { col: STAGE.REVIEW, status: 'Awaiting review', prUnknown: true, from: 'a PR is unknown to live and was last seen open' };
  // When live cannot answer but every unknown PR was last seen merged or closed, finish the card and say it is stale.
  if (!open.length && unknownPrs.length && unknownPrs.every(p => ['merged', 'closed'].includes(p.state))) {
    const anyMerged = merged.length > 0 || unknownPrs.some(p => p.state === 'merged');
    return { col: STAGE.DONE, status: anyMerged ? 'Done' : 'Closed, not merged', stale: true, prUnknown: true, from: 'PR state unknown; last seen merged or closed' };
  }
  if (merged.length && !unknown) return { col: STAGE.DONE, status: 'Done', from: `PR #${merged[0].p.n} merged` };
  if (closed.length && !unknown && !merged.length) return { col: STAGE.DONE, status: 'Closed, not merged', from: `PR #${closed[0].p.n} closed` };
  const ag = card.terminal && live.agents ? live.agents[card.terminal] : null;
  if (ag && ag.state === 'working') return { col: STAGE.PROGRESS, status: LABEL.working, activity: ACTIVITY.working, from: `terminal ${card.terminal} working` };
  if (ag && ['idle', 'blocked', 'done'].includes(ag.state) && !(card.prs || []).length) return { col: STAGE.TODO, from: `terminal ${card.terminal} ${ag.state}` };
  if (ag && ag.state === 'gone' && handKind(card) === 'building' && !(card.prs || []).length) return { col: STAGE.TODO, from: `terminal ${card.terminal} has ended` };
  return null;
}

// What the card's hand column (what a writer stored) means, in the old words the rules below were written in: waiting, local-review, building, idle, done, or the stage id.
// Both vocabularies are read: a card file may still say `waiting`, or `blocked` with a status that is not "Blocked" (that is a card waiting on you).
export function handKind(c) {
  const col = c.col, st = c.status || '';
  if (col === 'waiting' || (col === 'blocked' && st !== LABEL.blocked)) return 'waiting';
  if (col === 'local-review' || (col === 'progress' && st === LOCAL_REVIEW_STATUS)) return 'local-review';
  if (col === 'building' || col === 'progress') return 'building';
  if (col === 'idle' || col === 'todo') return 'idle';
  return col;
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
// Blocked is a status inside the To Do column (the card writer and terminals say "Blocked"); the board shows those cards in the Blocked stage with the label Blocked.
// It is drawn only when a blocker is named, and never on a paused effort: those go to To Do, Parked.
export const splitBlocked = (c, live = {}, { pausedStreams = null } = {}) => {
  if (normalizeCol(c.col) !== STAGE.TODO || c.status !== LABEL.blocked) return c;
  if (pausedStreams && pausedStreams.has(c.stream)) return { ...c, col: STAGE.TODO, status: PARKED_STATUS, colFrom: 'paused effort: not blocked', colHand: c.colHand || c.col };
  if (!namedBlocker(c, live)) return { ...c, col: STAGE.TODO, status: PARKED_STATUS, colFrom: 'blocked with nothing specific named', colHand: c.colHand || c.col };
  return { ...c, col: STAGE.BLOCKED };
};
// The card in the five-stage vocabulary: its stage id (an old one is mapped), its label (an old status text is said the new way) and its activity.
// Idempotent. The one place a hand column becomes a stage; the server runs it once more at the end of the chain as a net for cards no rule touched.
export function finalizeColumn(c) {
  const hand = handKind(c), col = normalizeCol(c.col);
  let status = LEGACY_STATUS[c.status] || c.status;
  if (hand === 'local-review') status = LOCAL_REVIEW_STATUS;
  else if (c.col === 'ready' && !status) status = LABEL.ready;
  else if (c.col === 'waiting' && !status) status = LABEL.decision;
  else if (col === STAGE.TODO && !status) status = PARKED_STATUS;
  return col === c.col && status === c.status ? c : { ...c, col, status };
}
export const applyColumns = (cards, live, now = Date.now(), opts = {}) => placeColumns(cards, live, now, opts).map(c => finalizeColumn(parked(splitBlocked(c, live, opts))));
function placeColumns(cards, live, now, opts = {}) {
  return cards.map(c => {
    if (c.pin || (c.auto && c.auto !== 'decision')) return c;
    const kind = handKind(c), waiting = kind === 'waiting';
    const finished = allLinkedFinished(c, live);
    // An agent actively working on it means it is not waiting on you: the terminal evidence below moves it.
    const agentWorking = !!(c.terminal && live.agents && live.agents[c.terminal] && live.agents[c.terminal].state === 'working');
    if (waiting && asksUser(c, live) && !finished && !agentWorking) return c;
    let d = deriveColumn(c, live, now);
    // A hand card in Waiting stays there when it asks no question: it is yours to do ("Do" on the page). Only PR evidence moves it (review, needs changes,
    // ready, done); a terminal that went quiet is the normal state of a card handed to you, not a reason to park it. Finished links close it to Done.
    if (waiting && !finished && (!d || d.col === STAGE.TODO)) return c;
    if (!d && waiting) d = { col: STAGE.DONE, status: 'Done', from: 'every linked PR and ticket is finished' };
    // A card in Local review stays while nothing PR-shaped says it was pushed; the terminal evidence (working, idle) never moves it.
    if (kind === 'local-review' && (!d || /^terminal /.test(d.from))) return c.status === LOCAL_REVIEW_STATUS ? c : { ...c, status: LOCAL_REVIEW_STATUS };
    // In Progress means an agent is working on it. A card left there with no working terminal and no
    // PR to speak for it is Parked: the stored column alone is not evidence.
    if (!d && kind === 'building' && !agentWorking && !(c.prs || []).length) return { ...c, col: STAGE.TODO, status: PARKED_STATUS, colFrom: 'no agent is working on it', colHand: c.col };
    if (!d || (kind === 'done' && !/^PR /.test(d.from))) return c; // a done card is only moved by PR evidence: a lead's terminal is shared by many cards
    const termBlocked = d.col === STAGE.TODO && !!c.terminal && !!live.agents && !!live.agents[c.terminal] && live.agents[c.terminal].state === 'blocked';
    const status = d.status || (termBlocked ? LABEL.blocked : d.col === normalizeCol(c.col) ? c.status : d.col === STAGE.TODO ? PARKED_STATUS : BY_COL_STATUS[d.col]);
    const out = { ...c, col: d.col, status, colFrom: d.from, colHand: c.col };
    delete out.stale; delete out.blockedBy; delete out.activity;
    if (d.stale || finished) out.stale = true;
    if (d.blockedBy) out.blockedBy = d.blockedBy;
    if (d.activity) out.activity = d.activity;
    return out;
  });
}

// The column a terminal's own small card starts in: In Progress, Working while it works, Blocked when it says so (never on a paused effort), else To Do, Parked.
export function placeAgentTerminal(t, paused = false) {
  const working = t.status === 'working', blocked = t.status === 'blocked' && !paused;
  if (working) return { col: STAGE.PROGRESS, status: LABEL.working, activity: ACTIVITY.working };
  return blocked ? { col: STAGE.BLOCKED, status: LABEL.blocked } : { col: STAGE.TODO, status: PARKED_STATUS };
}

// On hold: a card the user or an agent set aside until a time (card.holdUntil). A hold that has run out simply stops matching, so the card is back
// in its derived column (no timer, nothing to clear).
export const HOLD_COL = 'hold';
export const isHeld = (card, now = Date.now()) => {
  const t = Date.parse((card && card.holdUntil) || '');
  return !Number.isNaN(t) && t > now;
};

// A held card keeps its derived column in holdFrom, like pausedFrom. Paused wins: a paused card stays in Paused.
export function applyHold(card, now = Date.now()) {
  if (card.col === 'paused' || !isHeld(card, now)) return card;
  return { ...card, holdFrom: card.col, hold: { until: card.holdUntil, reason: card.holdReason || null }, col: HOLD_COL };
}

// The stage a card is stored in (tasks.stage_id): the one it is drawn in. A paused or held card is stored in the stage it would be in without that;
// anything that is not one of the five stages is not stored. The only writer is trackColSince (lib/colsince.mjs), in the same transaction as card_cols.
export const storedStageOf = c => {
  const col = normalizeCol(c.col === PAUSED_COL ? c.pausedFrom : c.col === HOLD_COL ? c.holdFrom : c.col);
  return STAGE_IDS.includes(col) ? col : null;
};

// A paused card is held out of its column without losing its stage: resuming only clears the pause. Pause wins over hold.
export const PAUSED_COL = 'paused';
export const pauseCard = c => ({ ...c, pausedFrom: c.col, paused: { at: c.pausedAt, reason: c.pausedReason || null }, col: PAUSED_COL });
export const applyPauseOrHold = (c, now = Date.now()) => (c.pausedAt ? pauseCard(c) : applyHold(c, now));

// A refused worktree cleanup keeps the card in Blocked (it needs you) with the reason, whatever its PRs say.
export const refusedCleanupFields = detail => ({ cleanupBlocked: detail, col: STAGE.BLOCKED, status: 'Cleanup blocked', need: `Cleanup blocked: ${detail}` });

// The buckets an effort's items fall in, most attention first. A bucket is finer than a stage: it is the stage plus the label, so the effort's badge can say
// "1 waiting on you · 2 ready to merge". `col` is the stage the bucket belongs to, `label` the badge word, `status` the card's own text when that bucket drives it.
export const ROLLUP = [
  { key: 'waiting', col: STAGE.BLOCKED, label: 'waiting on you', status: LABEL.decision },
  { key: 'local-review', col: STAGE.PROGRESS, label: 'in local review', status: LOCAL_REVIEW_STATUS },
  { key: 'ready', col: STAGE.REVIEW, label: 'ready to merge', status: LABEL.ready },
  { key: 'blocked', col: STAGE.BLOCKED, label: 'blocked', status: LABEL.blocked },
  { key: 'needs', col: STAGE.PROGRESS, label: 'need changes', status: LABEL.changes },
  { key: 'responding', col: STAGE.PROGRESS, label: 'chief replying', status: CHIEF_STATUS },
  { key: 'nextstep', col: STAGE.TODO, label: 'need a next step', status: LABEL.nextStep },
  { key: 'building', col: STAGE.PROGRESS, label: 'working', status: LABEL.working },
  { key: 'review', col: STAGE.REVIEW, label: 'in review', status: 'Awaiting review' },
];
const RANK = new Map(ROLLUP.map((r, i) => [r.key, i]));
const BUCKET_COL = new Map(ROLLUP.map(r => [r.key, r.col]));
export const NEXT_STEP = LABEL.nextStep;
export const EMPTY_COL = 'empty', EMPTY_STATUS = 'Nothing in this effort yet';
const BADGE = [...ROLLUP.map(r => [r.key, r.label]), ['parked', 'parked']];
const BADGE_ORDER = [...ROLLUP.map(r => r.key), 'parked'];
// A stored stage from before the five stages falls in the bucket its old name meant.
const LEGACY_BUCKET = { waiting: 'waiting', ready: 'ready', needs: 'needs', responding: 'responding', chief: 'responding', 'local-review': 'local-review', building: 'building', idle: 'nextstep' };

// Which bucket one item falls in: a bucket key, 'parked' (a person paused it), 'done', or null (not counted).
export function bucketOf(item) {
  if (item.mergedInto || item.archived) return null;
  if (item.done || item.col === STAGE.DONE) return 'done';
  if (item.col === PAUSED_COL || item.col === HOLD_COL || item.pausedAt) return 'parked';
  if (LEGACY_BUCKET[item.col]) return LEGACY_BUCKET[item.col];
  const st = item.status || '';
  switch (item.col) {
    case STAGE.TODO: return 'nextstep';
    case STAGE.BLOCKED: return st === LABEL.blocked ? 'blocked' : 'waiting'; // anything else Blocked is yours to decide or do
    case STAGE.REVIEW: return READY_SET.has(st) ? 'ready' : 'review';
    case STAGE.PROGRESS:
      if (st === LOCAL_REVIEW_STATUS) return 'local-review';
      if (NEEDS_SET.has(st)) return 'needs';
      if (st === CHIEF_STATUS || item.activity === ACTIVITY.chief) return 'responding';
      return 'building';
    default: return RANK.has(item.col) ? item.col : 'building';
  }
}

// The badge as data for the page: [{ key, n, label }] in attention order, parked last.
export function badgeList(counts) {
  const labels = new Map(BADGE);
  return BADGE_ORDER.filter(k => counts[k] > 0).map(k => ({ key: k, n: counts[k], label: labels.get(k) }));
}
export function badgeText(counts) {
  const labels = new Map(BADGE);
  return BADGE_ORDER.filter(k => counts[k] > 0).map(k => `${counts[k]} ${labels.get(k)}`).join(' · ');
}

// One effort, from its items. items: [{ id, col, status?, pausedAt?, done?, archived?, mergedInto?, updatedAt? }] (the item's own column, not the effort's).
// -> { col, status, counts, badge, driverItemId, nextStep, nowItems } or null when the effort has no card in the columns.
// A placeholder: an item that only repeats its effort (same id, or the same name) and is Done. It tells the person nothing, so the effort leaves it out.
const nameKey = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
export const isPlaceholder = (effort, item) => bucketOf(item) === 'done' && (item.id === effort.id || (!!item.title && nameKey(item.title) === nameKey(effort.title)));

export function rollupEffort(effort, items) {
  if (['archived', 'merged', 'done'].includes(effort.state)) return null;
  const counts = {}, byBucket = new Map();
  for (const it of items) {
    const b = isPlaceholder(effort, it) ? null : bucketOf(it);
    if (!b) continue;
    counts[b] = (counts[b] || 0) + 1;
    if (!byBucket.has(b)) byBucket.set(b, []);
    byBucket.get(b).push(it);
  }
  const newest = list => [...list].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) || String(a.id).localeCompare(String(b.id)))[0];
  const nowItems = (byBucket.get('waiting') || []).map(i => i.id);
  const base = { counts, badge: badgeText(counts), badges: badgeList(counts), nowItems, empty: false };
  // Nothing live inside (done items are finished business): no card in the columns, and the text says so instead of asking for a next step.
  if (![...byBucket.keys()].some(k => k !== 'done')) return { ...base, empty: true, col: EMPTY_COL, status: byBucket.has('done') ? 'Nothing open' : EMPTY_STATUS, driverItemId: null, nextStep: false };
  if (effort.state === 'parked') {
    // Parked is one state: everything still open in it counts as parked; only what waits on you keeps its own count.
    const parkedCounts = { ...(counts.waiting ? { waiting: counts.waiting } : {}), ...(counts.done ? { done: counts.done } : {}) };
    const n = Object.entries(counts).reduce((t, [k, v]) => t + (k === 'waiting' || k === 'done' ? 0 : v), 0);
    if (n) parkedCounts.parked = n;
    return { ...base, counts: parkedCounts, badge: badgeText(parkedCounts), badges: badgeList(parkedCounts), col: STAGE.TODO, status: PARKED_STATUS, driverItemId: null, nextStep: false };
  }
  // Open: the open bucket with the most attention. A To Do item that nobody paused is an effort that needs a next step.
  const open = [...byBucket.keys()].filter(k => k !== 'done' && k !== 'parked');
  if (open.length) {
    const top = open.sort((a, b) => RANK.get(a) - RANK.get(b))[0];
    const driver = newest(byBucket.get(top));
    if (top === 'nextstep') return { ...base, col: STAGE.TODO, status: NEXT_STEP, driverItemId: driver.id, nextStep: true };
    // An item that carries its own status: that text names the reason.
    return { ...base, col: BUCKET_COL.get(top), status: driver.status || ROLLUP[RANK.get(top)].status, driverItemId: driver.id, nextStep: false };
  }
  return { ...base, col: STAGE.TODO, status: PARKED_STATUS, driverItemId: newest(byBucket.get('parked')).id, nextStep: false }; // only parked items are left
}
