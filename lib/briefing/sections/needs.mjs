// Needs you: what waits on the user, one row per effort per kind, at most five rows.
// Kinds: decisions (the open required questions of an effort's current decision cards, summed), review comments (the open human
// threads on the user's PRs, summed), then the smaller asks: something to try, a task, a card that says it waits.
// Order: the effort with the nearest real deadline first; then decisions before review comments before the rest; then the board's
// own queue rank (the oldest wait for comments, which have none).
import { rowId, clip, plural, firstName, isBotName, LIMITS, ms, uniq, cap, dayLabel } from '../util.mjs';
import { plainTitle, slugPhrase } from '../language.mjs';
import { effortDeadline } from '../deadlines.mjs';
import { openQuestions } from '../../questions.mjs';
import { supersededMap } from '../../supersede.mjs';

const repoShort = repo => String(repo || '').split('/').pop();
const DAY = 864e5;
const draftFor = name => `Thanks ${firstName(name)}, I'm looking at this now. I'll reply here with what I change.`;
const ageDays = (ctx, at) => (ms(at) ? Math.floor((ctx.now.getTime() - ms(at)) / DAY) : 0);
const streamTopic = (ctx, streamId) => { const s = streamId && ctx.streams.get(streamId); return s ? ctx.topic({ text: s.name }) : null; };
const words = text => String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 4);

// What a card is about, in the user's words: the card id's slug ("chat-organization"), else its title without ids.
const cardTopicOf = card => (String(card.id).includes('/') ? slugPhrase(card.id) : plainTitle(String(card.title).split(/:\s/)[0], 50));

// The text that says what an effort is waiting for before it can go on: its next step and its running lines.
const effortText = (ctx, topic) => { const s = topic && ctx.streams.get(topic.streamId); return s ? `${s.next || ''} ${[].concat(s.now || []).join(' ')}` : ''; };
// What an effort is working toward, as a clause that follows a sentence: " before the tickets are written" when the effort's own text says tickets
// follow the decisions (`tickets`), else ", since GA is Monday" when it has a deadline, else nothing.
function whyOf(ctx, topic, { tickets = false } = {}) {
  if (tickets && /\bbefore (?:the )?tickets\b|\btickets? (?:are|get|can be) (?:written|filed|created)\b/i.test(effortText(ctx, topic))) return ' before the tickets are written';
  const d = topic && effortDeadline(ctx, topic.id);
  if (!d) return '';
  return `, since ${d.word ? `${d.word} is ${dayLabel(d.date, ctx.today)}` : `${d.name} is due ${dayLabel(d.date, ctx.today)}`}`;
}

// A branch item has no PR title: its branch says what the PR is about ("chore/NO-JIRA-resizable-storage-restore" -> "resizable storage restore").
const branchPhrase = branch => String(branch || '').split('/').pop().replace(/^(?:NO-JIRA|[A-Z][A-Z0-9]{1,9}-\d+)-?/, '').replace(/[-_]+/g, ' ').trim();

