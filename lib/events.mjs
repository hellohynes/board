// The event ledger: events.jsonl, append-only, one JSON line per fact the chief or a lead reports. The scribe turns facts into card text.
import { openSync, writeSync, closeSync, readFileSync, existsSync, fstatSync, readSync } from 'node:fs';
import { validateAgainst } from './validate.mjs';
import { secretIn } from './guard.mjs';

export const KINDS = ['pr', 'ticket', 'agent', 'decision', 'note', 'blocked', 'done', 'progress', 'card_opened', 'card_answered', 'card_needs_info', 'card_resolved', 'card_round', 'branch_stage'];
// The card lifecycle kinds the board writes itself (never by hand): a card's drawer opened, answers
// sent (with at least one real answer, or every answer asking for more information), and the card
// resolved (answered, stale or archived). card_round is the agent asking again on the same card (board_ask): "Agent opened round N: <n> questions".
//
// waiting_on_me is NOT an events column. It is a consumer's view of the log: set it true only for
// card_opened (an open card is waiting on the user). card_answered, card_needs_info and card_resolved
// are outcomes, not asks, so waiting_on_me stays false for them.
export const CARD_EVENT_KINDS = ['card_opened', 'card_answered', 'card_needs_info', 'card_resolved', 'card_round'];
// Progress is a ledger fact, not something the items/feed should show: it is low-signal churn
// (a check moved, a worker advanced) and would bury the things that need the user.
export const isFeedKind = kind => kind !== 'progress' && kind !== 'op'; // an operation event (who moved or merged what) is audit, not a fact the scribe writes card text from
export const MAX_FACTS = 600;

// Structured state -> the signal kinds the feed can derive, never from prose:
//   ci_failed       a PR's checks have a failure (live.prs[k].checks.fail, or the stored pr state when a check count exists)
//   review_request  a PR is open with no decision yet (state open) or a reviewer was requested
//   review_received a PR is approved or has changes requested (state approved/changes)
//   agent_blocked   a terminal/agent is blocked, or the task status says Blocked
// Text is only the fallback when no structured state exists at all (see kindFromState).
export const SIGNAL_KINDS = ['ci_failed', 'review_request', 'review_received', 'agent_blocked'];
export function deriveSignals({ prs = [], live = null, task = null } = {}) {
  const out = new Set();
  for (const p of prs) {
    const v = (live && p.repo && live.prs && live.prs[`${p.repo}#${p.n}`]) || p;
    if (v.checks && Number(v.checks.fail) > 0) out.add('ci_failed');
    if (v.state === 'approved' || v.state === 'changes') out.add('review_received');
    else if (v.state === 'open' || (Array.isArray(v.requestedReviewers) && v.requestedReviewers.length)) out.add('review_request');
  }
  const ag = task && task.terminal && live && live.agents ? live.agents[task.terminal] : null;
  if ((ag && ag.state === 'blocked') || (task && /^blocked$/i.test(String(task.status || '')))) out.add('agent_blocked');
  return SIGNAL_KINDS.filter(k => out.has(k));
}

// The ledger kind for a fact: structured state wins; text is only read when there is none.
export function kindFromState(state = {}, text = '') {
  const sig = deriveSignals(state);
  if (sig.includes('ci_failed')) return 'blocked';
  if (sig.includes('agent_blocked')) return 'blocked';
  if (sig.includes('review_received')) return 'pr';
  if (sig.includes('review_request')) return 'pr';
  if (state.progress) return 'progress';
  const t = String(text || '');
  if (/\b(merged|closed|approved|changes requested)\b/i.test(t)) return 'pr';
  if (/\b(blocked|stuck|failed)\b/i.test(t)) return 'blocked';
  if (/\b(done|finished|complete)\b/i.test(t)) return 'done';
  return 'note';
}

export function validateEvent(ev) {
  const errs = validateAgainst(ev, 'event');
  if (errs.length) return errs;
  if (ev.facts.length > MAX_FACTS) errs.push(`facts is over ${MAX_FACTS} characters: say it in one or two sentences`);
  if (/[\r\n]/.test(ev.facts)) errs.push('facts must be one line');
  const secret = secretIn(JSON.stringify(ev)); if (secret) errs.push(`the event contains ${secret}`);
  return errs;
}
export function makeEvent(card, kind, facts, refs = {}, now = new Date()) {
  const clean = {}; for (const [k, v] of Object.entries(refs)) if (v !== undefined && v !== null && v !== '') clean[k] = String(v);
  const ev = { at: now.toISOString(), card: String(card || ''), kind, facts: String(facts ?? '').trim() };
  if (Object.keys(clean).length) ev.refs = clean;
  return ev;
}
// One write() of one line to an O_APPEND file: concurrent appenders cannot interleave inside a line. Returns { event } or { error }.
export function appendEvent(file, ev) {
  const errs = validateEvent(ev); if (errs.length) return { error: errs.join('; ') };
  const line = JSON.stringify(ev) + '\n';
  const fd = openSync(file, 'a+');
  try {
    let prefix = '';
    const size = fstatSync(fd).size;
    if (size > 0) { const b = Buffer.alloc(1); readSync(fd, b, 0, 1, size - 1); if (b[0] !== 10) prefix = '\n'; } // a hand-edited file without a final newline
    writeSync(fd, prefix + line);
  } finally { closeSync(fd); }
  return { event: ev };
}
// Tolerant read: a bad line is reported and skipped, the rest still count.
export function readEvents(file) {
  if (!existsSync(file)) return { events: [], errors: [] };
  const events = [], errors = [];
  readFileSync(file, 'utf8').split('\n').forEach((l, i) => {
    if (!l.trim()) return;
    let ev; try { ev = JSON.parse(l); } catch (e) { errors.push(`events.jsonl line ${i + 1} is not valid JSON`); return; }
    const errs = validateEvent(ev); if (errs.length) errors.push(`events.jsonl line ${i + 1}: ${errs[0]}`); else events.push(ev);
  });
  return { events, errors };
}
