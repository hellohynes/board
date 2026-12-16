// People: humans who need something from the user, one row per person, at most six, at most two marked "no reply needed".
// Sources: Slack items addressed to the user that are still unanswered, review requests and comments on the user's PRs,
// and mentions in Linear, Jira, Drive and Confluence. Bots never appear. Drafts are template text only; nothing is sent.
import { rowId, firstName, isBotName, normName, LIMITS, ms, cap } from '../util.mjs';
import { plainTitle, firstSentence, joinNames, quoteText } from '../language.mjs';
import { deepLink } from '../deeplink.mjs';
import { rowFreshness } from '../freshness.mjs';

const repoShort = repo => String(repo || '').split('/').pop();
const draft = (name, what) => `Thanks ${firstName(name)}, ${what}`;
const hasQuestion = t => /\?/.test(String(t || ''));
// "chat page PR": where on GitHub, in the user's name for the work, else the PR's own title in plain words.
const prPlace = (topic, title) => `${topic ? topic.name : plainTitle(title, 36)} PR`;

// One candidate per thing a person sent; rows merge them per person afterwards.
// `where` is the place as the sentence says it ("a Dialpad Slack DM"), `system` the short label used when one person wrote in two places,
// `detailWhere` the place as the click-through list says it (it may name the PR). `refs` are the small ids.
function slackWhere(s) { const ws = s.workspace ? `${s.workspace} ` : ''; return !s.channel || s.channel === 'DM' ? `a ${ws}Slack DM` : `${ws}Slack ${s.channel}`; }
const words = t => !!String(t || '').replace(/<!--[\s\S]*?-->/g, '').replace(/[\s`*_>#-]+/g, '');
function candidates(ctx, skipPrs) {
  const out = [];
  const gh = ctx.data('github'), slack = ctx.data('slack');
  for (const s of slack.items || []) {
    if (!s || !s.addressedToMe || s.iReplied || s.iReacted || s.fromIsBot || isBotName(s.fromName) || !words(s.text)) continue;
    const question = s.isQuestion !== false && (s.isQuestion || hasQuestion(s.text));
    out.push({
      org: s.org || null, name: s.fromName, avatar: s.fromAvatar || null, at: ms(s.ts) || 0, system: 'slack', label: 'Slack', where: slackWhere(s), detailWhere: slackWhere(s), place: !s.channel || s.channel === 'DM' ? 'DM' : s.channel,
      verb: question ? 'asks' : 'says', quote: s.text, url: s.permalink || null, refs: [], noReply: !question, topic: ctx.topic({ text: s.text }),
      rule: `Slack ${s.kind || 'message'} addressed to you with no reply or reaction from you${question ? '' : ', and it asks nothing'}`,
      draft: question ? draft(s.fromName, "I'll look at this and get back to you today.") : null,
    });
  }
  for (const r of gh.reviewRequests || []) {
    // A request that named a team is not addressed to the user; a PR that has since merged or closed needs no review.
    if (!r || r.viaTeam || isBotName(r.requestedBy) || ctx.isAgent(r.requestedBy) || ctx.prIsDone(r.repo, r.number)) continue;
    out.push({
      org: r.org || null, name: ctx.personName(r.requestedBy), avatar: null, at: ms(r.requestedAt) || 0, system: 'github', label: 'GitHub', where: 'GitHub', detailWhere: 'GitHub review request', place: prPlace(ctx.prTopic(r.repo, r.number, r.title), r.title), verb: 'asked for your review of', quote: r.title, url: r.url || null,
      refs: [{ label: `${repoShort(r.repo)}#${r.number}`, url: r.url || null }], noReply: false, topic: ctx.prTopic(r.repo, r.number, r.title), rule: 'Review requested from you on GitHub', draft: null,
    });
  }
  for (const c of gh.myPrComments || []) {
    if (!c || c.authorIsBot || isBotName(c.author) || ctx.isAgent(c.author) || skipPrs.has(`${c.repo}#${c.number}`.toLowerCase()) || ctx.prIsDone(c.repo, c.number) || !words(c.text)) continue;
    const name = ctx.personName(c.author);
    out.push({
      org: c.org || null, name, avatar: null, at: ms(c.createdAt) || 0, system: 'github', label: 'GitHub', where: 'GitHub', detailWhere: `GitHub, on "${plainTitle(c.prTitle, 60)}"`, place: prPlace(ctx.prTopic(c.repo, c.number, c.prTitle), c.prTitle), verb: hasQuestion(c.text) ? 'asks' : 'says', quote: c.text, url: c.url || null,
      refs: [{ label: `${repoShort(c.repo)}#${c.number}`, url: null }], noReply: false, topic: ctx.prTopic(c.repo, c.number, c.prTitle),
      rule: 'Comment from a person on your PR in the last 7 days', draft: draft(name, "I'll take a look and follow up here."),
    });
  }
  const mentions = [['linear', 'Linear', ctx.data('linear').mentions, m => m.id, 'ada'], ['jira', 'Jira', ctx.data('jira').mentions, m => m.key, 'dialpad'],
    ['drive', 'Drive', ctx.data('drive').mentions, null, 'dialpad'], ['confluence', 'Confluence', ctx.data('confluence').mentions, null, 'dialpad']];
  for (const [system, label, list, ticket, org] of mentions) {
    for (const m of list || []) {
      if (!m || isBotName(m.by) || !words(m.text)) continue;
      const q = hasQuestion(m.text);
      out.push({
        org: m.org || org, name: m.by, avatar: m.byAvatar || null, at: ms(m.createdAt) || 0, system, label, where: label, detailWhere: ticket ? label : `${label}, in "${plainTitle(m.title, 50)}"`, place: ticket ? '' : plainTitle(m.title, 40), verb: q ? 'asks' : 'says', quote: m.text, url: m.url || null,
        refs: ticket && ticket(m) ? [{ label: ticket(m), url: null }] : [], noReply: false, topic: ctx.topic({ text: `${ticket ? ticket(m) : ''} ${m.title || ''} ${m.text || ''}` }),
        rule: `Comment or mention addressed to you in ${label} in the last 14 days`, draft: q ? draft(m.by, "I'll look at this and reply here.") : null,
      });
    }
  }
  return out;
}

