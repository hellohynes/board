// Efforts: the high-level list behind the Efforts view.
//
// Once the efforts table has rows (bin/efforts-backfill.mjs), an effort is a row there: its id is its stream's id, a card joins it
// through tasks.effort_id, and a sub-effort nests one level under its parent. Before that, each stream is listed as an effort and a
// card joins the stream it names, so the page works either way. Name, area, window and the rest are read through the stream join.
// Everything here is read from the store: no gh, jira or hc calls, so the same store always gives the same list.
import { openQuestions } from './questions.mjs';
import { isReviewCard } from './review.mjs';
import { supersededMap } from './supersede.mjs';
import { collapsedTaskIds } from './collapse.mjs';
import { isUmbrellaCard } from './umbrella.mjs';
import { isHeld } from './hold.mjs';
import { effortRows, foldedTaskIds, readPlacement, roundStream } from './effortlink.mjs';

const DAY = 864e5;

// How far back an event still counts as activity on an effort.
export const EFFORT_WINDOW_DAYS = 14;
// A card's stored stage is where it was filed; the column it is in now comes from live evidence (a merged PR is Done whatever was stored). The board keeps the
// column it last drew for each card in card_cols, so the Efforts tab reads that one when it is a stage, and the stored stage otherwise (paused and held are not stages).
const derivedStages = db => { try { return new Map(db.prepare('SELECT c.task_id, c.col FROM card_cols c JOIN stages s ON s.id = c.col').all().map(r => [r.task_id, r.col])); } catch { return new Map(); } };
export const withDerivedStage = (db, rows) => { const d = derivedStages(db); return rows.map(r => (d.has(r.id) ? { ...r, stage_id: d.get(r.id) } : r)); };

// A PR is open work while GitHub says it is open, approved or has changes requested.
// ('draft' is still open work at GitHub but the store only records these three plus merged/closed.)
export const OPEN_PR_STATES = ['open', 'approved', 'changes'];
// The tiers an effort may carry. Deprecated: kept for older readers and the store column, but the
// rank reads `window` now. `paused` sorts last; an unset tier sits after the named ones.
export const EFFORT_TIERS = ['focus', 'supporting', 'spike', 'side', 'paused'];
// The window an effort is in: live (something is moving now), today (the batch for today), paused.
// Null means not said.
export const EFFORT_WINDOWS = ['live', 'today', 'paused'];
// A card opened this recently means an agent is (or was just) waiting on the user.
export const AGENT_WAIT_HOURS = 12;
// A today card waiting longer than this is carried over and ranks with live.
export const CARRY_OVER_HOURS = 24;

// The first-pass score, NOT final: it ranks what is moving and what is piling up.
//   events   one per event in the window (the stream is being worked)
//   tasks    x2 (open work is worth more than a passing event)
//   PRs      x3 (a PR is a task that is nearly out the door)
//   waiting  x4 (something waits on the user: the heaviest thing there is)
// The weights are a starting point to tune against real use.
export function effortScore({ events = 0, openTasks = 0, openPrs = 0, waiting = 0 } = {}) {
  return events + 2 * openTasks + 3 * openPrs + 4 * waiting;
}

// ---- ranking (input only: the view still draws score order, the rank is data for a later one) ----
// The tier order stays for older readers; the rank below does not use it any more.
const TIER_ORDER = { focus: 0, supporting: 1, spike: 2, side: 3 };
export function tierOrder(effort = {}) {
  const t = effort.tier;
  if (t === 'paused') return 5; // paused is last, whatever else it has
  return TIER_ORDER[t] ?? 4;
}
// A supporting effort that blocks a focus effort is raised to focus. "Blocks" is defined as having
// at least one card with a required open question: that question is what the focus effort waits on.
export function effectiveTierOrder(effort = {}) {
  if (effort.tier === 'supporting' && Number(effort.requiredQuestions) > 0) return 0;
  return tierOrder(effort);
}
const at = v => { const t = typeof v === 'number' ? v : Date.parse(v || ''); return Number.isNaN(t) ? Infinity : t; };
const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const ms = v => { const t = typeof v === 'number' ? v : Date.parse(v || ''); return Number.isNaN(t) ? null : t; };

