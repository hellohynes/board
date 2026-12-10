import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildTopicMap } from '../lib/briefing/topicmap.mjs';
import { validateBriefing } from '../lib/briefing/shape.mjs';
import { sourcesMarkdown } from '../lib/briefing/sources-md.mjs';
import { FIX, NOW, clone, fixtureState, fixtureInputs, fixtureHolding, fixtureBuild, section } from './briefing-helpers.mjs';

const ids = s => s.rows.map(r => r.id);
const notConnected = source => ({ source, orgs: [], status: 'not_connected', fetchedAt: null, fetched: { summary: '', counts: {} }, errors: [`${source}: not connected`], data: {} });
const slackItem = (name, n, extra = {}) => ({ org: 'dialpad', workspace: 'Dialpad', kind: 'dm', fromName: name, fromAvatar: null, fromIsBot: false, channel: 'DM', text: `Question number ${n}?`, ts: `2026-12-09T0${n}:00:00Z`, permalink: `https://slack.example/${n}`, addressedToMe: true, iReplied: false, iReacted: false, isQuestion: true, ...extra });

test('the fixture world builds a briefing that matches the contract, and test/fixtures/briefing/briefing.json is that briefing', () => {
  const b = fixtureBuild();
  assert.deepEqual(validateBriefing(b), []);
  assert.deepEqual(b.sections.map(s => s.id), ['needs_you', 'schedule', 'people', 'milestones', 'pushing', 'holding', 'last_two_weeks']);
  const file = join(FIX, 'briefing.json');
  if (process.env.UPDATE_BRIEFING_FIXTURE === '1') writeFileSync(file, JSON.stringify(b, null, 2) + '\n');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), JSON.parse(JSON.stringify(b)), 'the page agent copies this file: regenerate it with UPDATE_BRIEFING_FIXTURE=1 when the builder changes');
});

test('every row has a source with a rule, leads with a topic or a name and never an id or a terminal name, and no bot appears anywhere', () => {
  const b = fixtureBuild();
  const leaders = [];
  for (const s of b.sections) for (const r of s.rows) {
    assert.ok(r.sources.length && r.sources.every(x => x.rule.length > 10), `${s.id}/${r.subject} has a rule`);
    assert.doesNotMatch(r.subject, /^[A-Z][A-Z0-9]+-\d+/, `${r.subject} leads with an id`);
    assert.doesNotMatch(r.subject, /^t[0-9a-z]{1,4}$|^lead-/, `${r.subject} leads with a terminal name`);
    leaders.push(r.subject);
  }
  assert.ok(leaders.includes('config agent') && leaders.includes('Dialtone resizable'));
  const text = JSON.stringify(b.sections);
  assert.doesNotMatch(text, /coderabbitai|Pagerbot|Linear Bot|github-actions|Nitpick from the bot|Deploy preview/);
});

test('Needs you: human review threads first with a drafted reply, then the board queue; bots, resolved threads and personal cards stay out', () => {
  const s = section(fixtureBuild(), 'needs_you');
  assert.equal(s.status, 'ok');
  assert.deepEqual(s.rows.map(r => [r.subject, r.sources[0].system]), [['config agent', 'github'], ['config agent', 'board'], ['config agent', 'board'], ['Dialtone resizable', 'board'], ['Dialtone resizable', 'board']]);
  const [thread, decision, task, review, branch] = s.rows;
  assert.match(thread.rest, /has 2 unresolved review comments from konomith: "This should read the saved draft before it renders\."/);
  assert.equal(thread.action.kind, 'draft_reply'); assert.match(thread.action.draft, /^Thanks konomith,/);
  assert.equal(thread.href, 'https://github.com/AdaSupport/monorepo/pull/15706#discussion_r1');
  assert.equal(thread.detail.items.length, 2);
  assert.equal(decision.rest, ' needs 2 decisions from you: Settle the grouping before the tickets are written, waiting 3 days');
  assert.equal(decision.href, '#card=decision%3A2026-12-09%2Fchat-organization-r7');
  assert.deepEqual(decision.detail.items.map(i => i.text), ['1. How should chats be grouped?. Recommended: By topic.', '2. Sort order?. Recommended: Pinned first.']);
  assert.match(task.rest, /has a task for you: Write the GA announcement draft/); assert.deepEqual(task.refs, [{ label: 'AGI-7561', url: null }]);
  assert.match(review.rest, /needs your review: Try the resizable panels: review the screens/);
  assert.match(branch.rest, /has 1 review comment from francisrupert waiting for your reply/); assert.equal(branch.href, 'https://github.com/dialpad/dialtone/pull/1800');
  assert.ok(!JSON.stringify(s).includes('Board store write path'), 'a personal stream card is excluded');
});