// ---- review comments: one entry per PR, then one group per effort ----
function prEntries(ctx) {
  const threads = (ctx.data('github').reviewThreads || []).filter(t => t && !t.isResolved && !t.authorIsBot && !isBotName(t.author) && !ctx.isAgent(t.author));
  const byPr = new Map();
  for (const t of threads) { const k = `${t.repo}#${t.number}`; if (!byPr.has(k)) byPr.set(k, []); byPr.get(k).push(t); }
  const out = [];
  for (const [key, list] of byPr) {
    list.sort((a, b) => (ms(a.createdAt) || 0) - (ms(b.createdAt) || 0));
    const first = list[0], names = uniq(list.map(t => ctx.personName(t.author)));
    out.push({
      prKey: key.toLowerCase(), system: 'github', org: first.org || null, topic: ctx.prTopic(first.repo, first.number, first.title), name: plainTitle(first.title, 50) || 'a pull request', n: list.length, names,
      since: ms(first.createdAt) || 0, waited: ageDays(ctx, first.createdAt), href: first.threadUrl || first.url || null, rank: null,
      ref: { label: `${repoShort(first.repo)}#${first.number}`, url: first.url || null },
      items: list.map(t => ({ text: `${ctx.personName(t.author)}${t.path ? ` on ${t.path}` : ''}: ${clip(t.text, 160)}`, url: t.threadUrl || t.url || null, kind: 'thread' })),
      draft: draftFor(names[0]),
      source: { system: 'github', link: first.threadUrl || first.url || null, rule: 'Unresolved review thread from a human reviewer on your open PR' },
    });
  }
  const covered = new Set(out.map(e => e.prKey));
  const items = new Map((ctx.state.items || []).map(i => [i.sourceId, i]));
  for (const q of ctx.state.queue || []) {
    if (q.kind !== 'branch') continue;
    const it = items.get(q.sourceId), p = it && it.payload;
    if (!it || !p || p.kind !== 'threads' || ctx.personal.has(it.streamId)) continue;
    const m = p.url && /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/i.exec(p.url);
    if (m && covered.has(`${m[1]}#${m[2]}`.toLowerCase())) continue; // the GitHub entry already covers this PR
    const threads = (p.threads || []).filter(t => !ctx.isAgent(t.author));
    const names = uniq(threads.map(t => ctx.personName(t.author)));
    if ((p.threads || []).length && !names.length) continue; // only the user's own agent commented
    const topic = ctx.topic({ pr: p.url }) || streamTopic(ctx, it.streamId) || ctx.topic({ text: it.title });
    out.push({
      prKey: m ? `${m[1]}#${m[2]}`.toLowerCase() : `item:${it.sourceId}`, system: 'board', org: (topic && topic.org) || null, topic, name: branchPhrase(p.branch) || 'a pull request', n: p.count || (p.threads || []).length || 1, names,
      since: ms(q.waitingSince) || 0, waited: ageDays(ctx, q.waitingSince), href: p.url || null, rank: q.rank,
      ref: p.pr ? { label: `#${p.pr}`, url: p.url || null } : null,
      items: threads.map(t => ({ text: `${ctx.personName(t.author)}: ${clip(t.text, 160)}`, url: p.url || null, kind: 'thread' })),
      draft: (threads.find(t => t.suggested) || {}).suggested || null,
      source: { system: 'board', link: p.url || null, rule: 'Board queue item: review threads on your PR waiting for an answer' },
      sourceId: it.sourceId,
    });
  }
  return out;
}

function commentGroups(ctx) {
  const by = new Map();
  for (const e of prEntries(ctx)) {
    const key = e.topic ? `topic:${e.topic.id}` : `pr:${e.prKey}`;
    if (!by.has(key)) by.set(key, { key, kind: 'comments', topic: e.topic || null, entries: [] });
    by.get(key).entries.push(e);
  }
  const groups = [];
  for (const g of by.values()) {
    g.entries.sort((a, b) => a.since - b.since);
    const [first] = g.entries, n = g.entries.reduce((s, e) => s + e.n, 0), prs = g.entries.length;
    const prName = first.name;
    const draftEntry = g.entries.find(e => e.draft);
    const drafted = draftEntry ? ' I drafted replies for you to check.' : '';
    const subject = g.topic ? g.topic.name : prName;
    const on = g.topic ? ` on ${prs > 1 ? `${prs} PRs` : prName}` : '';
    const waited = Math.max(...g.entries.map(e => e.waited));
    Object.assign(g, {
      subject, org: first.org || (g.topic && g.topic.org) || null, since: first.since, rank: Math.min(...g.entries.map(e => (e.rank == null ? Infinity : e.rank))),
      id: rowId(first.system === 'github' ? 'github' : 'board', g.topic ? `comments:${g.topic.id}` : `thread:${first.prKey}`), count: plural(n, 'review comment'),
      rest: `: ${plural(n, 'review comment')}${on}${waited >= 2 ? `, the oldest waiting ${waited} days` : ''}.${drafted}`,
      href: first.href, refs: g.entries.filter(e => e.ref).map(e => e.ref).slice(0, 3), mine: true,
      detail: { summary: `${plural(n, 'review comment')} waiting for your reply${prs > 1 ? ` on ${prs} PRs` : ` on ${prName}`}.`, items: g.entries.flatMap(e => (prs > 1 ? e.items.map(i => ({ ...i, text: `${e.name}: ${i.text}` })) : e.items)).slice(0, 12) },
      sources: uniq(g.entries.map(e => e.source.system)).map(s => g.entries.find(e => e.source.system === s).source),
      action: draftEntry ? { kind: 'draft_reply', label: 'Draft reply', draft: draftEntry.draft } : { kind: 'open', label: 'Open', draft: null },
      bullet: { text: `${cap(subject)}: ${plural(n, 'review comment')} to answer${prs > 1 ? '' : ` on ${prName}`}`, url: first.href },
      order: 1,
    });
    groups.push(g);
  }
  return groups;
}

