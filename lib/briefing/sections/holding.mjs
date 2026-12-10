// Holding for me: what the user told the briefing to bring back, due ones first. An item is due when a meeting with
// that person is today or on the next working day, its date has arrived, or the effort event it waits for has happened.
import { rowId, clip, ms, monthDay } from '../util.mjs';
import { holdingStatus, whenLabel } from '../holding.mjs';

// The effort events the briefing can check from what it already has; any other event stays "holding".
function effortEventChecker(ctx) {
  return (effortId, event, since) => {
    const topic = (ctx.topicMap.topics || []).find(t => t.streamId === effortId || t.id === effortId);
    if (!topic) return false;
    if (event === 'decisions answered') {
      const cards = ctx.cards.filter(c => c.stream === effortId && c.decision);
      const answered = ((ctx.state.live && ctx.state.live.inbox) || []).some(r => r.kind === 'answer' && ms(r.at) > since && cards.some(c => c.id === r.cardId));
      return cards.length > 0 && answered && cards.every(c => !(c.decision.open || []).length);
    }
    if (event === 'merged' || event === 'shipped') return (ctx.data('github').mergedPrs || []).some(p => ms(p.mergedAt) > since && ctx.topic({ pr: `${p.repo}#${p.number}` }) === topic);
    return false;
  };
}

export function holdingSection(ctx) {
  const check = effortEventChecker(ctx);
  const items = [];
  for (const h of ctx.holding || []) {
    const st = holdingStatus(h, { now: ctx.now, tz: ctx.tz, meetings: ctx.meetings.dueScope, effortEvent: check });
    if (st.status === 'done') continue;
    const rw = h.returnsWhen || { type: 'none' };
    items.push({ h, st, rw, label: whenLabel(rw, ctx.topicMap) });
  }
  items.sort((a, b) => ((b.st.status === 'due') - (a.st.status === 'due')) || (ms(a.h.createdAt) - ms(b.h.createdAt)) || String(a.h.id).localeCompare(String(b.h.id)));
  const out = items.map(({ h, st, rw, label }) => ({
    id: h.id, text: h.text, createdAt: h.createdAt,
    returnsWhen: { type: rw.type, label, person: rw.person || null, date: rw.date || null, effortId: rw.effortId || null },
    status: st.status,
  }));
  const rows = items.map(({ h, st, rw, label }) => {
    const topic = rw.type === 'effort' ? ctx.topic({ text: label }) : ctx.topic({ text: h.text });
    return {
      id: rowId('holding', h.id), org: topic ? topic.org : null, subject: rw.type === 'meeting' ? rw.person : topic ? topic.name : 'Reminder',
      rest: `: ${clip(h.text, 100)} (${st.status === 'due' ? `due now, ${st.reason}` : `back ${label}`})`,
      href: null, refs: [], mine: true,
      detail: { summary: `You told the briefing this on ${monthDay(h.createdAt.slice(0, 10))}; it comes back ${label}.`, items: [] },
      sources: [{ system: 'holding', link: null, rule: `You asked the briefing to hold this; it comes back ${label}${st.status === 'due' ? ` and is due: ${st.reason}` : ''}` }],
      action: { kind: 'none', label: 'Mark done', draft: null },
    };
  });
  return { rows, more: 0, items: out };
}
