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
  const parts = [];
  if (fresh.length) parts.push(`${fresh.length} new for you`);
  if (updated.length) parts.push(`${updated.length} update${updated.length === 1 ? '' : 's'} on ${grouped.length} effort${grouped.length === 1 ? '' : 's'}${grouped.length ? `, most on ${grouped[0].effort}` : ''}`);
  const text = none ? (anchor == null ? 'Nothing new yet.' : `Nothing new since ${clock(anchor)}.`) : `${head}: ${parts.join(', ')}.`;
  return { text, none, newCount: fresh.length, updateCount: updated.length, effortCount: grouped.length, mostOn: grouped.length ? grouped[0].effort : null, groups: grouped };
}

// "N more need you · a live, b today · c new"
export function moreLine({ more = 0, live = 0, today = 0, fresh = 0 } = {}) {
  if (more <= 0) return '';
  return `${more} more need${more === 1 ? 's' : ''} you · ${live} live, ${today} today · ${fresh} new`;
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

// The top item, in one sentence: what is stuck, then the first required question verbatim.
export function topSentence({ item = null, card = null } = {}) {
  const p = (item && item.payload) || {};
  if (p.kind === 'threads') {
    const n = p.count || (p.threads || []).length || 1;
    const q = ((p.threads || [])[0] || {}).text || p.thread || '';
    return `PR #${p.pr ?? p.branch} has ${plural(n, 'review thread', 'review threads')} waiting on a call from you${q ? `: ${q}` : '.'}`;
  }
  if (p.kind === 'merge') return `Merge ${plural(p.count || (p.branches || []).length, 'approved PR', 'approved PRs')}: they are green and only need your go-ahead.`;
  if (p.kind === 'closeout') return `Close out ${plural(p.count || (p.branches || []).length, 'merged branch', 'merged branches')}: the work is on the trunk and the branch can go.`;
  if (p.kind === 'quiet') return `Keep or drop ${plural(p.count || (p.branches || []).length, 'quiet branch', 'quiet branches')}: nothing moved on them lately.`;
  if (p.kind === 'unshipped') return `Unshipped work: a merged PR whose branch is not provably on the trunk.`;
  const subject = (card && card.title) || (item && item.title) || 'This card';
  if (card && card.decision) {
    const ids = openIds(card);
    const n = ids.length || 1;
    const q = questionTitle(card, ids[0]);
    return `${subject} is waiting on ${n === 1 ? 'one call' : n + ' calls'} from you${q ? `: ${q}` : '.'}`;
  }
  if (p.reasons && p.reasons.includes('failed')) return `The send on ${subject} failed and needs a retry.`;
  if (p.reasons && p.reasons.includes('reply')) return `The chief replied on ${subject}, and you have not read it yet.`;
  if (p.reasons && p.reasons.includes('merge')) return `${subject}: the PR is approved and only needs your merge.`;
  if (item && item.title) return item.title.replace(/\.$/, '') + '.';
  return '';
}

// What a counted row at the top is: the batches ask first, everything else is a plain list.
export function needsConfirm(kind) {
  return kind === 'merge';
}