// When a card began waiting on the user. A timestamp that moves on every edit would reset the wait
// forever, so this never takes a single mutable field: it takes the earliest of the decision page's
// own updatedAt (it only changes when the question changes), the card's updatedAt and the task's
// updated_at. A later edit can therefore never make a card look younger than it is.
export function waitingSince(card = {}, fallback = null) {
  const times = [card.decision && card.decision.updatedAt, card.updatedAt, fallback].map(ms).filter(t => t != null);
  return times.length ? Math.min(...times) : null;
}

// The last time anything happened on a card: the newest of its own edit times, its comments, the decision
// page's update and every answer sent, the task row's update, and any outside touch (event, reply, send).
// Answering a card counts as activity, so this is "was it touched", not "is it waiting".
export function lastActivity(card = {}, taskUpdatedAt = null, outside = []) {
  const d = card.decision || {};
  const times = [card.updatedAt, card.lastReplyAt, d.updatedAt, taskUpdatedAt, ...outside,
    ...(((d.answered && d.answered.sends) || []).map(s => s && s.at)), ...((card.comments || []).map(c => c && c.at))].map(ms).filter(t => t != null);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

// Window order: carried over counts as live, then live, then today, then not said, then paused.
export function windowRank(effort = {}) {
  if (effort.carriedOver) return 0;
  const w = effort.window;
  if (w === 'live') return 0;
  if (w === 'today') return 1;
  if (w === 'paused') return 3;
  return 2;
}

// The effort everything serves: an effort that serves itself, else the one named most often as a
// `serves` target (ties by id). A "config agent" serves itself or that root; anything else that
// serves is supporting.
export function configRoot(efforts = []) {
  const self = efforts.find(e => e.serves && e.serves === e.id);
  if (self) return self.id;
  const n = new Map();
  for (const e of efforts) if (e.serves) n.set(e.serves, (n.get(e.serves) || 0) + 1);
  let root = null, best = 0;
  for (const [id, c] of [...n].sort((a, b) => String(a[0]).localeCompare(String(b[0])))) if (c > best) { root = id; best = c; }
  return root;
}
export function isConfigAgent(effort = {}, rootId = null) {
  return !!effort.serves && (effort.serves === effort.id || effort.serves === rootId);
}
const supportRank = e => (e.configAgent ? 0 : e.serves ? 1 : 0);

// Orders two efforts:
//   1. window: carried over or live, then today, then not said, then paused;
//   2. possibly moot last inside that group (see `moot` in buildEfforts);
//   3. an agent waiting (a card opened in the last AGENT_WAIT_HOURS hours) first;
//   4. a config agent (serves itself or the root) before a supporting one;
//   5. fewest required open questions;
//   6. oldest (since);
//   7. id, so the order is stable.
export function rankOf(a = {}, b = {}) {
  return (windowRank(a) - windowRank(b))
    || ((a.moot ? 1 : 0) - (b.moot ? 1 : 0))
    || ((b.agentWaiting ? 1 : 0) - (a.agentWaiting ? 1 : 0))
    || (supportRank(a) - supportRank(b))
    || (num(a.requiredQuestions) - num(b.requiredQuestions))
    || (at(a.since) - at(b.since))
    || String(a.id || '').localeCompare(String(b.id || ''));
}
// The efforts in rank order, each with its rank as `rank` (0 first). configAgent is filled in here
// when the caller did not say it, from the one root of the whole list.
export function rankEfforts(efforts = []) {
  const root = configRoot(efforts);
  return [...efforts]
    .map(e => (e.configAgent == null ? { ...e, configAgent: isConfigAgent(e, root) } : e))
    .sort(rankOf).map((e, i) => ({ ...e, rank: i }));
}

// ---- the card-level queue and review session ----
// One row per card that is waiting on the user, with the effort it belongs to and its rank data.
// "Waiting on me" is a content rule: a required open question, a card that asks for a review, or (for a
// card with no decision page) a card assigned to me or whose drawer says it waits on me. A decision page
// is the card's own list of asks, so once its required questions are answered it no longer waits on me
// just because I own it: ownership alone put answered cards back in the queue. Archived, stale and
// paused-effort cards are left out. A stream with no window counts as today.
const cardWaits = t => num(t.required) > 0 || !!t.review || (!t.hasDecision && (!!t.mine || !!t.waitsOnUser));
// A card with open questions and no activity for this long is "old": it leaves the ranked queue and
// joins one batch ("N old cards with open questions: answer or close"), so a pile of stale asks does
// not bury the live ones. Activity is any change to the card: an edit, a reply, an answer, an event.
export const OLD_OPEN_DAYS = 7;
export const OLD_BATCH_ID = 'batch:old-open-questions';
const USER_NAMES = new Set(['you', 'me', 'josh', 'josh-hynes', 'hynes', 'hellohynes']);
const isUserWord = v => USER_NAMES.has(String(v || '').trim().toLowerCase().replace(/^@/, ''));
// Every string on a card, so a phrase written in the drawer or a comment is read the same as the title.
function cardText(card = {}) {
  const parts = [card.title, card.need, card.line, card.status];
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
// A card assigned to me: its owner says so, or its text says it is mine to do.
export function assignedToMe(card = {}, owner = null) {
  if (isUserWord(owner) || isUserWord(card.owner)) return true;
  return /\byours to do\b|\bfor you to do\b|\bassigned to you\b|\byou own this\b/i.test(cardText(card));
}
// A card that waits on me to answer: the drawer says waitingOn is me AND the text names a count of
// questions or decisions ("answer the 8 questions", "14 decisions"). A bare waitingOn: you is not
// enough: most cards carry it, and the queue must stay the cards that actually ask something.
export function waitsOnUser(card = {}) {
  const w = (card.drawer && card.drawer.waitingOn) || card.waitingOn;
  if (!isUserWord(typeof w === 'string' ? w.split(/[.,;:]/)[0] : w)) return false;
  return /\b\d+\s+(?:open\s+)?(?:questions?|decisions?)\b/i.test(cardText(card));
}
export function cardRows(efforts = [], { now = new Date() } = {}) {
  const at = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  const out = [];
  // A sub-effort's cards queue under it, with the window and rank of its parent.
  const flat = efforts.flatMap(e => [e, ...(e.subEfforts || []).map(sub => ({ ...sub, window: e.window, rank: e.rank }))]);
  for (const e of flat) {
    if (e.window === 'paused') continue;
    const effectiveWindow = e.window || 'today';
    for (const t of e.tasks || []) {
      if (t.archived || t.stale || t.done) continue;
      if (isHeld(t, at)) continue; // on hold until its time passes: not in the queue or the review session
      if (t.umbrella) continue; // an effort-level umbrella lives on the Efforts tab, never in the queue
      if (!cardWaits(t)) continue;
      const since = ms(t.waitingSince), active = ms(t.activityAt);
      out.push({
        cardId: t.id, title: t.title || t.id,
        effortId: e.id, effort: e.name || e.id,
        window: e.window || null, effectiveWindow,
        carriedOver: !!t.carriedOver, review: !!t.review, requiredQuestions: num(t.required), mine: !!t.mine, waitsOnUser: !!t.waitsOnUser,
        waitingSince: t.waitingSince || null, ageMs: since == null ? null : Math.max(0, at - since),
        activityAt: t.activityAt || null,
        // old: it asks something, and nothing has touched it for OLD_OPEN_DAYS (an unknown time is not old)
        old: num(t.required) > 0 && active != null && at - active > OLD_OPEN_DAYS * DAY,
        later: !!t.laterAt, laterAt: t.laterAt || null,
        effortRank: num(e.rank),
      });
    }
  }
  return out;
}
// The ranked queue: the effort's effective rank, then the card's own carried over (first), then oldest.
const cardRowOrder = (a, b) => (a.effortRank - b.effortRank)
  || ((b.carriedOver ? 1 : 0) - (a.carriedOver ? 1 : 0))
  || (at(a.waitingSince) - at(b.waitingSince))
  || String(a.cardId).localeCompare(String(b.cardId));
export function cardQueue(efforts = [], opts) {
  return cardRows(efforts, opts).sort(cardRowOrder).map((r, i) => ({ ...r, rank: i }));
}
// The one queue the Now panel reads: the card queue plus the branch items, in one rank order.
// Both sides use the same window rule (carried over or live, then today, then not said, then paused),
// then the effort's rank, then carried over, then the oldest wait. Branch items are the ones the
// branch ledger derived (source `branch`); their window and carry-over are in the item payload.
export const queueWindowRank = r => (r.carriedOver ? 0 : r.effectiveWindow === 'live' ? 0 : r.effectiveWindow === 'today' ? 1 : r.effectiveWindow === 'paused' ? 3 : 2);
export function combinedQueue(efforts = [], branchItems = [], { now = new Date() } = {}) {
  const rankById = new Map(efforts.map(e => [e.id, Number(e.rank) || 0]));
  const time = v => { const t = Date.parse(v || ''); return Number.isNaN(t) ? Infinity : t; };
  const rows = cardQueue(efforts, { now });
  const cards = rows.filter(r => !r.old).map(r => ({
    kind: 'card', id: `card:${r.cardId}`, cardId: r.cardId, title: r.title, effortId: r.effortId, effort: r.effort,
    window: r.window, effectiveWindow: r.effectiveWindow, carriedOver: r.carriedOver, waitingSince: r.waitingSince, effortRank: r.effortRank,
    // What the Now panel needs to draw the row and route Later: a review card goes to the review session.
    review: !!r.review, requiredQuestions: r.requiredQuestions, later: !!r.later, laterAt: r.laterAt || null,
  }));
  // The old cards with open questions: one row in today's window, never one row each. Oldest first, so the list reads from the stalest.
  const old = rows.filter(r => r.old).sort((a, b) => (at(a.activityAt) - at(b.activityAt)) || String(a.cardId).localeCompare(String(b.cardId)));
  const batch = old.length ? [{
    kind: 'batch', id: OLD_BATCH_ID, title: `${old.length} old ${old.length === 1 ? 'card with an open question' : 'cards with open questions'}: answer or close`,
    count: old.length, effortId: null, effort: null, window: 'today', effectiveWindow: 'today', carriedOver: false,
    waitingSince: old.map(r => r.waitingSince).filter(Boolean).sort()[0] || null, effortRank: 999,
    cards: old.map(r => ({ cardId: r.cardId, title: r.title, effortId: r.effortId, effort: r.effort, requiredQuestions: r.requiredQuestions, activityAt: r.activityAt, waitingSince: r.waitingSince })),
  }] : [];
  const branches = (branchItems || []).map(it => {
    const p = it.payload || {};
    return {
      kind: 'branch', id: `branch:${it.sourceId}`, itemId: it.id, sourceId: it.sourceId, title: it.title,
      effortId: it.streamId || null, effort: it.streamId || null, window: p.window || null,
      effectiveWindow: p.effectiveWindow || 'today', carriedOver: !!p.carriedOver, waitingSince: it.at || null,
      effortRank: it.streamId != null && rankById.has(it.streamId) ? rankById.get(it.streamId) : 999,
      asOf: p.asOf || null,
    };
  });
  return [...cards, ...branches, ...batch]
    .sort((a, b) => (queueWindowRank(a) - queueWindowRank(b)) || ((a.effortRank ?? 999) - (b.effortRank ?? 999))
      || ((b.carriedOver ? 1 : 0) - (a.carriedOver ? 1 : 0)) || (time(a.waitingSince) - time(b.waitingSince)) || String(a.id).localeCompare(String(b.id)))
    .map((r, i) => ({ ...r, rank: i }));
}
// The review session: today's review cards that are not carried over (a carried-over card ranks with live
// work, not today's batch), plus any review card the user pressed Later on. Live review cards stay in the
// ranked queue. Paused efforts are left out; a stream with no window counts as today.
export function reviewSession(efforts = [], opts) {
  return cardRows(efforts, opts)
    .filter(r => !r.old && r.review && (r.later || (r.effectiveWindow === 'today' && !r.carriedOver)))
    .sort(cardRowOrder)
    .map((r, i) => ({ ...r, rank: i }));
}

const time = s => { const t = Date.parse(s || ''); return isNaN(t) ? 0 : t; };
const byStageThenRecency = (a, b) => (a.sort - b.sort) || (time(b.updatedAt) - time(a.updatedAt)) || String(a.id).localeCompare(String(b.id));
const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

// Every effort with its counts, score, rank and tasks: the rows of the efforts table once it has any, else every stream.
// An effort with no tasks and no events is only kept while it is active (an empty but live effort);
// paused/done/blocked shells with nothing in them are left out. Tasks are every non-archived task of
// the effort (done ones included, last by stage order) so the drill shows the whole effort, while the
// counts only look at open work. With rows, a sub-effort is nested under its parent as `subEfforts`
// and its cards are not in the parent's list.
export function buildEfforts(db, { now = new Date(), days = EFFORT_WINDOW_DAYS, placement = null } = {}) {
  if (!db) return [];
  const current = now instanceof Date ? now : new Date(now);
  const cutoff = new Date(current.getTime() - days * DAY).toISOString();
  const streamRows = db.prepare('SELECT id, name, status, area, tier, serves, window, updated_at FROM streams ORDER BY name, id').all();
  // What is listed as an effort: an efforts row (named by its title, the rest through its stream) or, with no rows yet, a stream.
  const rows = effortRows(db), useRows = rows.length > 0;
  const pl = useRows ? (placement || readPlacement(db)) : null, placed = pl && pl.placed;
  const streamById = new Map(streamRows.map(s => [s.id, s]));
  const streams = useRows
    ? rows.map(e => { const s = streamById.get(e.stream_id) || {}; return { id: e.id, name: e.title || e.id, status: e.status || s.status || null, area: s.area || null, tier: s.tier || null, serves: s.serves || null, window: s.window || null, updated_at: s.updated_at || e.created_at || null, parentId: e.parent_id || null }; })
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    : streamRows;
  if (!streams.length) return [];
  const stageById = new Map(db.prepare('SELECT id, name, kind, sort FROM stages').all().map(s => [s.id, s]));
  const isDone = t => (stageById.get(t.stage_id) || {}).kind === 'done';
  const isWaiting = t => (stageById.get(t.stage_id) || {}).kind === 'waiting';

  // Events in the window, filed under their own stream ref or the stream of the task they name.
  const eventCount = new Map();
  if (!useRows) for (const e of db.prepare(`SELECT COALESCE(e.stream_id, t.stream_id) AS stream_id, COUNT(*) AS n
    FROM events e LEFT JOIN tasks t ON t.id = e.task_id
    WHERE e.at >= ? AND e.shadow = 0 GROUP BY 1`).all(cutoff)) {
    if (e.stream_id) eventCount.set(e.stream_id, Number(e.n));
  }
  // A card opened in the last AGENT_WAIT_HOURS hours: the agent was waiting on the user.
  const waitCutoff = new Date(current.getTime() - AGENT_WAIT_HOURS * 3600e3).toISOString();
  const agentWaiting = new Set();
  if (!useRows) for (const e of db.prepare(`SELECT DISTINCT COALESCE(e.stream_id, t.stream_id) AS stream_id
    FROM events e LEFT JOIN tasks t ON t.id = e.task_id
    WHERE e.kind = 'card_opened' AND e.at >= ? AND e.shadow = 0`).all(waitCutoff)) {
    if (e.stream_id) agentWaiting.add(e.stream_id);
  }

  const tasksByStream = new Map();
  const requiredByStream = new Map();
  const carryCutoff = current.getTime() - CARRY_OVER_HOURS * 3600e3;
  // Every stored PR state, per card: open ones are the effort's open work, merged/closed ones can make a card stale.
  const allPrsByTask = new Map();
  for (const p of db.prepare('SELECT task_id, state FROM prs').all()) {
    if (!allPrsByTask.has(p.task_id)) allPrsByTask.set(p.task_id, []);
    allPrsByTask.get(p.task_id).push(p.state || 'open');
  }
  // The newest thing that touched each card outside its own record: an event, a chief reply, something you sent.
  const touched = new Map();
  for (const sql of ['SELECT task_id, MAX(at) AS at FROM events WHERE task_id IS NOT NULL AND shadow = 0 GROUP BY task_id',
    'SELECT task_id, MAX(at) AS at FROM replies WHERE task_id IS NOT NULL GROUP BY task_id', 'SELECT task_id, MAX(at) AS at FROM inbox WHERE task_id IS NOT NULL GROUP BY task_id']) {
    for (const r of db.prepare(sql).all()) if (ms(r.at) != null && !(ms(touched.get(r.task_id)) >= ms(r.at))) touched.set(r.task_id, r.at);
  }
  const taskRows = withDerivedStage(db, db.prepare('SELECT id, stream_id, effort_id, stage_id, title, status, owner, updated_at, later_at, hold_until, data FROM tasks WHERE archived_at IS NULL ORDER BY id').all());
  // With efforts rows, an event counts for the effort its own stream names, else the effort of the card it is on.
  if (useRows) {
    const resolve = pl.resolve;
    const cardEffort = id => (placed.get(id) || {}).effortId || null;
    for (const e of db.prepare('SELECT stream_id, task_id FROM events WHERE at >= ? AND shadow = 0').all(cutoff)) {
      const id = resolve(e.stream_id) || cardEffort(e.task_id);
      if (id) eventCount.set(id, (eventCount.get(id) || 0) + 1);
    }
    for (const e of db.prepare("SELECT DISTINCT stream_id, task_id FROM events WHERE kind = 'card_opened' AND at >= ? AND shadow = 0").all(waitCutoff)) {
      const id = resolve(e.stream_id) || cardEffort(e.task_id);
      if (id) agentWaiting.add(id);
    }
  }
  // An earlier round of the same work is superseded: it is not part of its effort's queue or review session.
  // With efforts rows the rounds are grouped by the stream the card file names, so filling the stream column (the backfill does) never changes them.
  const roundRows = useRows ? taskRows.map(t => ({ ...t, stream_id: roundStream(t) })) : taskRows;
  const superseded = supersededMap(roundRows.map(t => { const c = parse(t.data) || {}; return { id: t.id, stream: t.stream_id, title: t.title, at: (c.decision && c.decision.updatedAt) || t.updated_at }; }));
  for (const [id, head] of collapsedTaskIds(roundRows)) if (!superseded.has(id)) superseded.set(id, head); // older rounds folded into one effort card
  for (const t of taskRows) {
    if (superseded.has(t.id)) continue;
    const card = parse(t.data, {}) || {};
    // The task row's stream is the store's join; the card itself may still name one when the row was
    // imported before that stream existed. Either names the effort, so an umbrella is never orphaned.
    const streamId = useRows ? (placed.get(t.id) || {}).effortId || null : (t.stream_id || card.stream || null);
    if (!streamId) continue; // a task with no effort (or, before the backfill, no stream) is listed in no effort
    // Required open questions still on this card: the effort's blocking weight.
    const required = card.decision ? openQuestions(card.decision).required.length : 0;
    if (card.decision) requiredByStream.set(streamId, (requiredByStream.get(streamId) || 0) + required);
    // Every stored PR state for this card. An umbrella (one card for the whole effort) is not a task
    // to queue, and a review card whose every PR is merged or closed is finished even when its text
    // still says "review": the stored PR state is enough, no live read needed.
    const prs = allPrsByTask.get(t.id) || [];
    const prsFinished = prs.length > 0 && prs.every(s => s === 'merged' || s === 'closed');
    const umbrella = isUmbrellaCard(card, prs.length, streamId, (streams.find(x => x.id === streamId) || {}).name);
    // A card waits on the user when it has a required open question or asks for a review; a card with no
    // decision page also waits when it is assigned to me or says it waits on me (see cardWaits). Its
    // waitingSince is the stable timestamp above; carried over is a today card that has waited more than
    // CARRY_OVER_HOURS (so it ranks with live). A stream with no window counts as today here.
    const review = !umbrella && isReviewCard(card) && !prsFinished;
    const mine = assignedToMe(card, t.owner);
    const onUser = waitsOnUser(card);
    const hasDecision = !!card.decision;
    const waits = cardWaits({ required, review, mine, waitsOnUser: onUser, hasDecision });
    const since = waits ? waitingSince(card, t.updated_at) : null;
    const activityAt = lastActivity(card, t.updated_at, [touched.get(t.id)]);
    // Stale: the card says so, or every linked PR is merged/closed and no ticket is named (a named ticket's
    // state is only known from live data, which this read does not have: never guess it done).
    const stale = card.stale === true || (prs.length > 0 && prs.every(s => s === 'merged' || s === 'closed') && !t.ref && !card.ref);
    if (!tasksByStream.has(streamId)) tasksByStream.set(streamId, []);
    tasksByStream.get(streamId).push({ ...t, required, review, umbrella, mine, waitsOnUser: onUser, hasDecision, activityAt, done: isDone(t), since, stale, laterAt: t.later_at || null, holdUntil: t.hold_until || null, carriedOver: false });
  }
  // A stream's window decides which of its cards are carried over. No window counts as today.
  const windowById = new Map(streams.map(s => [s.id, s.window]));
  for (const [sid, list] of tasksByStream) for (const t of list) {
    const w = windowById.get(sid);
    t.carriedOver = (w === 'today' || w == null) && t.since != null && t.since < carryCutoff;
  }
  const prsByTask = new Map();
  for (const [taskId, states] of allPrsByTask) {
    const open = states.filter(s => OPEN_PR_STATES.includes(s));
    if (open.length) prsByTask.set(taskId, open);
  }

  const efforts = [];
  const hasChildren = new Set(streams.filter(s => s.parentId).map(s => s.parentId));
  for (const s of streams) {
    const tasks = tasksByStream.get(s.id) || [];
    const open = tasks.filter(t => !isDone(t));
    const events = eventCount.get(s.id) || 0;
    if (!tasks.length && !events && s.status !== 'active' && !s.parentId && !hasChildren.has(s.id)) continue; // a sub-effort and a parent are plan structure: always kept
    const waiting = open.filter(isWaiting).length;
    const openPrs = open.reduce((n, t) => n + (prsByTask.get(t.id) || []).length, 0);
    const counts = { events, openTasks: open.length, openPrs, waiting };
    efforts.push({
      id: s.id, name: s.name || s.id, status: s.status || null, ...(useRows ? { parentId: s.parentId || null } : {}),
      area: s.area || null, tier: s.tier || null, serves: s.serves || null, window: s.window || null,
      carriedOver: tasks.some(t => t.carriedOver),
      counts, score: effortScore(counts), rank: 0,
      tasks: tasks.map(t => {
        const stage = stageById.get(t.stage_id) || null;
        return { id: t.id, title: t.title || t.id, stage: stage ? stage.name : (t.stage_id || ''), status: t.status || '', owner: t.owner || null, updatedAt: t.updated_at || null, review: t.review, umbrella: !!t.umbrella, required: t.required, mine: !!t.mine, waitsOnUser: !!t.waitsOnUser, hasDecision: !!t.hasDecision, activityAt: t.activityAt || null, done: !!t.done, stale: !!t.stale, laterAt: t.laterAt || null, waitingSince: t.since == null ? null : new Date(t.since).toISOString(), carriedOver: t.carriedOver, sort: stage ? Number(stage.sort) : 9999 };
      }).sort(byStageThenRecency).map(({ sort, ...t }) => t),
    });
  }
  // Possibly moot: nothing required is open and nothing is moving on it (no event in the window, no
  // open PR, no card opened in the last AGENT_WAIT_HOURS hours). It still ranks, just after the
  // efforts that are not moot in the same window group.
  for (const e of efforts) {
    const required = requiredByStream.get(e.id) || 0;
    e.moot = required === 0 && !e.counts.events && !e.counts.openPrs && !agentWaiting.has(e.id);
  }
  // The rank is the window-based order; the list itself stays in score order so the view is unchanged.
  const updatedById = new Map(streams.map(s => [s.id, s.updated_at]));
  const ranked = rankEfforts(efforts.map(e => ({ id: e.id, window: e.window, carriedOver: e.carriedOver, serves: e.serves, moot: e.moot, requiredQuestions: requiredByStream.get(e.id) || 0, agentWaiting: agentWaiting.has(e.id), since: updatedById.get(e.id) })));
  const rankById = new Map(ranked.map(e => [e.id, e.rank]));
  for (const e of efforts) e.rank = rankById.get(e.id) ?? 0;
  // Higher score first; a tie keeps the list stable by name then id.
  efforts.sort((a, b) => (b.score - a.score) || a.name.localeCompare(b.name) || String(a.id).localeCompare(String(b.id)));
  if (!useRows) return efforts;
  // One level of nesting: a sub-effort moves under its parent (a parent that is itself a sub-effort does not take children).
  const byId = new Map(efforts.map(e => [e.id, e]));
  const top = [];
  for (const e of efforts) {
    const parent = e.parentId && byId.get(e.parentId);
    if (parent && !parent.parentId) (parent.subEfforts ||= []).push({ id: e.id, name: e.name, status: e.status, counts: e.counts, tasks: e.tasks });
    else top.push(e);
  }
  for (const e of top) { e.subEfforts = (e.subEfforts || []).sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true })); delete e.parentId; }
  return top;
}

