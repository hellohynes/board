import { cleanThreadText } from './threads.js';
// The Now panel's sentences, as templates in one place. Every line the panel writes about work
// comes from here, so a model can write the same lines later by replacing these functions (same
// inputs, same output shape) without touching the panel.
//
// Pure: no Vue, no DOM, no store. The clock is passed in, so the tests can pin a time.

// Actions more than this apart start a new session (the since-line's "last look" rule).
export const SESSION_GAP_MS = 45 * 60 * 1000;

const ms = v => { const t = typeof v === 'number' ? v : Date.parse(v || ''); return Number.isNaN(t) ? null : t; };

// Group action times into sessions: a gap longer than `gap` starts a new one. Each session is ascending.
export function splitSessions(times = [], gap = SESSION_GAP_MS) {
  const sorted = [...new Set((times || []).map(ms).filter(t => t != null))].sort((a, b) => a - b);
  const out = [];
  for (const t of sorted) {
    const cur = out[out.length - 1];
    if (!cur || t - cur[cur.length - 1] > gap) out.push([t]); else cur.push(t);
  }
  return out;
}

// When the user last looked: the explicit seen/close time, else the close time in `look`, else the
// end of the previous session (actions more than 45 minutes apart are different sessions).
export function lastLook({ look = null, seenAt = null, actions = [], now = Date.now() } = {}) {
  const seen = ms(seenAt); if (seen != null) return seen;
  const at = ms(look && look.at);
  if (at == null) return null;
  if (!look.open) return at;
  const n = ms(now) ?? Date.now();
  const sessions = splitSessions([...actions.map(ms).filter(t => t != null), at]);
  const ended = sessions.filter(s => n - s[s.length - 1] > SESSION_GAP_MS);
  if (ended.length) return ended[ended.length - 1].at(-1);
  return sessions.length ? sessions[0][0] : at;
}

// The one-line since summary and the updates behind it (latest 3 per effort).
// items carry createdAt, changedAt, streamId, state; efforts carry id and name.
export function sinceLine({ anchor = null, items = [], efforts = [], clock = () => '', now = Date.now() } = {}) {
  const at = anchor == null ? -Infinity : anchor;
  const list = (items || []).filter(i => i && !['done', 'dismissed', 'promoted'].includes(i.state));
  const nameOf = id => (id && (efforts.find(e => e.id === id) || {}).name) || 'Other';
  const fresh = list.filter(i => (ms(i.createdAt) ?? -Infinity) > at);
  const updated = list.filter(i => (ms(i.createdAt) ?? -Infinity) <= at && (ms(i.changedAt) ?? ms(i.createdAt) ?? -Infinity) > at);
  const groups = new Map();
  for (const i of updated) {
    const id = i.streamId || '';
    if (!groups.has(id)) groups.set(id, { effortId: id || null, effort: id ? nameOf(id) : 'Other', count: 0, items: [] });
    const g = groups.get(id); g.count += 1; g.items.push(i);
  }
  const grouped = [...groups.values()].map(g => ({ ...g, items: g.items.sort((a, b) => (ms(b.changedAt) || 0) - (ms(a.changedAt) || 0)).slice(0, 3) }))
    .sort((a, b) => (b.count - a.count) || a.effort.localeCompare(b.effort));
  const none = !fresh.length && !updated.length;
  const head = anchor == null ? 'Since the last look' : `Since ${clock(anchor)}`;
  // Where the activity was: every new item and every update counts once for its effort. No update count is shown.
  const perEffort = new Map();
  for (const i of [...fresh, ...updated]) { const id = i.streamId || ''; perEffort.set(id, (perEffort.get(id) || 0) + 1); }
  const busiest = [...perEffort].map(([id, n]) => ({ name: id ? nameOf(id) : 'Other', n })).sort((a, b) => (b.n - a.n) || a.name.localeCompare(b.name))[0];
  const mostOn = busiest ? busiest.name : null;
  // "N new for you" always leads: the line is one row that cuts at its end, so the count is never what gets cut.
  const text = none ? (anchor == null ? 'Nothing new yet.' : `Nothing new since ${clock(anchor)}.`) : `${head}: ${fresh.length} new for you${mostOn ? ` · most activity on ${mostOn}` : ''}`;
  return { text, none, newCount: fresh.length, mostOn, groups: grouped };
}

// "N more need you · a live, b today"
export function moreLine({ more = 0, live = 0, today = 0 } = {}) {
  if (more <= 0) return '';
  return `${more} more need${more === 1 ? 's' : ''} you · ${live} live, ${today} today`;
}

export function savedLine(n = 0) {
  return n > 0 ? `${n} saved for a review session` : '';
}

// The window chip on a row: Live, Today, Today (carried over), Paused.
export function windowLabel(window = null, carriedOver = false) {
  if (window === 'live') return 'Live';
  if (window === 'paused') return 'Paused';
  if (carriedOver) return 'Today, carried over';
  return window === 'today' ? 'Today' : 'Today';
}

// How old, compact: "30s", "2h 5m", "22d". The top item's meta reads "<effort> · <age>".
export function age(msAgo) {
  const s = Math.max(0, Math.floor((Number(msAgo) || 0) / 1000));
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60); if (m < 60) return m + 'm';
  const h = Math.floor(m / 60); if (h < 24) return h + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
  return Math.floor(h / 24) + 'd';
}