test('Needs you is capped at five and says how many it left out; a branch item for a PR the GitHub rows already cover is not listed twice', () => {
  const state = fixtureState(), inputs = fixtureInputs();
  for (let i = 0; i < 4; i += 1) {
    const id = `extra-${i}`;
    state.board.cards.push({ id, col: 'waiting', title: `Extra ${i}`, stream: 'notification-kit', need: 'Say go', owner: 'you', updatedAt: '2026-12-09T09:00:00Z', route: { owner: 'dialpad' } });
    state.queue.push({ kind: 'card', id: `card:${id}`, cardId: id, effortId: 'notification-kit', requiredQuestions: 0, review: false, waitingSince: '2026-12-09T09:00:00Z', rank: 10 + i });
    state.cardQueue.push({ cardId: id, effortId: 'notification-kit', requiredQuestions: 0, review: false, mine: true });
  }
  inputs.github.data.reviewThreads.push({ org: 'dialpad', repo: 'dialpad/dialtone', number: 1800, title: 'Resize neighbor panels', url: 'https://github.com/dialpad/dialtone/pull/1800', threadUrl: 'https://github.com/dialpad/dialtone/pull/1800#discussion_r5', author: 'francisrupert', authorIsBot: false, text: 'A fixed panel ends the search.', createdAt: '2026-12-07T12:00:00Z', path: null, isResolved: false, isOutdated: false });
  const s = section(fixtureBuild({ state, inputs }), 'needs_you');
  assert.equal(s.rows.length, 5);
  assert.equal(s.more, 4, 'nine candidates: two GitHub rows, the decision, task and review cards, four extra cards; the covered branch item is dropped');
  assert.equal(s.rows.filter(r => r.sources[0].rule.startsWith('Board queue item')).length, 0);
});

test('Schedule: only meetings still to come today plus the first of the next working day, each with up to four linked bullets in priority order', () => {
  const s = section(fixtureBuild(), 'schedule');
  assert.deepEqual(s.rows.map(r => r.subject), ['Config Agent Sync', 'Design review', 'Dialtone sync'], 'the 9:00 standup already ended; the second meeting tomorrow is not the first');
  const [sync, design, tomorrow] = s.rows;
  assert.equal(sync.rest, ' today at 10:30 AM with Ana Lee, Raj Rao: 4 things to cover');
  assert.deepEqual(sync.detail.items.map(i => i.text), [
    'Raise: ask Ana about the layout',
    '2 open decisions on config agent, across 1 card',
    'From Dec 2: Send the GA checklist to Ana',
    'From Dec 2: Confirm the launch email list',
  ]);
  assert.ok(sync.detail.items.every(i => i.url !== undefined) && sync.detail.items.length <= 4);
  assert.equal(sync.detail.items[1].url, '#card=decision%3A2026-12-09%2Fchat-organization-r7');
  assert.equal(sync.detail.items[2].url, 'https://meetings.example.com/r2');
  assert.deepEqual(sync.sources.map(x => x.system), ['calendar', 'holding', 'board', 'transcripts']);
  assert.deepEqual(sync.meeting, { start: '2026-12-09T15:30:00Z', end: '2026-12-09T16:00:00Z', attendees: ['Ana Lee', 'Raj Rao'] });
  assert.deepEqual(design.detail.items.map(i => i.text), ['Still open from Dec 8: Do we need the Noto adapter?'], 'a recap with the same people supplies open questions');
  assert.equal(tomorrow.rest, ' tomorrow at 9:00 AM with Priya Shah: nothing to prepare');
  assert.deepEqual(s.notConnected, ['Ada calendar', 'Ada Slack', 'Dialpad Confluence']);
});

