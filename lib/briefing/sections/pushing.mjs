// What I'm pushing on: efforts the user acted on in the last five days. Acting means answering or commenting on a card,
// a commit, push, comment, review or merge on GitHub, or the user's own Slack message or recap that names the effort.
// Agent activity and waiting never count. The line is the effort's next outcome, in the user's words when an override has them.
import { rowId, clip, LIMITS, ms, localDate, monthDay } from '../util.mjs';
import { isProper } from '../topicmap.mjs';

const WINDOW = 5 * 864e5;
const USER_KINDS = new Set(['answer', 'comment', 'chat']);

// A stream's "next" line says who moves next, then what: "User: answer the open cards (4 calls)" -> "answer the open cards (4 calls)".
// A line that says nobody moves next, or that the work is paused, is not an outcome.
function outcomeOf(next) {
  const raw = String(next || '').trim();
  if (/^(?:Next:\s*)?(?:Nobody|PAUSED|PARKED|DISMISSED)\b/i.test(raw)) return '';
  let t = raw.replace(/^(?:Next:\s*)?(?:(?:User|Me|Joshua|You|t\w+|Reviewers?)\b[^:]{0,40}:\s*)/i, '');
  t = t.split(/(?<=[.!?])\s+(?=[A-Z])/)[0].replace(/[.\s]+$/, '');
  if (/^[A-Z][a-z]/.test(t) && !isProper(t.split(/\s/)[0])) t = t[0].toLowerCase() + t.slice(1); // keep proper nouns as they are
  return t.length > 3 ? clip(t, 110) : '';
}

export function pushing(ctx) {
  const cutoff = ctx.now.getTime() - WINDOW;
  const sig = new Map(); // topic id -> signals
  const note = (topic, s) => { if (!topic || !(s.at >= cutoff) || s.at > ctx.now.getTime() + 864e5) return; if (!sig.has(topic.id)) sig.set(topic.id, { topic, list: [] }); sig.get(topic.id).list.push(s); };
  const byStream = new Map((ctx.topicMap.topics || []).filter(t => t.streamId).map(t => [t.streamId, t]));
  const day = at => monthDay(localDate(at, ctx.tz));

  // the user's own sends and answers on cards (the inbox holds what the user typed or clicked)
  for (const r of (ctx.state.live && ctx.state.live.inbox) || []) {
    if (!r || !USER_KINDS.has(r.kind)) continue;
    const card = r.cardId && ctx.cardsById.get(r.cardId);
    const topic = (card && (ctx.topic({ cardId: card.id }) || byStream.get(card.stream))) || (r.to && byStream.get(r.to.id)) || null;
    note(topic, { at: ms(r.at), system: 'board', link: card ? ctx.cardHref(card.id) : null, text: `You ${r.kind === 'answer' ? 'answered' : 'commented on'} "${clip(card ? card.title : (r.to && r.to.label) || 'a chat', 60)}" on ${day(r.at)}`, rule: `You ${r.kind === 'answer' ? 'answered' : 'commented on'} a card of this effort in the last 5 days` });
  }
  for (const e of ctx.events || []) {
    if (!['card_answered', 'card_needs_info'].includes(e.kind)) continue;
    const card = ctx.cardsById.get(e.card);
    note((card && (ctx.topic({ cardId: card.id }) || byStream.get(card.stream))) || byStream.get(e.stream), { at: ms(e.at), system: 'board', link: card ? ctx.cardHref(card.id) : null, text: `You answered "${clip(card ? card.title : e.facts, 60)}" on ${day(e.at)}`, rule: 'You answered a card of this effort in the last 5 days' });
  }
  // the user's own GitHub actions
  for (const a of ctx.data('github').activity || []) {
    note(ctx.topic({ pr: a.number ? `${a.repo}#${a.number}` : null, branch: a.branch }), { at: ms(a.at), system: 'github', link: a.url || null, text: `You ${a.kind === 'push' ? 'pushed' : a.kind === 'commit' ? 'committed' : a.kind === 'merge' ? 'merged' : a.kind === 'review' ? 'reviewed' : a.kind === 'open' ? 'opened a PR' : 'commented'} on ${day(a.at)}`, rule: `Your ${a.kind} on a PR or branch of this effort in the last 5 days` });
  }
  // the user's own words elsewhere
  for (const m of ctx.data('slack').mine || []) note(ctx.topic({ text: m.text }), { at: ms(m.ts), system: 'slack', link: m.permalink || null, text: `You wrote in Slack ${m.channel || ''} on ${day(m.ts)}`, rule: 'Your own Slack message in the last 5 days names this effort' });
  for (const r of ctx.data('transcripts').recaps || []) note(ctx.topic({ text: [r.title, ...(r.actionItems || []).map(a => a.text), ...(r.openQuestions || [])].join(' ') }), { at: ms(r.date), system: 'transcripts', link: r.url || null, text: `You talked about it in "${clip(r.title, 50)}" on ${day(r.date)}`, rule: 'A meeting of yours in the last 5 days covered this effort' });

  const rows = [];
  for (const { topic, list } of sig.values()) {
    const stream = ctx.streams.get(topic.streamId);
    if (!stream || ['paused', 'done'].includes(stream.status)) continue; // back-burner work stays on the board
    const outcome = topic.nextOutcome || outcomeOf(stream.next);
    if (!outcome) continue; // a line that cannot say what comes next does not belong in Now
    list.sort((a, b) => b.at - a.at);
    rows.push({
      at: list[0].at,
      row: {
        id: rowId('board', `pushing:${topic.id}`), org: topic.org || null, subject: topic.name, rest: `: ${outcome}`,
        href: list[0].link, refs: [], mine: true,
        detail: { summary: `You last acted on this ${day(list[0].at)}.`, items: list.slice(0, 5).map(s => ({ text: s.text, url: s.link, kind: 'agenda' })) },
        sources: list.slice(0, 3).map(s => ({ system: s.system, link: s.link, rule: s.rule })),
        action: { kind: 'open', label: 'Open', draft: null },
      },
    });
  }
  rows.sort((a, b) => (b.at - a.at) || a.row.subject.localeCompare(b.row.subject));
  return { rows: rows.slice(0, LIMITS.pushing).map(r => r.row), more: Math.max(0, rows.length - LIMITS.pushing) };
}
