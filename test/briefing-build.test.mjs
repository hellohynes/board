import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildTopicMap } from '../lib/briefing/topicmap.mjs';
import { buildBriefing } from '../lib/briefing/build.mjs';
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

test('Needs you: one row per effort per kind, the effort with the nearest deadline first, decisions before review comments before the rest; bots, resolved threads and personal cards stay out', () => {
  const s = section(fixtureBuild(), 'needs_you');
  assert.equal(s.status, 'ok');
  assert.deepEqual(s.rows.map(r => [r.subject, r.sources[0].system]), [['chat organization', 'board'], ['config agent', 'github'], ['config agent', 'board'], ['Dialtone resizable', 'board'], ['Dialtone resizable', 'board']], 'config agent has the milestone due Monday, so its rows come first; resizable has none');
  const [decision, thread, task, comments, review] = s.rows;
  assert.equal(decision.rest, ' needs 2 decisions, since Config Agent GA is due Monday. All have a recommendation.', 'the effort has a deadline and its text does not say tickets follow, so the why is the deadline');
  assert.equal(decision.href, '#card=decision%3A2026-12-09%2Fchat-organization-r7');
  assert.deepEqual(decision.detail.items.map(i => i.text), ['How should chats be grouped? Recommended: By topic.', 'Sort order? Recommended: Pinned first.']);
  assert.equal(thread.rest, ': 2 review comments on Add config agent page shell. I drafted replies for you to check.');
  assert.equal(thread.action.kind, 'draft_reply'); assert.match(thread.action.draft, /^Thanks Konomi,/);
  assert.equal(thread.href, 'https://github.com/AdaSupport/monorepo/pull/15706#discussion_r1');
  assert.equal(thread.detail.items.length, 2);
  assert.equal(task.rest, ' has a task for you: Write the GA announcement draft, waiting 1 day, since Config Agent GA is due Monday.'); assert.deepEqual(task.refs, [{ label: 'AGI-7561', url: null }]);
  assert.equal(comments.rest, ': 1 review comment on resizable neighbor.', 'no draft is attached to a board item that has none, so the line does not claim one'); assert.equal(comments.href, 'https://github.com/dialpad/dialtone/pull/1800');
  assert.equal(comments.action.kind, 'open');
  assert.equal(review.rest, ' is ready for you to try.');
  assert.ok(!JSON.stringify(s).includes('Board store write path'), 'a personal stream card is excluded');
});

test('Needs you sums the open questions of an effort\'s current decision cards, and ignores archived and superseded ones; "All have a recommendation" and "before the tickets are written" only when true', () => {
  const state = fixtureState();
  const card = (id, open, extra = {}) => ({ id, col: 'waiting', title: `Round ${id}`, stream: 'ada-config-agent', need: 'Decide', updatedAt: '2026-12-09T09:00:00Z', route: { owner: 'ada' }, decision: { questionIds: open.map((_, i) => `q${i}`), decidedIds: [], items: open.map((rec, i) => ({ id: `q${i}`, title: `Question ${i}`, options: [{ id: 'a', label: '1. First (recommended)' }, { id: 'b', label: 'Second' }], ...(rec ? { recommended: 'a' } : {}) })), open: open.map((_, i) => `q${i}`), updatedAt: '2026-12-09T09:00:00Z' }, ...extra });
  state.board.cards = [
    card('decision:2026-12-10/onboarding-r3', [true, true]), card('decision:2026-12-10/onboarding-r4', [true, true, false]), // r3 is superseded by r4
    card('decision:2026-12-10/onboarding-spike', [true]), card('decision:2026-12-10/onboarding-old', [true, true], { archived: { at: '2026-12-09T10:00:00Z' } }),
  ];
  state.queue = state.board.cards.map((c, i) => ({ kind: 'card', id: `card:${c.id}`, cardId: c.id, effortId: 'ada-config-agent', requiredQuestions: c.decision.open.length, review: false, waitingSince: '2026-12-09T09:00:00.000Z', rank: i, later: false }));
  state.cardQueue = [];
  const row = () => section(fixtureBuild({ state, inputs: Object.assign(fixtureInputs(), { github: { ...fixtureInputs().github, data: { ...fixtureInputs().github.data, reviewThreads: [] } } }) }), 'needs_you').rows[0];
  assert.equal(row().subject, 'onboarding'); assert.equal(row().detail.items.length, 4, 'r4 (three) and the spike (one); r3 is superseded and the archived round never counts');
  assert.equal(row().rest, ' needs 4 decisions, since Config Agent GA is due Monday.', 'one question has no recommendation, so the line does not say they all have one');
  state.board.cards[1].decision.items[2].recommended = 'a';
  assert.equal(row().rest, ' needs 4 decisions, since Config Agent GA is due Monday. All have a recommendation.');
  state.board.streams.find(x => x.id === 'ada-config-agent').next = 'User: settle the decisions so the tickets are written this week.';
  assert.equal(row().rest, ' needs 4 decisions before the tickets are written. All have a recommendation.', 'the effort\'s own text says tickets follow, so that is the why');
  state.board.cards[1].decision.open = []; state.board.cards[2].decision.open = [];
  assert.equal(row().subject, 'config agent', 'answered cards ask nothing: the next row is another kind');
});