test('Schedule bullets: only the last two meetings with the same people, mentions by attendees since the last one, calendar bullets and docs last', () => {
  const state = fixtureState(), inputs = fixtureInputs(), holding = [];
  inputs.slack.data.items.push(slackItem('Ana Lee', 5, { ts: '2026-12-08T09:00:00Z', text: 'Please look at the plan' }), slackItem('Ana Lee', 6, { ts: '2026-11-30T09:00:00Z', text: 'before the last meeting' }));
  inputs.transcripts.data.recaps = inputs.transcripts.data.recaps.filter(r => r.url.endsWith('/r1') || r.url.endsWith('/r2') || r.url.endsWith('/r0'));
  inputs.transcripts.data.recaps[0].actionItems = []; inputs.transcripts.data.recaps[0].openQuestions = [];
  const b = fixtureBuild({ state, inputs, holding });
  const items = section(b, 'schedule').rows[0].detail.items.map(i => i.text);
  assert.ok(!items.some(t => /Third-oldest/.test(t)), 'the third meeting back is not used');
  assert.ok(items.some(t => /^Ana Lee in Slack DM: "Please look at the plan"/.test(t)) || items.length === 4);
  assert.ok(!items.some(t => /before the last meeting/.test(t)), 'a mention from before the last meeting is not new');
  // The calendar's own bullets and docs fill what is left: with no recaps, holding, board link or mentions.
  const bare = fixtureInputs(); bare.transcripts = notConnected('transcripts'); bare.slack = notConnected('slack'); bare.drive = notConnected('drive');
  const stateNoTopic = fixtureState(); stateNoTopic.queue = stateNoTopic.queue.filter(q => q.kind !== 'card');
  const row = section(fixtureBuild({ state: stateNoTopic, inputs: bare, holding: [] }), 'schedule').rows[0];
  assert.deepEqual(row.detail.items.map(i => i.text), ['Walk the GA checklist', 'Pricing page copy', 'Doc: GA checklist']);
  assert.equal(row.detail.items[2].url, 'https://docs.example.com/ga');
});

test('Schedule on a Friday afternoon looks at Monday; with no meeting it says "Nothing to prepare"', () => {
  const now = new Date('2026-12-11T21:00:00Z'); // Friday 4 PM in New York
  const s = section(fixtureBuild({ now }), 'schedule');
  assert.equal(s.status, 'empty'); assert.equal(s.emptyLine, 'Nothing to prepare'); assert.deepEqual(s.rows, []);
  const inputs = fixtureInputs();
  inputs.calendar.data.events.push({ ...inputs.calendar.data.events[0], id: 'mon', title: 'Monday kickoff', start: '2026-12-14T15:00:00Z', end: '2026-12-14T16:00:00Z', attendees: [] });
  const mon = section(fixtureBuild({ now, inputs }), 'schedule').rows;
  assert.deepEqual(mon.map(r => r.subject), ['Monday kickoff']); assert.match(mon[0].rest, /^ on Monday at 10:00 AM/);
});

test('People: one row per person, no bots, nothing already answered, at most two "no reply needed", at most six rows, drafts are text only', () => {
  const b = fixtureBuild(), s = section(b, 'people');
  assert.deepEqual(s.rows.map(r => r.subject), ['Ana Lee', 'Priya Shah', 'Brad Kim', 'Konomi Th', 'Eli Fox', 'Gus Hall']);
  assert.equal(s.rows.filter(r => r.person.noReplyNeeded).length, 2, 'Hal Ito is the third FYI and is cut');
  const ana = s.rows[0];
  assert.equal(ana.person.avatar, 'https://img.example.com/ana.png'); assert.equal(ana.person.where, 'Dialpad Slack DM');
  assert.equal(ana.action.kind, 'draft_reply'); assert.match(ana.action.draft, /^Thanks Ana,/);
  assert.deepEqual(ana.sources.map(x => x.system), ['slack', 'drive'], 'a person with two things is one row with both sources');
  assert.ok(!JSON.stringify(s).includes('Duplicate of a thread above'), 'a comment on a PR that Needs you already covers is not repeated');
  assert.ok(!JSON.stringify(s).includes('Already answered this one'));
  // Eight more people asking questions: still six rows.
  const inputs = fixtureInputs();
  for (let i = 1; i <= 8; i += 1) inputs.slack.data.items.push(slackItem(`Person ${i}`, i));
  const many = section(fixtureBuild({ inputs }), 'people');
  assert.equal(many.rows.length, 6); assert.ok(many.more > 0);
  assert.ok(many.rows.filter(r => r.person.noReplyNeeded).length <= 2);
});

