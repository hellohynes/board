// Milestones in the next 14 days (an overdue one that still has open issues stays): Linear projects, milestones and cycles,
// Jira releases. Each block lists what still has to land and the board cards and unshipped branches tied to those issues.
import { rowId, plural, dayLabel, monthDay, daysBetween, clip } from '../util.mjs';
import { ticketIdsIn } from '../topicmap.mjs';

const WINDOW_DAYS = 14;

function entries(ctx) {
  const out = [];
  for (const m of ctx.data('linear').milestones || []) {
    out.push({ system: 'linear', org: 'ada', kind: m.kind || 'milestone', name: m.name, date: m.targetDate, url: m.url || null, issues: (m.issues || []).map(i => ({ id: i.id, title: i.title, state: i.state, assignee: i.assignee || null, mine: !!i.mine, url: i.url || null })) });
  }
  for (const v of ctx.data('jira').versions || []) {
    out.push({ system: 'jira', org: 'dialpad', kind: 'release', name: v.name, date: v.releaseDate, url: v.url || null, issues: (v.issues || []).map(i => ({ id: i.key, title: i.title, state: i.status, assignee: i.assignee || null, mine: !!i.mine, url: i.url || null })) });
  }
  return out.filter(e => e.name && e.date && daysBetween(ctx.today, e.date) <= WINDOW_DAYS && (daysBetween(ctx.today, e.date) >= 0 || e.issues.length > 0));
}

// Open board cards and unshipped branches that name one of these issues.
function boardTies(ctx, ids) {
  const want = new Set(ids), ties = [];
  const seen = new Set();
  for (const c of ctx.cards) {
    if (c.archived || c.stale || c.col === 'done') continue;
    const hit = ticketIdsIn(c.ref, c.title, c.branch).find(id => want.has(id));
    if (!hit || seen.has(c.id)) continue;
    seen.add(c.id);
    ties.push({ text: `On the board: ${clip(c.title, 80)} (${hit})`, url: ctx.cardHref(c.id), kind: 'issue' });
  }
  for (const it of ctx.state.items || []) {
    const p = it.payload || {};
    if (it.source !== 'branch' || p.kind !== 'unshipped') continue;
    for (const b of p.branches || []) {
      const hit = ticketIdsIn(b.branch).find(id => want.has(id));
      if (!hit) continue;
      const k = `b:${b.branch}`; if (seen.has(k)) continue;
      seen.add(k);
      ties.push({ text: `Unshipped branch ${b.branch} for ${hit}${b.pr ? ` (PR #${b.pr})` : ''}`, url: b.url || null, kind: 'issue' });
    }
  }
  return ties;
}

export function milestones(ctx) {
  const sorted = entries(ctx).sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  const rows = sorted.map(e => {
    const mine = e.issues.filter(i => i.mine).length, ties = boardTies(ctx, e.issues.map(i => i.id));
    const n = daysBetween(ctx.today, e.date);
    const when = n < 0 ? `was due ${monthDay(e.date)}` : `is due ${dayLabel(e.date, ctx.today)}`;
    const board = ties.length ? `; ${plural(ties.length, 'item')} tied to it on the board` : '';
    const issueItems = e.issues.slice(0, 8).map(i => ({ text: `${i.id} ${clip(i.title, 70)} (${i.state || 'open'}, ${i.assignee || 'unassigned'})${i.mine ? ' - yours' : ''}`, url: i.url, kind: 'issue' }));
    return {
      id: rowId(e.system, `milestone:${e.kind}:${e.name}:${e.date}`), org: e.org, subject: e.name,
      rest: ` ${when}: ${plural(e.issues.length, 'issue')} still open${mine ? `, ${mine} yours` : ''}${board}`,
      href: e.url, refs: [], mine: mine > 0,
      detail: { summary: `${e.kind} due ${e.date}`, items: [...issueItems, ...ties].slice(0, 12) },
      sources: [{ system: e.system, link: e.url, rule: `${e.system === 'linear' ? `Linear ${e.kind}` : 'Jira release'} with a date in the next 14 days (or past due and still open)` }],
      action: { kind: 'open', label: 'Open', draft: null },
    };
  });
  return { rows, more: 0, dates: sorted.map(e => ({ name: e.name, date: e.date, system: e.system, link: e.url })) };
}
