// A check of the briefing object against CONTRACT section 4: used by tests and by the build script before it writes anything.
// -> a list of problems (empty when the object matches).
const SECTION_IDS = ['needs_you', 'schedule', 'people', 'milestones', 'pushing', 'holding', 'last_two_weeks'];
const SYSTEMS = ['board', 'github', 'linear', 'jira', 'calendar', 'slack', 'drive', 'confluence', 'transcripts', 'holding'];
const is = (v, t) => (t === 'array' ? Array.isArray(v) : t === 'null' ? v === null : typeof v === t);
const strOrNull = v => v === null || typeof v === 'string';

export function validateBriefing(b) {
  const errs = [];
  const need = (cond, msg) => { if (!cond) errs.push(msg); };
  if (!b || typeof b !== 'object') return ['briefing is not an object'];
  for (const k of ['generatedAt', 'tz']) need(typeof b[k] === 'string', `${k} must be a string`);
  need(b.version === 1, 'version must be 1');
  need(b.headline && typeof b.headline.text === 'string' && typeof b.headline.rule === 'string' && is(b.headline.sources, 'array'), 'headline needs text, rule and sources');
  need(b.user && strOrNull(b.user.firstName), 'user.firstName must be a string or null');
  need(Array.isArray(b.sections) && b.sections.map(s => s.id).join() === SECTION_IDS.join(), 'sections must be exactly the seven, in order');
  const ids = new Set();
  for (const s of b.sections || []) {
    need(['ok', 'empty', 'not_connected'].includes(s.status), `${s.id}: bad status`);
    need(typeof s.title === 'string' && Array.isArray(s.notConnected) && Array.isArray(s.rows) && strOrNull(s.emptyLine) && Number.isInteger(s.more), `${s.id}: needs title, notConnected, emptyLine, rows, more`);
    if (s.status === 'not_connected') need(s.rows.length === 0 && s.notConnected.length > 0, `${s.id}: not_connected has no rows and lists what is missing`);
    if (s.status === 'empty') need(s.rows.length === 0 && typeof s.emptyLine === 'string', `${s.id}: empty has an emptyLine and no rows`);
    for (const r of s.rows) {
      const at = `${s.id}/${r.id}`;
      need(typeof r.id === 'string' && !ids.has(r.id), `${at}: id must be unique`); ids.add(r.id);
      need(r.org === null || ['ada', 'dialpad'].includes(r.org), `${at}: org`);
      need(typeof r.subject === 'string' && r.subject && typeof r.rest === 'string', `${at}: subject and rest`);
      need(strOrNull(r.href), `${at}: href`);
      need(Array.isArray(r.refs) && r.refs.every(x => typeof x.label === 'string' && strOrNull(x.url)), `${at}: refs`);
      need(typeof r.mine === 'boolean', `${at}: mine`);
      need(r.detail && typeof r.detail.summary === 'string' && Array.isArray(r.detail.items) && r.detail.items.every(i => typeof i.text === 'string' && strOrNull(i.url) && ['question', 'thread', 'agenda', 'issue', 'doc'].includes(i.kind)), `${at}: detail`);
      need(Array.isArray(r.sources) && r.sources.length > 0 && r.sources.every(x => SYSTEMS.includes(x.system) && strOrNull(x.link) && typeof x.rule === 'string' && x.rule), `${at}: sources need a system, a link and a rule`);
      need(r.count === undefined || typeof r.count === 'string', `${at}: count`);
      need(r.action && ['open', 'draft_reply', 'none'].includes(r.action.kind) && typeof r.action.label === 'string' && strOrNull(r.action.draft), `${at}: action`);
      if (r.action && r.action.kind === 'draft_reply') need(typeof r.action.draft === 'string' && r.action.draft, `${at}: draft_reply carries a draft`);
      if (r.fresh !== undefined) need(r.fresh && typeof r.fresh.source === 'string' && ['ok', 'stale', 'failing'].includes(r.fresh.state) && strOrNull(r.fresh.asOf || null), `${at}: fresh`);
      if (r.person) need(r.latestAt === undefined || strOrNull(r.latestAt), `${at}: latestAt`);
      if (r.person) need(r.message === undefined || typeof r.message === 'string', `${at}: message`);
      if (r.person) need(typeof r.person.name === 'string' && strOrNull(r.person.avatar) && typeof r.person.where === 'string' && (r.person.source === undefined || typeof r.person.source === 'string') && typeof r.person.noReplyNeeded === 'boolean', `${at}: person`);
      if (r.meeting) need(typeof r.meeting.start === 'string' && typeof r.meeting.end === 'string' && Array.isArray(r.meeting.attendees), `${at}: meeting`);
    }
  }
  const sec = id => (b.sections || []).find(s => s.id === id) || { rows: [] };
  const lim = b.limits || {};
  need(sec('needs_you').rows.length <= lim.needs_you, 'needs_you is over its limit');
  need(sec('people').rows.length <= lim.people, 'people is over its limit');
  need(sec('pushing').rows.length <= lim.pushing, 'pushing is over its limit');
  need(sec('people').rows.filter(r => r.person && r.person.noReplyNeeded).length <= lim.noReplyNeeded, 'too many noReplyNeeded rows');
  need(sec('schedule').rows.every(r => r.detail.items.length <= lim.agenda_per_meeting), 'a meeting has more agenda bullets than the limit');
  need(b.lastTwoWeeks && Array.isArray(b.lastTwoWeeks.orgs) && b.lastTwoWeeks.orgs.every(o => ['ada', 'dialpad'].includes(o.org) && typeof o.label === 'string' && typeof o.totalLine === 'string' && Array.isArray(o.days) && o.days.every(d => /^\d{4}-\d{2}-\d{2}$/.test(d.date) && Number.isInteger(d.prs) && Number.isInteger(d.tickets))), 'lastTwoWeeks.orgs');
  need(b.year === null || (b.year && Array.isArray(b.year.weeks) && b.year.weeks.every(w => Array.isArray(w) && w.length === 7 && w.every(c => c === null || Number.isInteger(c))) && (b.year.error === null || typeof b.year.error === 'string')), 'year');
  need(Array.isArray(b.holding) && b.holding.every(h => typeof h.id === 'string' && typeof h.text === 'string' && h.returnsWhen && ['meeting', 'date', 'effort', 'none'].includes(h.returnsWhen.type) && ['holding', 'due', 'done'].includes(h.status)), 'holding');
  need(b.topicMap && Array.isArray(b.topicMap.topics), 'topicMap');
  need(Array.isArray(b.health) && b.health.every(h => typeof h.source === 'string' && ['ok', 'stale', 'failing', 'off'].includes(h.state) && strOrNull(h.asOf || null)), 'health');
  need(Array.isArray(b.sourceTable) && b.sourceTable.every(r => typeof r.source === 'string' && ['connected', 'not_connected', 'error'].includes(r.status) && Array.isArray(r.errors)), 'sourceTable');
  need(JSON.stringify(b.limits) === JSON.stringify({ needs_you: 40, needs_you_shown: 8, people: 6, pushing: 5, agenda_per_meeting: 4, noReplyNeeded: 2 }), 'limits');
  return errs;
}