test('Milestones: the next 14 days plus overdue ones that are still open, with what remains, what is mine and the board work tied to it', () => {
  const s = section(fixtureBuild(), 'milestones');
  assert.deepEqual(s.rows.map(r => r.subject), ['Cycle 41', 'Dialtone 10.17.0', 'Config Agent GA'], 'ordered by date; the milestone 21 days out is left out');
  const [cycle, release, ga] = s.rows;
  assert.equal(cycle.rest, ' was due Dec 7: 1 issue still open');
  assert.equal(release.rest, ' is due Saturday: 1 issue still open, 1 yours'); assert.equal(release.mine, true);
  assert.equal(ga.rest, ' is due Monday: 2 issues still open, 1 yours; 2 items tied to it on the board'); assert.equal(ga.org, 'ada');
  assert.deepEqual(ga.detail.items.map(i => i.text), [
    'AGI-7561 GA announcement (In Progress, Joshua Hynes) - yours', 'AGI-7562 Pricing page copy (Todo, Konomi Th)',
    'On the board: Write the GA announcement draft (AGI-7561)', 'Unshipped branch jh/AGI-7561-ga-announcement for AGI-7561 (PR #15256)']);
  assert.equal(ga.detail.items[2].url, '#card=cfg-task-1');
});

test('What I am pushing on: only efforts the user acted on in the last five days, never agent activity, paused work or a line with no next outcome', () => {
  const b = fixtureBuild(), s = section(b, 'pushing');
  assert.deepEqual(s.rows.map(r => [r.subject, r.rest]), [
    ['notification kit', ': say whether to build a Noto adapter into NotifyKit'],
    ['config agent', ': answer cards chat-organization-r7 (2 calls) and merge #15706'],
  ]);
  assert.deepEqual(s.rows[1].sources.map(x => x.system).sort(), ['board', 'github']);
  // Terminal and card activity by agents is not the user acting.
  const state = fixtureState(), inputs = fixtureInputs();
  state.live.inbox = []; state.live.terminals[0].since = Date.parse('2026-12-09T14:00:00Z');
  state.board.cards[0].updatedAt = '2026-12-09T14:00:00Z';
  inputs.github.data.activity = []; inputs.slack.data.mine = []; inputs.transcripts.data.recaps = [];
  const quiet = section(fixtureBuild({ state, inputs }), 'pushing');
  assert.equal(quiet.status, 'empty'); assert.equal(quiet.emptyLine, 'Nothing you touched in the last 5 days');
  // A paused effort does not qualify, and neither does an effort whose next step is empty.
  const s2 = fixtureState(), i2 = fixtureInputs();
  i2.slack.data.mine.push({ org: 'ada', channel: '#react', text: 'react19 upgrade order is settled', ts: '2026-12-09T12:00:00Z', permalink: null });
  s2.board.streams.find(x => x.id === 'notification-kit').next = '';
  const rows = section(fixtureBuild({ state: s2, inputs: i2 }), 'pushing').rows.map(r => r.subject);
  assert.deepEqual(rows, ['config agent']);
  // The next step is read out of the stream's line: the "who moves" label goes, a paused or nobody line is not an outcome.
  const s4 = fixtureState();
  s4.board.streams.find(x => x.id === 'ada-config-agent').next = 'User, 2026-12-09 evening: answer cards (14 calls incl. the go/no-go). Then merge.';
  s4.board.streams.find(x => x.id === 'notification-kit').next = 'Nobody: paused by the user.';
  assert.deepEqual(section(fixtureBuild({ state: s4 }), 'pushing').rows.map(r => [r.subject, r.rest]), [['config agent', ': answer cards (14 calls incl. the go/no-go)']]);
  // Five lines at most.
  const s3 = fixtureState(), i3 = fixtureInputs();
  for (let n = 0; n < 7; n += 1) { s3.board.streams.push({ id: `topic-${n}`, group: 'Dialpad', name: `Topic number${n}`, status: 'active', next: 'User: do the next thing' }); i3.slack.data.mine.push({ org: 'dialpad', channel: '#x', text: `working on Topic number${n}`, ts: `2026-12-09T1${n}:00:00Z`, permalink: null }); }
  const many = section(fixtureBuild({ state: s3, inputs: i3 }), 'pushing');
  assert.equal(many.rows.length, 5); assert.ok(many.more >= 4);
});