// `read`: { rowId: ms } the rows the user marked as read, each with the time of the newest message he had seen. A marked row stays out
// until something newer arrives from that person; the row's id and its newest message time are the whole key.
export function people(ctx, { skipPrs = new Set(), slackTeams = {}, read = {}, health = [] } = {}) {
  const byPerson = new Map();
  for (const c of candidates(ctx, skipPrs)) { const k = normName(c.name); if (!byPerson.has(k)) byPerson.set(k, []); byPerson.get(k).push(c); }
  const rows = [];
  for (const [k, list] of byPerson) {
    list.sort((a, b) => b.at - a.at);
    const top = list[0], noReply = list.every(x => x.noReply);
    const topic = (list.find(x => x.topic) || {}).topic;
    // One person in two places (GitHub and Slack) is one row that says so; the sentence carries the place, the page adds nothing before it.
    const systems = [...new Map(list.map(x => [x.system, x.label])).values()];
    const where = systems.length > 1 ? joinNames(systems) : top.where;
    const more = list.length > 1 ? `, and ${list.length - 1} more from them` : '';
    const about = topic ? ` about ${topic.name}` : '';
    const said = firstSentence(top.quote, 110); // quoted whole, or not at all: the main line is never cut mid-sentence
    // The sentence under the name: the page shows the name and the place (source and where) on the line above it, so neither is repeated here.
    const lead = top.verb === 'asked for your review of' ? `Asked for your review of "${plainTitle(top.quote, 70)}"`
      : said ? `${cap(top.verb)}${about}: "${said}"` : topic ? `${cap(top.verb)}${about}` : top.verb === 'asks' ? 'Has a question for you' : 'Wrote to you';
    const appLink = deepLink(top.url, { slackTeams });
    const place = `${top.label}${top.place ? ` · ${top.place}` : ''}`;
    const id = rowId('person', k);
    if (Object.hasOwn(read, id) && top.at <= read[id]) continue;
    // What the person wrote, whole, for the page to show under their name (a review request has no message: it says what was asked).
    const message = top.verb === 'asked for your review of' ? lead : quoteText(top.quote);
    // How fresh the sources behind this row are: the worst state and the oldest check among them. A row is never dropped for being unchecked.
    const fresh = rowFreshness(health, list.map(x => x.system));
    rows.push({
      at: top.at, noReply,
      row: {
        id, org: top.org, subject: top.name, rest: `${lead}${more}.`, message, latestAt: top.at ? new Date(top.at).toISOString() : null,
        href: top.url, ...(fresh ? { fresh } : {}), ...(appLink ? { appHref: appLink } : {}), refs: top.refs, mine: false,
        // The click-through carries what they wrote, whole (newest first), so nobody has to open the source to learn what is being asked.
        detail: { summary: `${top.name} in ${where}`, items: list.slice(0, 4).map(x => { const quote = quoteText(x.quote); return { text: `${x.detailWhere}: ${quote}`, url: x.url, kind: 'thread', who: x.name, where: x.detailWhere, at: x.at ? new Date(x.at).toISOString() : null, quote }; }) },
        sources: list.slice(0, 4).map(x => ({ system: x.system, link: x.url, rule: x.rule })),
        action: top.draft && !noReply ? { kind: 'draft_reply', label: 'Draft reply', draft: top.draft } : { kind: 'open', label: 'Open', draft: null },
        person: { name: top.name, avatar: (list.find(x => x.avatar) || {}).avatar || null, where: place, source: top.label, noReplyNeeded: noReply },
      },
    });
  }
  // Questions first (newest first), then the no-reply notes, capped at two; six rows in all.
  rows.sort((a, b) => (a.noReply - b.noReply) || (b.at - a.at) || String(a.row.id).localeCompare(String(b.row.id)));
  const out = [];
  let quiet = 0;
  for (const r of rows) {
    if (r.noReply) { if (quiet >= LIMITS.noReplyNeeded) continue; quiet += 1; }
    out.push(r.row);
  }
  return { rows: out.slice(0, LIMITS.people), more: Math.max(0, out.length - LIMITS.people) };
}