test('Needs you carries every row up to its payload cap (the page shows eight and folds the rest) and says how many it left out; a branch item for a PR the GitHub rows already cover is not listed twice', () => {
  const state = fixtureState(), inputs = fixtureInputs();
  for (let i = 0; i < 6; i += 1) {
    const id = `extra-${i}`;
    state.board.streams.push({ id: `effort-${i}`, group: 'Dialpad', name: `Effort number${i}`, status: 'active', next: 'User: do the next thing' });
    state.board.cards.push({ id, col: 'waiting', title: `Extra ${i}`, stream: `effort-${i}`, need: 'Say go', owner: 'you', updatedAt: '2026-12-09T09:00:00Z', route: { owner: 'dialpad' } });
    state.queue.push({ kind: 'card', id: `card:${id}`, cardId: id, effortId: `effort-${i}`, requiredQuestions: 0, review: false, waitingSince: '2026-12-09T09:00:00Z', rank: 10 + i });
    state.cardQueue.push({ cardId: id, effortId: `effort-${i}`, requiredQuestions: 0, review: false, mine: true });
  }
  inputs.github.data.reviewThreads.push({ org: 'dialpad', repo: 'dialpad/dialtone', number: 1800, title: 'Resize neighbor panels', url: 'https://github.com/dialpad/dialtone/pull/1800', threadUrl: 'https://github.com/dialpad/dialtone/pull/1800#discussion_r5', author: 'francisrupert', authorIsBot: false, text: 'A fixed panel ends the search.', createdAt: '2026-12-07T12:00:00Z', path: null, isResolved: false, isOutdated: false });
  const b = fixtureBuild({ state, inputs }), s = section(b, 'needs_you');
  assert.equal(s.rows.length, 11, 'five groups in the fixture plus six efforts with a task: all eleven are in the payload');
  assert.equal(s.more, 0);
  assert.equal(b.limits.needs_you_shown, 8, 'the page shows this many Queue rows before it folds the rest');
  assert.equal(JSON.stringify(b).includes('Board queue item'), false, 'the branch item for PR 1800 is covered by the GitHub thread');
  assert.match(b.headline.text, /11 things need you/);
});

test('Schedule: the meetings still to come today; a meeting linked to an effort gets that effort\'s asks first, then holding, then recaps', () => {
  const s = section(fixtureBuild(), 'schedule');
  assert.deepEqual(s.rows.map(r => r.subject), ['Config Agent Sync', 'Design review'], 'the 9:00 standup already ended; tomorrow\'s first meeting waits until the last one today is over');
  const [sync, design] = s.rows;
  assert.equal(sync.rest, ' with Ana and Raj: 4 things to cover', 'first names only');
  assert.equal(sync.org, 'ada', 'the topic map says the config agent sync is Ada work, though it sits on a Dialpad calendar');
  assert.deepEqual(sync.detail.items.map(i => i.text), [
    'Chat organization: your 2 decisions, since Config Agent GA is due Monday',
    'You asked me to raise: ask Ana about the layout',
    'From Dec 2: Send the GA checklist to Ana',
    'Ana Lee in Slack DM: Can you check the GA checklist before the sync?',
  ], 'the effort\'s asks, holding, the last recap and an attendee\'s mention each get a bullet before any of them gets a second');
  assert.ok(sync.detail.items.every(i => i.url !== undefined) && sync.detail.items.length <= 4);
  assert.equal(sync.detail.items[0].url, '#card=decision%3A2026-12-09%2Fchat-organization-r7');
  assert.deepEqual(sync.detail.items.map(i => i.source), ['Card', 'Holding', 'Recap Dec 2', 'Slack']);
  assert.deepEqual(sync.sources.map(x => x.system), ['calendar', 'board', 'holding', 'transcripts', 'slack']);
  assert.deepEqual(sync.meeting, { start: '2026-12-09T15:30:00Z', end: '2026-12-09T16:00:00Z', attendees: ['Ana Lee', 'Raj Rao'] });
  assert.deepEqual(design.detail.items.map(i => i.text), ['Still open from Dec 8: Do we need the Noto adapter?'], 'a recap with the same people supplies open questions');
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
  const stateNoTopic = fixtureState(); stateNoTopic.queue = stateNoTopic.queue.filter(q => q.kind !== 'card'); bare.github.data.reviewThreads = [];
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
  assert.deepEqual(mon.map(r => r.subject), ['Monday kickoff']); assert.equal(mon[0].rest, ': Nothing to prepare');
});