test('Holding: due items first (a meeting today, a date that arrived), the rest in the order told, done ones gone', () => {
  const b = fixtureBuild();
  assert.deepEqual(b.holding.map(h => [h.id, h.status]), [['h_1', 'due'], ['h_2', 'holding'], ['h_3', 'holding'], ['h_4', 'holding']]);
  assert.deepEqual(b.holding[0].returnsWhen, { type: 'meeting', label: 'when you meet Ana Lee', person: 'Ana Lee', date: null, effortId: null });
  const rows = section(b, 'holding').rows;
  assert.equal(rows[0].subject, 'Ana Lee'); assert.match(rows[0].rest, /due now, you meet Ana Lee/);
  assert.equal(rows[0].action.kind, 'none');
  // A meeting with the person later on the next working day also makes it due, though Schedule shows only the first meeting of that day.
  const later = fixtureInputs(); later.calendar.data.events.find(e => e.id === 'e4').attendees.push({ name: 'Zoe Park', email: 'zoe.park@dialpad.com', responded: 'accepted' });
  const zoe = fixtureBuild({ inputs: later, holding: [{ id: 'h_z', text: 'ask Zoe for the logo', createdAt: '2026-12-05T15:00:00.000Z', returnsWhen: { type: 'meeting', person: 'Zoe' }, status: 'holding', doneAt: null }] });
  assert.equal(zoe.holding[0].status, 'due'); assert.ok(!section(zoe, 'schedule').rows.some(r => r.subject === 'Later that day'));
  // Friday arrives and the config agent decisions are answered.
  const state = fixtureState();
  state.board.cards[0].decision.open = [];
  const answered = fixtureBuild({ now: new Date('2026-12-12T15:00:00Z'), state });
  assert.equal(answered.holding.find(h => h.id === 'h_2').status, 'due');
  assert.equal(answered.holding.find(h => h.id === 'h_3').status, 'due', 'every decision card of the effort is answered and the user sent an answer since the note');
});

test('Last two weeks: per org and per day, merged PRs plus closed tickets (Linear for Ada, Jira for Dialpad), with one total line', () => {
  const b = fixtureBuild();
  assert.deepEqual(b.lastTwoWeeks.orgs.map(o => [o.org, o.label, o.totalLine]), [['ada', 'Ada', '3 PRs merged, 3 tickets closed'], ['dialpad', 'Dialpad', '1 PR merged, 2 tickets closed']]);
  const ada = b.lastTwoWeeks.orgs[0];
  assert.equal(ada.days.length, 14); assert.equal(ada.days[0].date, '2026-11-26'); assert.equal(ada.days[13].date, '2026-12-09');
  assert.deepEqual(ada.days.filter(d => d.prs || d.tickets), [{ date: '2026-11-27', prs: 0, tickets: 1 }, { date: '2026-11-30', prs: 1, tickets: 0 }, { date: '2026-12-08', prs: 2, tickets: 2 }]);
  assert.deepEqual(section(b, 'last_two_weeks').grid.orgs, b.lastTwoWeeks.orgs);
  const inputs = fixtureInputs(); inputs.jira = notConnected('jira');
  assert.equal(fixtureBuild({ inputs }).lastTwoWeeks.orgs[1].totalLine, '1 PR merged, tickets not connected');
});

