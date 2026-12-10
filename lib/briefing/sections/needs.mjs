// Needs you: what waits on the user, at most five rows. Human review threads on the user's PRs first (a person is waiting),
// then the board's own queue in its rank order: open decision cards, review items, task cards assigned to the user.
import { rowId, clip, plural, firstName, isBotName, numberWord, LIMITS, ms, uniq } from '../util.mjs';
import { plainTitle, slugPhrase, joinNames, firstSentence, deadlineIn } from '../language.mjs';

const repoShort = repo => String(repo || '').split('/').pop();
const DAY = 864e5;

const draftFor = name => `Thanks ${firstName(name)}, I'm looking at this now. I'll reply here with what I change.`;

const ageDays = (ctx, at) => (ms(at) ? Math.floor((ctx.now.getTime() - ms(at)) / DAY) : 0);

function githubRows(ctx) {
  const threads = (ctx.data('github').reviewThreads || []).filter(t => t && !t.isResolved && !t.authorIsBot && !isBotName(t.author) && !ctx.isAgent(t.author));
  const byPr = new Map();
  for (const t of threads) { const k = `${t.repo}#${t.number}`; if (!byPr.has(k)) byPr.set(k, []); byPr.get(k).push(t); }
  const rows = [];
  for (const [key, list] of byPr) {
    list.sort((a, b) => (ms(a.createdAt) || 0) - (ms(b.createdAt) || 0));
    const first = list[0], names = uniq(list.map(t => ctx.personName(t.author)));
    const topic = ctx.prTopic(first.repo, first.number, first.title);
    const waited = ageDays(ctx, first.createdAt);
    rows.push({
      since: ms(first.createdAt) || 0, prKey: key.toLowerCase(),
      row: {
        id: rowId('github', `thread:${key}`), org: first.org || (topic && topic.org) || null, subject: ctx.subjectFor(topic, first.title),
        rest: ` has ${plural(list.length, 'unresolved review comment')} from ${joinNames(names)}${waited >= 2 ? `, the oldest waiting ${waited} days` : ''}`,
        _tell: ` on ${plainTitle(first.title, 50)}`,
        href: first.threadUrl || first.url || null, refs: [{ label: `${repoShort(first.repo)}#${first.number}`, url: first.url || null }], mine: true,
        detail: { summary: `${plainTitle(first.title, 90)}: ${plural(list.length, 'review comment')} waiting for your reply.`, items: list.map(t => ({ text: `${ctx.personName(t.author)}${t.path ? ` on ${t.path}` : ''}: ${clip(t.text, 160)}`, url: t.threadUrl || t.url || null, kind: 'thread' })) },
        sources: [{ system: 'github', link: first.threadUrl || first.url || null, rule: 'Unresolved review thread from a human reviewer on your open PR' }],
        action: { kind: 'draft_reply', label: 'Draft reply', draft: draftFor(names[0]) },
      },
    });
  }
  return rows.sort((a, b) => a.since - b.since);
}

const recommendation = item => { const o = (item.options || []).find(x => x.id === item.recommended); return o ? ` Recommended: ${o.label}.` : ''; };
const streamTopic = (ctx, streamId) => { const s = streamId && ctx.streams.get(streamId); return s ? ctx.topic({ text: s.name }) : null; };

// What a card is about, in the user's words: the card id's slug ("chat-organization"), else its title without ids.
const cardTopicOf = card => (String(card.id).includes('/') ? slugPhrase(card.id) : plainTitle(String(card.title).split(/:\s/)[0], 50));
const WORD_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
// How many questions the card asks: the open required ones, else what is left of the total, else what the title says ("answer five questions").
function questionsOf(card, dec, qrow) {
  const open = dec && Array.isArray(dec.open) ? dec.open.length : 0;
  if (open) return open;
  if (Number(qrow.requiredQuestions) > 0) return Number(qrow.requiredQuestions);
  if (dec && Number(dec.total) > Number(dec.decided || 0)) return Number(dec.total) - Number(dec.decided || 0);
  const m = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+questions?\b/i.exec(card.title || '');
  return m ? (WORD_NUMBERS[m[1].toLowerCase()] || Number(m[1])) : 0;
}
const lowerStart = t => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);