// ---- board cards ----
// The option's own words without its list number or a trailing "(recommended)": "1. Keep them apart (recommended)" -> "Keep them apart".
const plainLabel = label => String(label || '').replace(/^\d+\.\s+/, '').replace(/\s*\(recommended\)\s*$/i, '').trim();
const questionText = item => { const t = clip(String(item.title || item.question || '').replace(/^\d+\.\s+/, ''), 90); return /[.?!]$/.test(t) ? t : `${t}.`; };
const recommendation = item => { const o = (item.options || []).find(x => x.id === item.recommended); return o ? ` Recommended: ${plainLabel(o.label)}.` : ''; };
const hasRecommendation = item => !!item && !!(item.options || []).find(x => x.id === item.recommended);

// The required questions still open on a card, as ids. The board's own list wins (a card whose answers are sent has none); a
// card the board has not sorted yet falls back to the queue's count, then to the decision itself.
function openIds(card, qrow) {
  const dec = card.decision;
  if (!dec) return [];
  if (Array.isArray(dec.open)) return dec.open;
  if (Number(qrow.requiredQuestions) > 0) return (dec.questionIds || (dec.items || []).map(i => i.id)).slice(0, Number(qrow.requiredQuestions));
  return openQuestions(dec).required;
}

const supersededOf = ctx => supersededMap(ctx.cards.map(c => ({ id: c.id, stream: c.stream, title: c.title, at: (c.decision && c.decision.updatedAt) || c.updatedAt, archived: !!c.archived, done: c.col === 'done' })));

function cardGroups(ctx) {
  const sup = supersededOf(ctx), by = new Map();
  for (const q of ctx.state.queue || []) {
    if (q.kind !== 'card') continue;
    const card = ctx.cardsById.get(q.cardId);
    if (!card || q.later || card.archived || card.stale || card.pausedAt || card.col === 'hold' || sup.has(card.id)) continue;
    const qrow = { ...(ctx.cardRows.get(q.cardId) || {}), ...q };
    const topic = ctx.topic({ cardId: card.id }) || streamTopic(ctx, card.stream);
    const ids = openIds(card, qrow);
    const cls = ids.length || qrow.review ? 'work' : qrow.mine ? 'task' : 'wait';
    // A decision card is about its own piece of work ("chat organization") unless that is only the effort's name again or a list of PR numbers.
    const slug = /^decision:/.test(card.id) && card.id.includes('/') ? slugPhrase(card.id) : null;
    const own = slug && !/\d{3,}/.test(slug) && !(topic && words(slug).some(w => words(topic.name).includes(w)));
    const subject = cls === 'work' ? (own ? slug : topic ? topic.name : cardTopicOf(card)) : topic ? topic.name : cardTopicOf(card);
    const key = `${topic ? topic.id : 'none'}|${subject}|${cls}`;
    if (!by.has(key)) by.set(key, { key, kind: cls, topic, subject, cards: [] });
    by.get(key).cards.push({ card, qrow, ids });
  }
  return [...by.values()].map(g => finishCardGroup(ctx, g));
}