// ---- the Unassigned list ----
// The live cards no effort holds, for a person to settle in batches. The board never stores a guess: a card is listed here until someone places it.
// Three groups:
//   suggested  a PR, ticket or decision folder points at exactly one effort: accept to assign it (the effort and the reason are shown)
//   done       every linked PR is merged or closed (or the card is Done) and nothing is open on it: archive to clear it (a person confirms)
//   other      everything else, including a conflict (the card's stream and a PR or ticket name different efforts: both candidates are shown)
// Empty until the efforts table has rows. Older rounds folded away and archived cards are not listed.
export function unassignedCards(db, placement = null) {
  if (!db) return [];
  const pl = placement || readPlacement(db);
  if (!pl.efforts.length) return [];
  return unassignedRows(db, pl);
}

// The same list from a placement (readPlacement, or the backfill's plan of one before it is applied).
export function unassignedRows(db, pl) {
  const folded = foldedTaskIds(pl.tasks);
  const stage = new Map(db.prepare('SELECT id, name, kind FROM stages').all().map(x => [x.id, x]));
  const prStates = new Map();
  for (const p of db.prepare('SELECT task_id, state FROM prs').all()) { if (!prStates.has(p.task_id)) prStates.set(p.task_id, []); prStates.get(p.task_id).push(p.state || 'open'); }
  const opener = new Map();
  for (const e of db.prepare("SELECT task_id, actor FROM events WHERE kind = 'card_opened' AND task_id IS NOT NULL ORDER BY seq").all()) if (!opener.has(e.task_id)) opener.set(e.task_id, e.actor || null);
  const touch = new Map();
  for (const r of db.prepare('SELECT task_id, MAX(at) AS at FROM events WHERE task_id IS NOT NULL AND shadow = 0 GROUP BY task_id').all()) touch.set(r.task_id, r.at);
  const derived = derivedStages(db), out = [];
  for (const t of pl.unassigned) {
    if (t.archived_at || folded.has(t.id)) continue;
    const card = parse(t.data, {}) || {};
    const st = stage.get(derived.get(t.id) || t.stage_id) || {};
    const states = prStates.get(t.id) || [];
    const q = card.decision ? openQuestions(card.decision) : { required: [], optional: [] };
    const noQuestion = !q.required.length && !q.optional.length;
    let finished = null;
    if (noQuestion && states.length && states.every(s => s === 'merged' || s === 'closed')) finished = 'finished: every linked PR is merged';
    else if (noQuestion && st.kind === 'done') finished = 'finished: the card is in Done';
    const sug = pl.suggested.get(t.id) || null, con = pl.conflicts.get(t.id) || null;
    out.push({
      cardId: t.id, title: t.title || t.id, stage: st.name || derived.get(t.id) || t.stage_id || '', updatedAt: t.updated_at || null, activityAt: lastActivity(card, t.updated_at, [touch.get(t.id)]),
      source: t.source || null, openedBy: opener.get(t.id) || null,
      group: con ? 'other' : sug ? 'suggested' : finished ? 'done' : 'other',
      suggestion: sug && { effortId: sug.effortId, reason: sug.reason },
      conflict: con && { stream: { effortId: con.own.effortId, via: con.own.method }, fact: { effortId: con.suggestion.effortId, reason: con.suggestion.reason } },
      finished,
    });
  }
  return out.sort((a, b) => String(b.activityAt || '').localeCompare(String(a.activityAt || '')) || a.cardId.localeCompare(b.cardId));
}

// The efforts a card can be assigned to, for the select: every row of the efforts table, a sub-effort carrying its parent's id.
export function effortOptions(db) {
  return db ? effortRows(db).map(e => ({ id: e.id, name: e.title || e.id, parentId: e.parent_id || null })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)) : [];
}