test('Schedule leaves out a meeting the user declined, and keeps one they accepted or have not answered', () => {
  const inputs = fixtureInputs();
  const base = inputs.calendar.data.events[0];
  const mk = (id, responded) => ({ ...base, id, title: `Sync ${id}`, start: '2026-12-09T20:00:00Z', end: '2026-12-09T20:30:00Z', attendees: [{ name: 'Ana Lee', email: 'ana.lee@dialpad.com', responded: 'accepted' }, { name: 'Joshua Hynes', email: base.calendar, responded }] });
  inputs.calendar.data.events.push(mk('dec', 'declined'), mk('acc', 'accepted'), mk('new', 'needsAction'));
  const subjects = section(fixtureBuild({ inputs }), 'schedule').rows.map(r => r.subject);
  assert.ok(!subjects.includes('Sync dec'), 'a declined invite is not on the day');
  assert.ok(subjects.includes('Sync acc') && subjects.includes('Sync new'));
});

test('People: one row per person, no bots, nothing already answered, at most two "no reply needed", at most six rows, drafts are text only', () => {
  const b = fixtureBuild(), s = section(b, 'people');
  assert.deepEqual(s.rows.map(r => r.subject), ['Ana Lee', 'Priya Shah', 'Brad Kim', 'Konomi Th', 'Eli Fox', 'Gus Hall']);
  assert.equal(s.rows.filter(r => r.person.noReplyNeeded).length, 2, 'Hal Ito is the third FYI and is cut');
  const ana = s.rows[0];
  assert.equal(ana.person.avatar, 'https://img.example.com/ana.png'); assert.equal(ana.person.where, 'Slack · DM', 'the source and where, for the newest thing she sent'); assert.equal(ana.person.source, 'Slack');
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
    ['config agent', ': answer the open cards and merge the PR'],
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
  assert.deepEqual(section(fixtureBuild({ state: s4 }), 'pushing').rows.map(r => [r.subject, r.rest]), [['config agent', ': answer cards']]);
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
  // A meeting with the person later on the next working day also makes it due.
  const later = fixtureInputs(); later.calendar.data.events.find(e => e.id === 'e4').attendees.push({ name: 'Zoe Park', email: 'zoe.park@dialpad.com', responded: 'accepted' });
  const zoe = fixtureBuild({ inputs: later, holding: [{ id: 'h_z', text: 'ask Zoe for the logo', createdAt: '2026-12-05T15:00:00.000Z', returnsWhen: { type: 'meeting', person: 'Zoe' }, status: 'holding', doneAt: null }] });
  assert.equal(zoe.holding[0].status, 'due'); assert.ok(!section(zoe, 'schedule').rows.some(r => r.subject === 'Later that day'), 'the schedule shows only the first meeting of that day, but the holding item still comes due');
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
  assert.equal(b.headline.text, 'Four things need you, starting with chat organization.', 'no deadline and no meeting: the headline says nothing about either');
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

test('the headline leads with the nearest deadline, counts the Needs-you rows on that effort and names the meeting only when it links to it', () => {
  assert.equal(fixtureBuild().headline.text, 'Dialtone 10.17.0 is due Saturday. Five things need you, starting with chat organization, and your Config Agent Sync at 10:30 AM is next.', 'the nearest date belongs to no effort: the meeting is named in full');
  // A card due tomorrow makes config agent the deadline effort: three of the five rows are on it and the sync is its meeting.
  const state = fixtureState(); state.board.cards[0].due = '2026-12-10';
  const h = fixtureBuild({ state }).headline;
  assert.equal(h.text, 'Config agent is due tomorrow. Five things need you, three of them on it, and your 10:30 is the place to settle most of them.');
  assert.ok(h.sources.some(s => s.system === 'board') && h.sources.some(s => s.system === 'calendar'));
  // The stream's own words give the deadline, with a weekday and no date; every row on it makes "all on it".
  const s2 = fixtureState(); s2.board.streams.find(x => x.id === 'ada-config-agent').next = 'User: answer the cards. Ask Ada GA is Monday.';
  for (const id of ['resizable-review']) { s2.queue = s2.queue.filter(q => q.cardId !== id); }
  s2.queue = s2.queue.filter(q => q.kind !== 'branch');
  const i2 = fixtureInputs(); i2.jira.data.versions = []; i2.linear.data.milestones = []; i2.github.data.reviewThreads = [];
  assert.equal(fixtureBuild({ state: s2, inputs: i2 }).headline.text, 'Config agent GA is Monday. Two things need you, all on it, and your 10:30 is the place to settle most of them.');
  // A meeting with no link to the effort is left out of the sentence.
  i2.calendar.data.events = i2.calendar.data.events.filter(e => e.id !== 'e1');
  assert.equal(fixtureBuild({ state: s2, inputs: i2 }).headline.text, 'Config agent GA is Monday. Two things need you, all on it.');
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

const issue = (id, extra = {}) => ({ id, title: `Issue ${id}`, state: 'In Progress', assignee: null, mine: false, url: null, ...extra });
const hasHeadlineTrouble = text => /…|\.\.\.|[A-Z][A-Z0-9]+-\d+|\bNO-JIRA\b|\b(?:fix|feat|chore)\(|(^|\s)#\d{3,}\b/.test(text);

test('no line in any section carries a ticket key, a commit prefix, a PR number or an ellipsis in its subject or sentence', () => {
  const state = fixtureState(), inputs = fixtureInputs();
  inputs.github.data.reviewThreads.push({ org: 'dialpad', repo: 'dialpad/dialtone', number: 1809, title: 'fix(combobox-multi-select): DLT-4008 lay out chips and text in one wrapping row inside DtInput', url: 'https://github.com/dialpad/dialtone/pull/1809', threadUrl: 'https://github.com/dialpad/dialtone/pull/1809#discussion_r9', author: 'francisrupert', authorIsBot: false, text: 'At 200 and 300 the row with the text box is taller than a chip row: 24.19 vs 22.', createdAt: '2026-12-08T12:00:00Z', path: null, isResolved: false, isOutdated: false });
  inputs.github.data.reviewRequests.push({ org: 'dialpad', repo: 'dialpad/claude-code-plugins', number: 289, title: 'NO-JIRA: Add jira-cli guidance for smart links, comment edits, and Markdown bugs for everyone', url: 'https://github.com/dialpad/claude-code-plugins/pull/289', requestedBy: 'fbalboaDialpad', requestedAt: '2026-12-09T14:00:00Z' });
  const b = fixtureBuild({ state, inputs });
  for (const s of b.sections.filter(x => x.id !== 'holding')) for (const r of s.rows) assert.equal(hasHeadlineTrouble(r.subject + r.rest), false, `${s.id}: ${r.subject}${r.rest}`);
  assert.equal(hasHeadlineTrouble(b.headline.text), false, b.headline.text);
  const pr = section(b, 'needs_you').rows.find(r => r.refs.some(x => x.label === 'dialtone#1809'));
  assert.equal(pr.subject, 'lay out chips and text in one wrapping row', 'a PR with no effort leads with its title in plain words');
  assert.match(pr.rest, /^: 1 review comment\. I drafted replies for you to check\.$/);
  assert.ok(pr.detail.items[0].text.includes('At 200 and 300'), 'the quote is behind the click');
  assert.match(section(b, 'people').rows.find(r => r.person.name === 'Fbalboa').rest, /^Asked for your review of "Add jira-cli guidance for smart links, comment edits"\.$/);
});

test('a PR whose title scope names an effort leads with that effort, and several PRs on one effort are one row that counts them', () => {
  const state = fixtureState(), inputs = fixtureInputs();
  const thread = (number, title) => ({ org: 'dialpad', repo: 'dialpad/dialtone', number, title, url: `https://github.com/dialpad/dialtone/pull/${number}`, threadUrl: `https://github.com/dialpad/dialtone/pull/${number}#r`, author: 'francisrupert', authorIsBot: false, text: 'A comment.', createdAt: '2026-12-08T12:00:00Z', path: null, isResolved: false, isOutdated: false });
  inputs.github.data.reviewThreads.push(thread(1900, 'fix(resizable-panels): DLT-9001 keep the handle in view'), thread(1901, 'fix(resizable-panels): DLT-9002 restore the saved width'));
  const rows = section(fixtureBuild({ state, inputs }), 'needs_you').rows.filter(r => r.subject === 'Dialtone resizable' && r.rest.startsWith(':'));
  assert.equal(rows.length, 1, 'one row per effort per kind');
  assert.equal(rows[0].rest, ': 3 review comments on 3 PRs. I drafted replies for you to check.'); assert.equal(rows[0].refs.length, 3);
  assert.ok(rows[0].detail.items.some(i => i.text.startsWith('keep the handle in view: ')) && rows[0].detail.items.some(i => i.text.startsWith('restore the saved width: ')), 'with several PRs each comment says which one');
});

test('the user\'s own agent accounts never appear: not as a person, not as a review that needs the user', () => {
  const inputs = fixtureInputs();
  const base = { org: 'ada', repo: 'AdaSupport/monorepo', number: 15900, title: 'AGI-1: Something', url: 'https://github.com/AdaSupport/monorepo/pull/15900', author: 'konomith', authorIsBot: false, text: 'Auto review whole-pr verdict APPROVE: record.', createdAt: '2026-12-09T12:00:00Z' };
  inputs.github.data.reviewThreads.push({ ...base, threadUrl: base.url + '#r', path: null, isResolved: false, isOutdated: false });
  inputs.github.data.myPrComments.push({ ...base, prTitle: base.title });
  inputs.github.data.reviewRequests.push({ org: 'ada', repo: base.repo, number: 15901, title: 'x', url: base.url, requestedBy: 'konomith', requestedAt: '2026-12-09T12:00:00Z' });
  const b = fixtureBuild({ inputs });
  assert.ok(!JSON.stringify(b.sections).toLowerCase().includes('konomith'), 'the agent login is nowhere');
  assert.ok(!JSON.stringify(b.sections).includes('15900'));
  const own = fixtureBuild({ inputs, topicMap: { ...fixtureBuild().topicMap, agentLogins: [] } });
  assert.ok(JSON.stringify(own.sections).includes('Konomi Th on app'), 'with the list emptied in the overrides, the account is an ordinary author');
});

test('each default agent login (konomith, danilredko-ada, avukadin) is kept out of People, and a human\'s comment on the same PR still shows', () => {
  const comment = (author, n) => ({ org: 'ada', repo: 'AdaSupport/monorepo', number: n, prTitle: 'AGI-9: Something', url: `https://github.com/AdaSupport/monorepo/pull/${n}#c`, author, authorIsBot: false, text: 'Auto review verdict: ready to merge. Please rebase onto the new base.', createdAt: '2026-12-09T12:00:00Z' });
  for (const login of ['konomith', 'danilredko-ada', 'avukadin']) {
    const inputs = fixtureInputs();
    inputs.github.data.myPrComments.push(comment(login, 15950));
    assert.ok(!JSON.stringify(fixtureBuild({ inputs }).sections).includes('15950'), `${login} is not a People row`);
  }
  const inputs = fixtureInputs();
  inputs.github.data.myPrComments.push(comment('jane-human', 15951));
  assert.ok(JSON.stringify(fixtureBuild({ inputs }).sections).includes('15951'), 'a human on the same kind of PR is shown');
});

test('People: a person on GitHub and in Slack is one row, named by the name Slack knows, saying where once', () => {
  const inputs = fixtureInputs();
  inputs.slack.data.items.push(slackItem('Francis Rupert', 3, { text: 'RE: Choice Card. I asked Brad for designs. Can you look at them tomorrow?' }));
  inputs.github.data.myPrComments.push({ org: 'dialpad', repo: 'dialpad/dialtone', number: 1800, prTitle: 'fix(vue): DLT-4050 trade resizable resizePanel space', url: 'https://github.com/dialpad/dialtone/pull/1800#c1', author: 'francisrupert', authorIsBot: false, text: 'The four Unit Tests failures come from staging, not this push. Please rebase.', createdAt: '2026-12-09T14:00:00Z' });
  const rows = section(fixtureBuild({ inputs }), 'people').rows.filter(r => /Francis/i.test(r.subject));
  assert.equal(rows.length, 1);
  const [f] = rows;
  assert.equal(f.subject, 'Francis Rupert'); assert.equal(f.person.where, 'GitHub · Dialtone resizable PR', 'the newest thing he sent says the place; the detail lists both');
  assert.match(f.rest, /^(Asks|Says)( about [\w ]+)?: "[^"]+", and 1 more from them\.$/);
  assert.equal((f.rest.match(/fix\(|resizePanel/g) || []).length, 0, 'the PR title is not in the sentence');
  assert.equal(f.detail.items.length, 2); assert.ok(f.detail.items.some(i => i.text.startsWith('GitHub, on "trade resizable resizePanel space"')));
  assert.deepEqual(f.sources.map(x => x.system).sort(), ['github', 'slack']);
});

test('People: a message too long to quote whole is not quoted in the line; the text is behind the click', () => {
  const inputs = fixtureInputs();
  inputs.slack.data.items.push(slackItem('Long Writer', 4, { text: 'Do you think we could set up a time to talk through the whole hiring plan for the second half of the year, including who joins which loop' + '?' }));
  const row = section(fixtureBuild({ inputs }), 'people').rows.find(r => r.subject === 'Long Writer');
  assert.ok(row, 'the row is there');
  assert.equal(row.rest, 'Has a question for you.'); assert.equal(row.person.where, 'Slack · DM');
  assert.ok(row.detail.items[0].text.includes('hiring plan'));
});

test('Milestones: due in the next 14 days, plus at most two that are under a week late and still open; nothing with no open issue', () => {
  const inputs = fixtureInputs();
  const ms = (name, targetDate, issues, kind = 'project') => ({ kind, name, targetDate, url: null, team: 'AGI', issues });
  inputs.linear.data.milestones = [
    ms('Release 1 · Old and late', '2026-11-25', [issue('AGI-1')]), // 14 days late: out
    ms('Late A', '2026-12-07', [issue('AGI-2')]), ms('Late B', '2026-12-04', [issue('AGI-3')]), ms('Late C', '2026-12-05', [issue('AGI-4')]), // three under a week: the two least late stay
    ms('Cycle 4', '2026-12-21', [], 'cycle'), // nothing open: out
    ms('M2 · Ground and gate', '2026-12-18', [issue('AGI-5')], 'milestone'), ms('Too far', '2026-12-30', [issue('AGI-6')]),
    ms('Solutions consolidation P0: Contain', '2026-12-14', [issue('AGI-7'), issue('AGI-8')]),
  ];
  inputs.jira.data.versions = [];
  const b = fixtureBuild({ inputs }), s = section(b, 'milestones');
  assert.deepEqual(s.rows.map(r => r.subject), ['Late C', 'Late A', 'Solutions consolidation P0: Contain', 'Ground and gate'], 'ordered by date');
  assert.deepEqual(s.rows.map(r => r.rest.split(':')[0]), [' was due Dec 5', ' was due Dec 7', ' is due Monday', ' is due Dec 18']);
  assert.ok(b.headline.text.startsWith('Solutions consolidation is due Monday. '), b.headline.text);
});

test('the headline reads as one sentence with no colon, and names the effort that has the nearest deadline in its short form', () => {
  const inputs = fixtureInputs();
  inputs.linear.data.milestones = [{ kind: 'project', name: 'Solutions consolidation P0: Contain', targetDate: '2026-12-14', url: null, team: 'AGI', issues: [issue('AGI-7')] }];
  inputs.jira.data.versions = [];
  const h = fixtureBuild({ inputs }).headline.text;
  assert.doesNotMatch(h, /:(?!\d\d)/, 'no colon but the one in a time'); assert.equal(h.split('. ').length, 2, 'the deadline, then what needs you');
  assert.match(h, /^Solutions consolidation is due Monday\. Five things need you, starting with chat organization, and your Config Agent Sync at 10:30 AM is next\.$/);
});

test('Schedule: when today is over only the first meeting of the next working day is listed', () => {
  const now = new Date('2026-12-10T04:40:00Z'); // 11:40 PM on Dec 9 in New York: the day is over
  const b = fixtureBuild({ now }), s = section(b, 'schedule');
  assert.deepEqual(s.rows.map(r => r.subject), ['Dialtone sync'], 'the second meeting of that day is left out');
  assert.ok(s.rows.every(r => r.rest.startsWith(' with ') || r.rest.startsWith(':')), 'no day or time in the sentence');
  assert.ok(s.rows.every(r => r.detail.items.length <= 4));
});

test('Pushing: the line is one short sentence; the full next step stays in the detail', () => {
  const state = fixtureState();
  const next = 'User, 2026-12-09 evening: answer cards onboarding-r9 (14 calls), chat-organization-r7 (10 calls; then send the layout); review the preview on :7300 (branch jh/x, head 41f35d2ed89). Nothing running. GA is 2026-12-14.';
  state.board.streams.find(x => x.id === 'ada-config-agent').next = next;
  const row = section(fixtureBuild({ state }), 'pushing').rows.find(r => r.subject === 'config agent');
  assert.equal(row.rest, ': answer the open cards, since GA is Monday');
  assert.ok(row.detail.summary.includes(next));
});

test('Schedule: a mailing list invited to a meeting is not one of the people; a fetched GitHub profile name is used for a login', () => {
  const inputs = fixtureInputs();
  inputs.calendar.data.events.find(e => e.id === 'e4').attendees.push({ name: 'Android', email: 'android@dialpad.com', responded: 'accepted' });
  inputs.github.data.users = { francisrupert: 'Francis R. Rupert' };
  inputs.github.data.myPrComments.push({ org: 'dialpad', repo: 'dialpad/dialtone', number: 1800, prTitle: 'Resize', url: 'u', author: 'francisrupert', authorIsBot: false, text: 'Can you rebase?', createdAt: '2026-12-09T14:00:00Z' });
  const b = fixtureBuild({ inputs });
  assert.ok(!JSON.stringify(section(b, 'schedule').rows).includes('Android'));
  assert.ok(section(b, 'people').rows.some(r => r.subject === 'Francis R. Rupert'));
});

// ---- People: what the user is shown must be something addressed to them that still needs them, with the words.
const peopleRows = inputs => section(fixtureBuild({ inputs }), 'people').rows;
const ghRequest = (n, extra = {}) => ({ org: 'dialpad', repo: 'dialpad/claude-code-plugins', number: n, title: `Add thing ${n}`, url: `https://github.com/dialpad/claude-code-plugins/pull/${n}`, requestedBy: 'fbalboaDialpad', requestedAt: '2026-12-09T14:00:00Z', viaTeam: false, ...extra });
const ghComment = (n, text, extra = {}) => ({ org: 'dialpad', repo: 'dialpad/dialtone', number: n, prTitle: `Change ${n}`, url: `https://github.com/dialpad/dialtone/pull/${n}#c`, author: 'francisrupert', authorIsBot: false, text, createdAt: '2026-12-09T14:00:00Z', kind: 'comment', ...extra });

test('People: nothing on a merged or closed PR is listed, and an open one still is', () => {
  const inputs = fixtureInputs();
  inputs.github.data.reviewRequests.push(ghRequest(901), ghRequest(902, { requestedBy: 'someoneelse' }));
  inputs.github.data.myPrComments.push(ghComment(903, 'Please rebase this.'), ghComment(904, 'Any update here?', { author: 'otherperson' }));
  const state = fixtureState();
  state.live = { ...(state.live || {}), prs: { ...((state.live || {}).prs || {}), 'dialpad/claude-code-plugins#901': { state: 'merged' }, 'dialpad/dialtone#903': { state: 'closed' }, 'dialpad/claude-code-plugins#902': { state: 'open' }, 'dialpad/dialtone#904': { state: 'open' } } };
  const text = JSON.stringify(section(fixtureBuild({ state, inputs }), 'people').rows);
  assert.ok(!text.includes('Add thing 901') && !text.includes('Please rebase this.'), 'merged and closed PRs leave the section');
  assert.ok(text.includes('Add thing 902') && text.includes('Any update here?'), 'open PRs stay');
  assert.ok(JSON.stringify(section(fixtureBuild({ inputs }), 'people').rows).includes('Add thing 901'), 'with no state for the PR it is still listed');
});

test('People: a review request that named a team is not asked of the user', () => {
  const inputs = fixtureInputs();
  inputs.github.data.reviewRequests.push(ghRequest(911, { requestedBy: 'kartikdeshpande', viaTeam: true }), ghRequest(912, { requestedBy: 'fbalboaDialpad', viaTeam: false }));
  const text = JSON.stringify(peopleRows(inputs));
  assert.ok(!text.includes('Add thing 911'));
  assert.ok(text.includes('Add thing 912'));
});

test('People: a record with no words is not a row, and a row always carries a quote', () => {
  const inputs = fixtureInputs();
  inputs.github.data.myPrComments.push(ghComment(921, '', { author: 'silentapprover', kind: 'review', state: 'APPROVED' }), ghComment(922, '', { author: 'mixedperson', kind: 'review', state: 'APPROVED', createdAt: '2026-12-09T15:00:00Z' }), ghComment(923, 'The retry should back off, not loop.', { author: 'mixedperson', createdAt: '2026-12-09T13:00:00Z' }));
  const rows = peopleRows(inputs);
  assert.ok(!rows.some(r => /silentapprover/i.test(r.subject)), 'an approval with no text alone is nobody asking anything');
  const mixed = rows.find(r => /mixedperson/i.test(r.subject));
  assert.ok(mixed, 'the person who also wrote something is a row');
  assert.match(mixed.rest, /: "The retry should back off, not loop"\.$/, 'the sentence carries their words, not the empty approval');
  assert.equal(mixed.detail.items.length, 1);
});

test('People: the click-through carries what they wrote, newest first, whole up to a cap and cut at a sentence', () => {
  const inputs = fixtureInputs();
  const long = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} says something specific about the plan.`).join(' ');
  inputs.github.data.myPrComments.push(ghComment(931, 'Older note about the plan.', { author: 'wordyperson', createdAt: '2026-12-08T10:00:00Z' }), ghComment(932, long, { author: 'wordyperson', createdAt: '2026-12-09T10:00:00Z' }));
  const row = peopleRows(inputs).find(r => /wordyperson/i.test(r.subject));
  const [first, second] = row.detail.items;
  assert.equal(first.at, '2026-12-09T10:00:00.000Z'); assert.equal(second.quote, 'Older note about the plan.');
  assert.ok(first.who && first.where, 'who and where are named');
  assert.ok(first.quote.length <= 1204 && first.quote.length > 900, `capped near 1200, got ${first.quote.length}`);
  assert.match(first.quote, /plan\. …$/, 'cut after a full sentence, marked');
  assert.ok(row.rest.length < 200, 'the row sentence stays short');
});

test('People: Slack and Linear rows get an app link when the app is known, and keep the web link either way', () => {
  const inputs = fixtureInputs();
  inputs.slack.data.items.push(slackItem('Pablo Delfino', 3, { permalink: 'https://dialpad.slack.com/archives/D0C48MLEGKS/p1796845305496249' }));
  const withTeam = buildBriefing({ state: fixtureState(), inputs, holding: fixtureHolding(), topicMap: buildTopicMap(fixtureState(), { now: NOW }), now: NOW, slackTeams: { 'dialpad.slack.com': 'T0YS8AK7X' } });
  const pablo = section(withTeam, 'people').rows.find(r => r.subject === 'Pablo Delfino');
  assert.equal(pablo.appHref, 'slack://channel?team=T0YS8AK7X&id=D0C48MLEGKS&message=1796845305.496249'); assert.equal(pablo.href, 'https://dialpad.slack.com/archives/D0C48MLEGKS/p1796845305496249');
  assert.equal(peopleRows(inputs).find(r => r.subject === 'Pablo Delfino').appHref, undefined, 'no team id: web link only');
  assert.ok(section(withTeam, 'people').rows.some(r => (r.appHref || '').startsWith('linear://')), 'a Linear mention opens Linear');
  assert.deepEqual(validateBriefing(withTeam), []);
});

test('Needs your response: a row marked as read stays out, and comes back only when that person writes something newer', () => {
  const all = section(fixtureBuild(), 'people').rows, ana = all.find(r => r.subject === 'Ana Lee');
  assert.equal(ana.latestAt, '2026-12-09T13:00:00.000Z');
  assert.match(ana.message, /GA checklist/, 'the row carries what she wrote, whole');
  const read = { [ana.id]: Date.parse(ana.latestAt) };
  assert.deepEqual(ids(section(fixtureBuild({ read }), 'people')), ids({ rows: all }).filter(id => id !== ana.id), 'only the marked row leaves; the order of the rest is the builder\'s');
  const inputs = fixtureInputs();
  inputs.slack.data.items.push(slackItem('Ana Lee', 5, { ts: '2026-12-09T14:00:00Z', text: 'Any news on the checklist?' }));
  const back = section(fixtureBuild({ inputs, read }), 'people').rows.find(r => r.id === ana.id);
  assert.ok(back, 'a newer message brings the row back');
  assert.equal(back.latestAt, '2026-12-09T14:00:00.000Z');
  assert.equal(back.message, 'Any news on the checklist?');
  assert.ok(!section(fixtureBuild({ inputs, read: { [ana.id]: Date.parse(back.latestAt) } }), 'people').rows.some(r => r.id === ana.id), 'marked again up to the new message: gone again');
});

test('a person row says when its source was last checked; a source that could not be checked keeps its rows and marks them, since the first failed attempt', () => {
  const people = b => section(b, 'people').rows;
  const ok = people(fixtureBuild());
  assert.ok(ok.length && ok.every(r => r.fresh && r.fresh.state === 'ok' && r.fresh.asOf), 'every row carries the time of its check');
  const slack = ok.filter(r => r.person.source === 'Slack').map(r => r.id);
  const runs = { slack: { lastAttemptAt: '2026-12-09T14:50:00.000Z', lastOkAt: '2026-12-09T13:00:00.000Z', staleSince: '2026-12-09T13:30:00.000Z', error: 'timed out after 480 s' } };
  const failed = fixtureBuild({ runs });
  assert.deepEqual(people(failed).map(r => r.id).sort(), ok.map(r => r.id).sort(), 'no row is dropped because its source failed');
  for (const r of people(failed).filter(x => slack.includes(x.id))) assert.deepEqual([r.fresh.state, r.fresh.since, r.fresh.why], ['failing', '2026-12-09T13:30:00.000Z', 'timed out after 480 s']);
  assert.deepEqual(failed.health.find(h => h.source === 'slack').state, 'failing');
  assert.ok(people(failed).filter(x => !slack.includes(x.id)).every(r => r.fresh.state === 'ok' || r.fresh.source !== 'slack'), 'rows from other sources stay unmarked');
  assert.deepEqual(validateBriefing(failed), []);
});