function finishCardGroup(ctx, g) {
  g.cards.sort((a, b) => (a.qrow.rank - b.qrow.rank) || String(a.card.id).localeCompare(String(b.card.id)));
  const first = g.cards[0], topic = g.topic;
  const href = ctx.cardHref(first.card.id);
  const rank = Math.min(...g.cards.map(c => (c.qrow.rank == null ? Infinity : c.qrow.rank)));
  const since = Math.min(...g.cards.map(c => ms(c.qrow.waitingSince) || Infinity));
  const waited = Number.isFinite(since) ? Math.floor((ctx.now.getTime() - since) / DAY) : 0;
  const why = whyOf(ctx, topic), whyDecisions = whyOf(ctx, topic, { tickets: true });
  const org = (topic && topic.org) || (first.card.route && ['ada', 'dialpad'].includes(first.card.route.owner) ? first.card.route.owner : null);
  const base = { id: rowId('board', `group:${g.key}`), org, subject: g.subject, since: Number.isFinite(since) ? since : 0, rank, href, refs: g.cards.length === 1 && first.card.ref ? [{ label: first.card.ref, url: null }] : [], mine: true, action: { kind: 'open', label: 'Open', draft: null } };
  if (g.kind === 'work') {
    const n = g.cards.reduce((s, c) => s + c.ids.length, 0), tries = g.cards.filter(c => !c.ids.length).length;
    const questions = g.cards.flatMap(c => c.ids.map(id => ({ item: (c.card.decision.items || []).find(i => i.id === id), url: ctx.cardHref(c.card.id) }))).filter(x => x.item);
    const all = n > 0 && questions.length === n && questions.every(x => hasRecommendation(x.item));
    const rec = all ? (n === 1 ? ' It has a recommendation.' : ' All have a recommendation.') : '';
    const lead = n && tries ? ` is ready to try, then ${plural(n, 'decision')}` : n ? ` needs ${plural(n, 'decision')}` : ' is ready for you to try';
    const sentence = `${lead}${n ? whyDecisions : why}.${rec}`;
    const rule = n ? `Open decision cards on ${g.subject} with ${plural(n, 'required question')} still unanswered, summed over the effort's current cards` : 'Review card: it asks you to look at something';
    const items = n ? questions.slice(0, 6).map(({ item, url }) => ({ text: `${questionText(item)}${recommendation(item)}`, url, kind: 'question' }))
      : g.cards.slice(0, 6).map(c => ({ text: clip(c.card.title, 110), url: ctx.cardHref(c.card.id), kind: 'question' }));
    const bulletWhy = n ? whyDecisions : '';
    return { ...base, kind: n ? 'decisions' : 'try', count: n ? plural(n, 'decision') : 'ready to try', topic, rest: sentence,
      detail: { summary: first.card.title, items }, sources: [{ system: 'board', link: href, rule }],
      bullet: { text: n ? `${cap(g.subject)}: your ${plural(n, 'decision')}${bulletWhy}` : `${cap(g.subject)}: ready to try`, url: href }, order: n ? 0 : 2 };
  }
  const title = plainTitle(first.card.title, 70);
  const days = waited >= 1 ? `waiting ${plural(waited, 'day')}` : 'new today';
  if (g.kind === 'task') {
    const lead = g.cards.length === 1 ? ` has a task for you: ${title}` : ` has ${g.cards.length} tasks for you, starting with ${title}`;
    return { ...base, kind: 'task', count: plural(g.cards.length, 'task'), topic, rest: `${lead}, ${days}${why}.`, detail: { summary: first.card.title, items: g.cards.slice(0, 6).map(c => ({ text: clip(c.card.title, 110), url: ctx.cardHref(c.card.id), kind: 'question' })) },
      sources: [{ system: 'board', link: href, rule: 'Task card assigned to you' }], bullet: { text: `${cap(g.subject)}: ${title}`, url: href }, order: 2 };
  }
  const about = cardTopicOf(first.card);
  return { ...base, kind: 'wait', count: days, topic, rest: ` is waiting on you for ${g.cards.length === 1 ? about : `${g.cards.length} things, starting with ${about}`}, ${days}${why}.`,
    detail: { summary: first.card.title, items: g.cards.slice(0, 6).map(c => ({ text: clip(c.card.title, 110), url: ctx.cardHref(c.card.id), kind: 'question' })) },
    sources: [{ system: 'board', link: href, rule: 'Card whose drawer says it waits on you for a counted ask' }], bullet: null, order: 2 };
}

const cache = new WeakMap();
// Every group that needs the user, ranked, before the cap. The schedule reads the same groups for a meeting's bullets.
export function needsGroups(ctx) {
  if (cache.has(ctx)) return cache.get(ctx);
  const groups = [...commentGroups(ctx), ...cardGroups(ctx)];
  const due = g => { const d = g.topic && effortDeadline(ctx, g.topic.id); return d ? d.date : '9999-12-31'; };
  groups.sort((a, b) => due(a).localeCompare(due(b)) || (a.order - b.order) || ((a.rank === Infinity ? 1e9 : a.rank) - (b.rank === Infinity ? 1e9 : b.rank)) || (a.since - b.since) || String(a.id).localeCompare(String(b.id)));
  const seen = new Set(), ranked = groups.filter(g => (seen.has(g.id) ? false : seen.add(g.id)));
  cache.set(ctx, ranked);
  return ranked;
}

export function needsYou(ctx) {
  const ranked = needsGroups(ctx);
  const rows = ranked.slice(0, LIMITS.needs_you).map(g => ({ id: g.id, org: g.org, subject: g.subject, rest: g.rest, count: g.count, href: g.href, refs: g.refs, mine: g.mine, detail: g.detail, sources: g.sources, action: g.action }));
  // Which effort each row (and each one the cap left out) belongs to: the headline counts them.
  return { rows, more: Math.max(0, ranked.length - rows.length), efforts: ranked.map(g => (g.topic ? g.topic.id : null)) };
}