test('a section whose sources are all not connected says so and shows no rows; the board sections still work', () => {
  const inputs = {};
  for (const s of ['github', 'linear', 'jira', 'calendar', 'transcripts', 'slack', 'drive', 'confluence']) inputs[s] = notConnected(s);
  const b = fixtureBuild({ inputs });
  assert.deepEqual(validateBriefing(b), []);
  const by = Object.fromEntries(b.sections.map(s => [s.id, s]));
  for (const id of ['schedule', 'people', 'milestones', 'last_two_weeks']) { assert.equal(by[id].status, 'not_connected', id); assert.deepEqual(by[id].rows, []); assert.ok(by[id].notConnected.length); }
  assert.deepEqual(by.schedule.notConnected, ['Dialpad calendar', 'Ada calendar', 'Dialpad meeting transcripts', 'Dialpad Slack', 'Ada Slack', 'Dialpad Drive', 'Dialpad Confluence']);
  assert.equal(by.needs_you.status, 'ok'); assert.ok(by.needs_you.rows.length, 'the board is its own source');
  assert.equal(by.holding.status, 'ok');
  assert.ok(b.sourceTable.every(r => r.status === 'not_connected'));
  assert.equal(b.headline.text, 'Four things need you, starting with config agent.', 'no deadline and no meeting: the headline says nothing about either');
});

test('the source table lists every source and org, with the org that is not connected as its own row', () => {
  const t = fixtureBuild().sourceTable;
  const row = (source, org) => t.find(r => r.source === source && r.org === org);
  assert.equal(row('calendar', 'dialpad').status, 'connected'); assert.equal(row('calendar', 'ada').status, 'not_connected');
  assert.match(row('calendar', 'ada').errors.join(), /not connected/); assert.equal(row('calendar', 'dialpad').errors.length, 0);
  assert.equal(row('confluence', 'dialpad').status, 'not_connected'); assert.equal(row('github', 'ada').fetched, '5 merged PRs, 3 review threads');
  assert.equal(t.length, 11);
  const md = sourcesMarkdown(t, { generatedAt: NOW.toISOString() });
  assert.match(md, /\| calendar \| Ada \| not_connected \|/); assert.match(md, /\| github \| Dialpad \| connected \| 2026-12-09T14:58:00.000Z \| 5 merged PRs, 3 review threads \|/);
});

test('the headline is one sentence from the top of Needs you, the nearest deadline and the next meeting', () => {
  assert.equal(fixtureBuild().headline.text, 'Dialtone 10.17.0 is Saturday; five things need you, starting with config agent, and your 10:30 AM Config Agent Sync is next.');
  const state = fixtureState(); state.board.cards[0].due = '2026-12-10';
  const h = fixtureBuild({ state }).headline;
  assert.match(h.text, /^Config agent is due tomorrow; /);
  assert.ok(h.sources.some(s => s.system === 'board') && h.sources.some(s => s.system === 'calendar'));
  assert.equal(h.text.split('. ').length, 1, 'one sentence');
});

test('the same inputs always give the same briefing and the same row ids, even when the inputs arrive in another order', () => {
  const a = fixtureBuild(), again = fixtureBuild();
  assert.deepEqual(a, again);
  const inputs = fixtureInputs();
  inputs.slack.data.items.reverse(); inputs.github.data.reviewThreads.reverse(); inputs.calendar.data.events.reverse(); inputs.linear.data.milestones.reverse();
  const shuffled = fixtureBuild({ inputs });
  for (const s of a.sections) assert.deepEqual(ids(section(shuffled, s.id)).sort(), ids(s).sort(), s.id);
  // A new unrelated item (cut by the limit) does not change the ids of the rows already there.
  const more = fixtureInputs(); more.slack.data.items.push(slackItem('New Person', 1, { isQuestion: false, text: 'FYI only' }));
  const after = fixtureBuild({ inputs: more });
  for (const id of ids(section(a, 'people'))) assert.ok(ids(section(after, 'people')).includes(id));
  assert.equal(new Set(a.sections.flatMap(ids)).size, a.sections.flatMap(ids).length, 'ids are unique');
  assert.deepEqual(buildTopicMap(fixtureState(), { now: NOW }).topics, a.topicMap.topics);
  assert.equal(a.holding.length, fixtureHolding().length - 1);
  assert.equal(clone(a).generatedAt, NOW.toISOString());
});