// How long it has waited: "waiting 2h 5m".
export function waited(msAgo) {
  const s = Math.max(0, Math.floor((Number(msAgo) || 0) / 1000));
  if (s < 60) return 'waiting ' + s + 's';
  const m = Math.floor(s / 60); if (m < 60) return 'waiting ' + m + 'm';
  const h = Math.floor(m / 60); if (h < 24) return 'waiting ' + h + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
  return 'waiting ' + Math.floor(h / 24) + 'd';
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// The required open question ids, in the card's own question order (the first one is the one quoted).
const openIds = card => {
  const dec = (card && card.decision) || {};
  const open = dec.open && dec.open.length ? new Set(dec.open) : null;
  const optional = new Set(dec.optionalIds || []);
  return (dec.items || []).map(i => i.id).filter(id => !optional.has(id) && (!open || open.has(id)));
};
const questionTitle = (card, id) => (((card && card.decision && card.decision.items) || []).find(i => i.id === id) || {}).title || id || '';

// The short name a sentence uses for a card: its effort's name, else its ticket id. Never the card's title (a title is a
// sentence of its own and made these lines run to five). A card with neither is just "A card".
export function subjectOf({ card = null, effort = null } = {}) {
  return (effort && effort.name) || (card && card.ref) || 'A card';
}

// The top item as two parts: the subject (the only part that may be cut) and the rest, which carries the question and is never cut.
// For an item that is not about one card (PR threads, batches) there is no subject: the whole sentence is `rest`.
const THREAD_QUESTION_MAX = 140;
export function topParts({ item = null, card = null, effort = null } = {}) {
  const p = (item && item.payload) || {};
  const whole = rest => ({ subject: '', rest });
  if (p.kind === 'threads') {
    const n = p.count || (p.threads || []).length || 1;
    // The first comment rides in the sentence only when it is short; a long review comment is read in the thread list below.
    const q = cleanThreadText(((p.threads || [])[0] || {}).text || p.thread || '');
    return whole(`PR #${p.pr ?? p.branch} has ${plural(n, 'review thread', 'review threads')} waiting on a call from you${q && q.length <= THREAD_QUESTION_MAX ? `: ${q}` : '.'}`);
  }
  if (p.kind === 'merge') return whole(`Merge ${plural(p.count || (p.branches || []).length, 'approved PR', 'approved PRs')}: they are green and only need your go-ahead.`);
  if (p.kind === 'closeout') return whole(`Close out ${plural(p.count || (p.branches || []).length, 'merged branch', 'merged branches')}: the work is on the trunk and the branch can go.`);
  if (p.kind === 'quiet') return whole(`Keep or drop ${plural(p.count || (p.branches || []).length, 'quiet branch', 'quiet branches')}: nothing moved on them lately.`);
  if (p.kind === 'unshipped') return whole('Unshipped work: a merged PR whose branch is not provably on the trunk.');
  const subject = subjectOf({ card, effort });
  if (card && card.decision) {
    const ids = openIds(card);
    const n = ids.length || 1;
    const q = questionTitle(card, ids[0]);
    return { subject, rest: ` needs ${n === 1 ? 'one call' : n + ' calls'} from you${q ? `: ${q}` : '.'}` };
  }
  if (p.reasons && p.reasons.includes('failed')) return { lead: 'The send on ', subject, rest: ' failed and needs a retry.' };
  if (p.reasons && p.reasons.includes('reply')) return { lead: 'The chief replied on ', subject, rest: ', and you have not read it yet.' };
  if (p.reasons && p.reasons.includes('merge')) return { subject, rest: ': the PR is approved and only needs your merge.' };
  if (item && item.title) return whole(item.title.replace(/\.$/, '') + '.');
  // A card that waits on you only because you own it has no item and no question: say so, with the short subject.
  if (card) return { subject, rest: ' needs a decision from you.' };
  return whole('');
}
// The top item, in one sentence: the subject, what is stuck, then the first required question verbatim.
export function topSentence(arg = {}) {
  const { subject, rest, lead = '' } = topParts(arg);
  return lead + subject + rest;
}
// The sentence cut to fit `lines` lines: when it is too long, only the subject is shortened (with an ellipsis), never the
// question after it. `fits(text)` says whether a candidate fits (the panel measures it; tests pass a length rule). If the
// question alone is already too long the subject goes to a bare ellipsis and the question still shows in full.
export function fitSentence(parts, fits) {
  const { subject = '', rest = '', lead = '' } = parts;
  const full = lead + subject + rest;
  if (!subject || fits(full)) return full;
  const make = k => lead + subject.slice(0, k).trimEnd() + '…' + rest;
  let lo = 0, hi = subject.length - 1, best = -1; // the longest cut of the subject that still fits
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (fits(make(mid))) { best = mid; lo = mid + 1; } else hi = mid - 1; }
  return best > 0 ? make(best) : lead + '…' + rest;
}

// What a counted row at the top is: the batches ask first, everything else is a plain list.
export function needsConfirm(kind) {
  return kind === 'merge';
}
