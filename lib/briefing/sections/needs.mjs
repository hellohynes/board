// Needs you: what waits on the user, at most five rows. Human review threads on the user's PRs first (a person is waiting),
// then the board's own queue in its rank order: open decision cards, review items, task cards assigned to the user.
import { rowId, clip, plural, firstName, isBotName, LIMITS, ms, uniq } from '../util.mjs';

const repoShort = repo => String(repo || '').split('/').pop();
const DAY = 864e5;

const draftFor = author => `Thanks ${firstName(author)}, I'm looking at this now. I'll reply here with what I change.`;

function githubRows(ctx) {
  const threads = (ctx.data('github').reviewThreads || []).filter(t => t && !t.isResolved && !t.authorIsBot && !isBotName(t.author));
  const byPr = new Map();
  for (const t of threads) { const k = `${t.repo}#${t.number}`; if (!byPr.has(k)) byPr.set(k, []); byPr.get(k).push(t); }
  const rows = [];
  for (const [key, list] of byPr) {
    list.sort((a, b) => (ms(a.createdAt) || 0) - (ms(b.createdAt) || 0));
    const first = list[0], authors = uniq(list.map(t => t.author));
    const topic = ctx.prTopic(first.repo, first.number, first.title);
    rows.push({
      since: ms(first.createdAt) || 0, prKey: key.toLowerCase(),
      row: {
        id: rowId('github', `thread:${key}`), org: first.org || (topic && topic.org) || null, subject: topic ? topic.name : clip(first.title, 50),
        rest: ` has ${plural(list.length, 'unresolved review comment')} from ${authors.join(' and ')}: "${clip(first.text, 80)}"`,
        href: first.threadUrl || first.url || null, refs: [{ label: `${repoShort(first.repo)}#${first.number}`, url: first.url || null }], mine: true,
        detail: { summary: `${first.title}: ${plural(list.length, 'review comment')} waiting for your reply.`, items: list.map(t => ({ text: `${t.author}${t.path ? ` on ${t.path}` : ''}: ${clip(t.text, 160)}`, url: t.threadUrl || t.url || null, kind: 'thread' })) },
        sources: [{ system: 'github', link: first.threadUrl || first.url || null, rule: 'Unresolved review thread from a human reviewer on your open PR' }],
        action: { kind: 'draft_reply', label: 'Draft reply', draft: draftFor(first.author) },
      },
    });
  }
  return rows.sort((a, b) => a.since - b.since);
}

const recommendation = item => { const o = (item.options || []).find(x => x.id === item.recommended); return o ? ` Recommended: ${o.label}.` : ''; };
const streamTopic = (ctx, streamId) => { const s = streamId && ctx.streams.get(streamId); return s ? ctx.topic({ text: s.name }) : null; };

function cardRow(ctx, card, qrow) {
  const topic = ctx.topic({ cardId: card.id }) || streamTopic(ctx, card.stream);
  const dec = card.decision || null;
  const open = dec && Array.isArray(dec.open) ? dec.open : null;
  const n = open ? open.length : Number(qrow.requiredQuestions) || 0;
  const why = clip(card.need || (dec && dec.summary) || card.title, 90), title90 = clip(card.title, 90); // the title names a review or task; the need says why a decision matters
  let what, rule;
  if (n > 0) { what = `needs ${plural(n, 'decision')} from you: ${why}`; rule = `Open decision card with ${plural(n, 'required question')} still unanswered`; }
  else if (qrow.review) { what = `needs your review: ${title90}`; rule = 'Review card: it asks you to look at something'; }
  else if (qrow.mine) { what = `has a task for you: ${title90}`; rule = 'Task card assigned to you'; }
  else { what = `is waiting on you: ${why}`; rule = 'Card whose drawer says it waits on you for a counted ask'; }
  const waited = qrow.waitingSince ? Math.floor((ctx.now.getTime() - ms(qrow.waitingSince)) / DAY) : 0;
  const href = ctx.cardHref(card.id);
  const items = dec && open ? (dec.items || []).filter(i => open.includes(i.id)).slice(0, 6).map(i => ({ text: `${clip(i.title || i.question, 90)}.${recommendation(i)}`, url: href, kind: 'question' })) : [];
  const org = (topic && topic.org) || (card.route && ['ada', 'dialpad'].includes(card.route.owner) ? card.route.owner : null);
  return {
    id: rowId('board', `card:${card.id}`), org, subject: topic ? topic.name : clip(card.title, 50),
    rest: ` ${what}${waited >= 2 ? `, waiting ${waited} days` : ''}`, href, refs: card.ref ? [{ label: card.ref, url: null }] : [], mine: true,
    detail: { summary: card.title, items },
    sources: [{ system: 'board', link: href, rule }],
    action: { kind: 'open', label: 'Open', draft: null },
  };
}

function branchRow(ctx, it, ghPrs) {
  const p = it.payload || {};
  const m = p.url && /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/i.exec(p.url);
  if (m && ghPrs.has(`${m[1]}#${m[2]}`.toLowerCase())) return null; // the GitHub row already covers this PR
  const topic = ctx.topic({ pr: p.url }) || streamTopic(ctx, it.streamId) || ctx.topic({ text: it.title });
  const authors = uniq((p.threads || []).map(t => t.author));
  const count = p.count || (p.threads || []).length || 1;
  return {
    id: rowId('board', `item:${it.sourceId}`), org: (topic && topic.org) || null, subject: topic ? topic.name : clip(it.title, 50),
    rest: ` has ${plural(count, 'review comment')}${authors.length ? ` from ${authors.join(' and ')}` : ''} waiting for your reply`,
    href: p.url || null, refs: p.pr ? [{ label: `#${p.pr}`, url: p.url || null }] : [], mine: true,
    detail: { summary: it.title, items: (p.threads || []).map(t => ({ text: `${t.author}: ${clip(t.text, 160)}`, url: p.url || null, kind: 'thread' })) },
    sources: [{ system: 'board', link: p.url || null, rule: 'Board queue item: review threads on your PR waiting for an answer' }],
    action: { kind: 'open', label: 'Open', draft: null },
  };
}

export function needsYou(ctx) {
  const gh = githubRows(ctx);
  const ghPrs = new Set(gh.map(g => g.prKey));
  const rows = gh.map(g => g.row);
  const items = new Map((ctx.state.items || []).map(i => [i.sourceId, i]));
  for (const q of ctx.state.queue || []) {
    if (q.kind === 'card') {
      const card = ctx.cardsById.get(q.cardId);
      if (!card || q.later || card.archived || card.stale || card.pausedAt) continue;
      rows.push(cardRow(ctx, card, { ...(ctx.cardRows.get(q.cardId) || {}), ...q }));
    } else if (q.kind === 'branch') {
      const it = items.get(q.sourceId);
      if (!it || !it.payload || it.payload.kind !== 'threads' || ctx.personal.has(it.streamId)) continue;
      const r = branchRow(ctx, it, ghPrs); if (r) rows.push(r);
    }
  }
  const seen = new Set(), unique = rows.filter(r => (seen.has(r.id) ? false : seen.add(r.id)));
  return { rows: unique.slice(0, LIMITS.needs_you), more: Math.max(0, unique.length - LIMITS.needs_you) };
}