function cardRow(ctx, card, qrow) {
  const topic = ctx.topic({ cardId: card.id }) || streamTopic(ctx, card.stream);
  const dec = card.decision || null;
  const open = dec && Array.isArray(dec.open) ? dec.open : null;
  const q = questionsOf(card, dec, qrow);
  const about = cardTopicOf(card);
  const waited = qrow.waitingSince ? Math.floor((ctx.now.getTime() - ms(qrow.waitingSince)) / DAY) : 0;
  const stream = topic && ctx.streams.get(topic.streamId);
  // Why now: what the card says it needs, how long it has waited, and a date the effort is working toward.
  const need = q > 0 ? firstSentence(card.need || '', 100) : null;
  const why = [need && lowerStart(need), waited >= 1 ? `waiting ${plural(waited, 'day')}` : 'new today', stream && deadlineIn(stream.next, ctx.today) ? `since ${deadlineIn(stream.next, ctx.today)}` : ''].filter(Boolean).join(', ');
  let what, rule, sep = ': ';
  const asks = q === 1 ? 'the question' : `the ${numberWord(q)} questions`;
  if (q > 0) { what = ` needs you to answer ${asks} on ${about}`; rule = open && open.length ? `Open decision card with ${plural(open.length, 'required question')} still unanswered` : 'Decision card that asks you to try something and answer its questions'; }
  else if (qrow.review) { what = ` needs you to review ${about}`; rule = 'Review card: it asks you to look at something'; }
  else if (qrow.mine) { what = ` has a task for you: ${plainTitle(card.title, 70)}`; sep = ', '; rule = 'Task card assigned to you'; }
  else { what = ` is waiting on you for ${about}`; rule = 'Card whose drawer says it waits on you for a counted ask'; }
  const href = ctx.cardHref(card.id);
  const items = dec && open ? (dec.items || []).filter(i => open.includes(i.id)).slice(0, 6).map(i => ({ text: `${clip(i.title || i.question, 90)}.${recommendation(i)}`, url: href, kind: 'question' })) : [];
  const org = (topic && topic.org) || (card.route && ['ada', 'dialpad'].includes(card.route.owner) ? card.route.owner : null);
  return {
    id: rowId('board', `card:${card.id}`), org, subject: ctx.subjectFor(topic, card.title, 50),
    rest: `${what}${sep}${why}`, href, refs: card.ref ? [{ label: card.ref, url: null }] : [], mine: true,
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
  const authors = uniq((p.threads || []).filter(t => !ctx.isAgent(t.author)).map(t => ctx.personName(t.author)));
  if ((p.threads || []).length && !authors.length) return null; // only the user's own agent commented
  const count = p.count || (p.threads || []).length || 1;
  return {
    id: rowId('board', `item:${it.sourceId}`), org: (topic && topic.org) || null, subject: ctx.subjectFor(topic, it.title, 50),
    rest: ` has ${plural(count, 'review comment')}${authors.length ? ` from ${joinNames(authors)}` : ''} waiting for your reply`,
    _tell: ` on ${plainTitle(it.title, 50)}`,
    href: p.url || null, refs: p.pr ? [{ label: `#${p.pr}`, url: p.url || null }] : [], mine: true,
    detail: { summary: plainTitle(it.title, 90), items: (p.threads || []).filter(t => !ctx.isAgent(t.author)).map(t => ({ text: `${ctx.personName(t.author)}: ${clip(t.text, 160)}`, url: p.url || null, kind: 'thread' })) },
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
  // Two rows on one effort must say which is which: a PR row names its PR when its subject is shared.
  const count = new Map();
  for (const r of unique) count.set(r.subject, (count.get(r.subject) || 0) + 1);
  for (const r of unique) { if (r._tell && count.get(r.subject) > 1) r.rest += r._tell; delete r._tell; }
  return { rows: unique.slice(0, LIMITS.needs_you), more: Math.max(0, unique.length - LIMITS.needs_you) };
}
