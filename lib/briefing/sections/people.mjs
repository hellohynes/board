// People: humans who need something from the user, one row per person, at most six, at most two marked "no reply needed".
// Sources: Slack items addressed to the user that are still unanswered, review requests and comments on the user's PRs,
// and mentions in Linear, Jira, Drive and Confluence. Bots never appear. Drafts are template text only; nothing is sent.
import { rowId, clip, firstName, isBotName, normName, LIMITS, ms } from '../util.mjs';

const repoShort = repo => String(repo || '').split('/').pop();
const draft = (name, what) => `Thanks ${firstName(name)}, ${what}`;
const hasQuestion = t => /\?/.test(String(t || ''));

// One candidate per thing a person sent; rows merge them per person afterwards.
// `verb` is how the row reads after the name; `where` is the place, `refs` the small ids.
function candidates(ctx, skipPrs) {
  const out = [];
  const gh = ctx.data('github'), slack = ctx.data('slack');
  for (const s of slack.items || []) {
    if (!s || !s.addressedToMe || s.iReplied || s.iReacted || s.fromIsBot || isBotName(s.fromName)) continue;
    const question = s.isQuestion !== false && (s.isQuestion || hasQuestion(s.text));
    out.push({
      org: s.org || null, name: s.fromName, avatar: s.fromAvatar || null, at: ms(s.ts) || 0, system: 'slack', where: `${s.workspace ? s.workspace + ' ' : ''}Slack ${s.channel || ''}`.trim(),
      verb: question ? 'asks' : 'says', quote: s.text, url: s.permalink || null, refs: [], noReply: !question, topic: ctx.topic({ text: s.text }),
      rule: `Slack ${s.kind || 'message'} addressed to you with no reply or reaction from you${question ? '' : ', and it asks nothing'}`,
      draft: question ? draft(s.fromName, "I'll look at this and get back to you today.") : null,
    });
  }
  for (const r of gh.reviewRequests || []) {
    if (!r || isBotName(r.requestedBy)) continue;
    out.push({
      org: r.org || null, name: r.requestedBy, avatar: null, at: ms(r.requestedAt) || 0, system: 'github', where: 'GitHub', verb: 'asked for your review of', quote: r.title, url: r.url || null,
      refs: [{ label: `${repoShort(r.repo)}#${r.number}`, url: r.url || null }], noReply: false, topic: ctx.prTopic(r.repo, r.number, r.title), rule: 'Review requested from you on GitHub', draft: null,
    });
  }
  for (const c of gh.myPrComments || []) {
    if (!c || c.authorIsBot || isBotName(c.author) || skipPrs.has(`${c.repo}#${c.number}`.toLowerCase())) continue;
    out.push({
      org: c.org || null, name: c.author, avatar: null, at: ms(c.createdAt) || 0, system: 'github', where: `GitHub, on "${clip(c.prTitle, 50)}"`, verb: hasQuestion(c.text) ? 'asks' : 'says', quote: c.text, url: c.url || null,
      refs: [{ label: `${repoShort(c.repo)}#${c.number}`, url: null }], noReply: false, topic: ctx.prTopic(c.repo, c.number, c.prTitle),
      rule: 'Comment from a person on your PR in the last 7 days', draft: draft(c.author, "I'll take a look and follow up here."),
    });
  }
  const mentions = [['linear', 'Linear', ctx.data('linear').mentions, m => m.id, 'ada'], ['jira', 'Jira', ctx.data('jira').mentions, m => m.key, 'dialpad'],
    ['drive', 'Drive', ctx.data('drive').mentions, null, 'dialpad'], ['confluence', 'Confluence', ctx.data('confluence').mentions, null, 'dialpad']];
  for (const [system, label, list, ticket, org] of mentions) {
    for (const m of list || []) {
      if (!m || isBotName(m.by)) continue;
      const q = hasQuestion(m.text);
      out.push({
        org: m.org || org, name: m.by, avatar: m.byAvatar || null, at: ms(m.createdAt) || 0, system, where: ticket ? label : `${label}, in "${clip(m.title, 50)}"`, verb: q ? 'asks' : 'says', quote: m.text, url: m.url || null,
        refs: ticket && ticket(m) ? [{ label: ticket(m), url: null }] : [], noReply: false, topic: ctx.topic({ text: `${ticket ? ticket(m) : ''} ${m.title || ''} ${m.text || ''}` }),
        rule: `Comment or mention addressed to you in ${label} in the last 14 days`, draft: q ? draft(m.by, "I'll look at this and reply here.") : null,
      });
    }
  }
  return out;
}

export function people(ctx, { skipPrs = new Set() } = {}) {
  const byPerson = new Map();
  for (const c of candidates(ctx, skipPrs)) { const k = normName(c.name); if (!byPerson.has(k)) byPerson.set(k, []); byPerson.get(k).push(c); }
  const rows = [];
  for (const [k, list] of byPerson) {
    list.sort((a, b) => b.at - a.at);
    const top = list[0], noReply = list.every(x => x.noReply);
    const topic = (list.find(x => x.topic) || {}).topic;
    const more = list.length > 1 ? `, and ${list.length - 1} more from them` : '';
    const about = topic ? ` about ${topic.name}` : '';
    const body = top.verb === 'asked for your review of' ? ` asked for your review of "${clip(top.quote, 70)}"${topic ? ` for ${topic.name}` : ''} on ${top.where}`
      : ` ${top.verb}${about} in ${top.where}: "${clip(top.quote, 90)}"`;
    rows.push({
      at: top.at, noReply,
      row: {
        id: rowId('person', k), org: top.org, subject: top.name, rest: `${body}${noReply ? ' (no reply needed)' : ''}${more}`,
        href: top.url, refs: top.refs, mine: false,
        detail: { summary: `${top.name} in ${top.where}`, items: list.slice(0, 4).map(x => ({ text: `${x.where}: ${clip(x.quote, 140)}`, url: x.url, kind: 'thread' })) },
        sources: list.slice(0, 4).map(x => ({ system: x.system, link: x.url, rule: x.rule })),
        action: top.draft && !noReply ? { kind: 'draft_reply', label: 'Draft reply', draft: top.draft } : { kind: 'open', label: 'Open', draft: null },
        person: { name: top.name, avatar: (list.find(x => x.avatar) || {}).avatar || null, where: top.where, noReplyNeeded: noReply },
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
