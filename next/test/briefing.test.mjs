import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  agendaBullets, capFirst, capRows, cardIdFromHref, cellTitle, createOrderKeeper, dateLine, dayViewUrl, flagFrom, greeting, gridWeeks, holdingIdOf, initials, isMarked, levelFor,
  meetingTime, meetingWhen, mergeBriefing, notConnectedLine, orderRows, routedLine, sectionNote, sourceLines, yearCells, yearLevel,
} from '../src/lib/briefing.js';
import { healthNotices, rowFreshness } from '../src/lib/sourceHealth.js';

const row = (id, extra = {}) => ({ id, subject: id, rest: '', ...extra });

test('the briefing is on by default; ?briefing=0 turns it off and keeps it off, ?briefing=1 turns it back on', () => {
  assert.deepEqual(flagFrom('', null), { on: true, store: null });
  assert.deepEqual(flagFrom('?briefing=0', null), { on: false, store: '0' });
  assert.deepEqual(flagFrom('', '0'), { on: false, store: null });
  assert.deepEqual(flagFrom('?briefing=1', '0'), { on: true, store: '' });
  assert.deepEqual(flagFrom('?other=1', '1'), { on: true, store: null });
});

test('orderRows keeps existing rows in place, drops the gone, appends new ones in incoming order', () => {
  const rows = [row('c'), row('a'), row('new1'), row('b'), row('new2')];
  assert.deepEqual(orderRows(['a', 'b', 'gone', 'c'], rows).map(r => r.id), ['a', 'b', 'c', 'new1', 'new2']);
  assert.deepEqual(orderRows([], rows).map(r => r.id), ['c', 'a', 'new1', 'b', 'new2'], 'the first load keeps the builder order');
  assert.deepEqual(orderRows(['a'], []).map(r => r.id), []);
});

test('orderRows shows the new content of a row that keeps its place', () => {
  const out = orderRows(['a', 'b'], [row('b', { rest: ' new text' }), row('a')]);
  assert.deepEqual(out.map(r => r.id), ['a', 'b']);
  assert.equal(out[1].rest, ' new text');
});

test('mergeBriefing orders each section on its own and returns the order for the next refresh', () => {
  const first = { headline: { text: 'one' }, sections: [{ id: 'needs_you', rows: [row('a'), row('b')] }, { id: 'people', rows: [row('p1')] }], lastTwoWeeks: { orgs: [] } };
  const m1 = mergeBriefing({}, first);
  assert.deepEqual(m1.order, { needs_you: ['a', 'b'], people: ['p1'] });
  const second = { headline: { text: 'two' }, sections: [{ id: 'needs_you', rows: [row('z'), row('b'), row('a')] }, { id: 'people', rows: [row('p2'), row('p1')] }], lastTwoWeeks: { orgs: [{ org: 'ada' }] } };
  const m2 = mergeBriefing(m1.order, second);
  assert.deepEqual(m2.briefing.sections.map(s => s.rows.map(r => r.id)), [['a', 'b', 'z'], ['p1', 'p2']]);
  assert.equal(m2.briefing.headline.text, 'two', 'the headline updates in place');
  assert.equal(m2.briefing.lastTwoWeeks.orgs.length, 1, 'the grid updates in place');
  assert.deepEqual(m2.order, { needs_you: ['a', 'b', 'z'], people: ['p1', 'p2'] });
  assert.deepEqual(first.sections[0].rows.map(r => r.id), ['a', 'b'], 'the input is not changed');
});

test('mergeBriefing keeps the order of a section that is empty for a while', () => {
  const gone = mergeBriefing({ needs_you: ['a'] }, { sections: [{ id: 'needs_you', rows: [] }] });
  assert.deepEqual(gone.order.needs_you, []);
  const none = mergeBriefing({}, { sections: [{ id: 'needs_you' }] });
  assert.deepEqual(none.briefing.sections[0].rows, []);
});

test('meetingTime is in the given zone, with a day word only for another day', () => {
  const tz = 'America/New_York';
  const now = '2026-12-09T15:00:00.000Z'; // Wed 10:00 in New York
  assert.equal(meetingTime({ start: '2026-12-09T15:30:00.000Z' }, now, tz), '10:30 AM');
  assert.equal(meetingTime({ start: '2026-12-10T14:00:00.000Z' }, now, tz), 'Tomorrow 9:00 AM');
  assert.equal(meetingTime({ start: '2026-12-14T14:00:00.000Z' }, now, tz), 'Mon 9:00 AM');
  assert.equal(meetingTime({ start: '2026-12-10T04:30:00.000Z' }, '2026-12-10T03:30:00.000Z', tz), '11:30 PM', 'the day is the New York day, not the UTC one');
  assert.equal(meetingTime(null, now, tz), '');
  assert.equal(meetingTime({ start: 'nope' }, now, tz), '');
});

test('meetingWhen drops AM in the morning and keeps PM, with a day word only for another day', () => {
  const tz = 'America/New_York', now = '2026-12-09T15:00:00.000Z';
  assert.deepEqual(meetingWhen({ start: '2026-12-09T15:30:00.000Z' }, now, tz), { time: '10:30', day: '' });
  assert.deepEqual(meetingWhen({ start: '2026-12-09T18:30:00.000Z' }, now, tz), { time: '1:30 PM', day: '' });
  assert.deepEqual(meetingWhen({ start: '2026-12-10T14:00:00.000Z' }, now, tz), { time: '9:00', day: 'Tomorrow' });
  assert.deepEqual(meetingWhen(null, now, tz), { time: '', day: '' });
});

test('capFirst capitalizes a lower-case first word and leaves names alone', () => {
  assert.equal(capFirst('config agent'), 'Config agent');
  assert.equal(capFirst('iOS Weekly Sync'), 'iOS Weekly Sync');
  assert.equal(capFirst(''), '');
});

test('the greeting follows the local hour and drops the comma without a name', () => {
  assert.equal(greeting(9, 'Josh'), 'Good morning, Josh.');
  assert.equal(greeting(12, 'Josh'), 'Good afternoon, Josh.');
  assert.equal(greeting(17, null), 'Good evening.');
  assert.equal(greeting(2, ''), 'Good evening.');
});

test('the date line and the day view use the given zone', () => {
  const ms = Date.parse('2026-12-10T03:40:00Z'); // still Dec 9 in New York
  assert.equal(dateLine(ms, 'America/New_York'), 'Wednesday, Dec 9 \u00b7 10:40 PM');
  assert.equal(dayViewUrl(ms, 'America/New_York'), 'https://calendar.google.com/calendar/u/0/r/day/2026/12/9');
});

test('initials come from the first and last word of the name', () => {
  assert.equal(initials('Ana Lee'), 'AL');
  assert.equal(initials('  ana  maria  lee '), 'AL');
  assert.equal(initials('Prince'), 'P');
  assert.equal(initials(''), '?');
  assert.equal(initials(null), '?');
});

test('a not connected section reads exactly "Not connected: a, b"; empty shows its line; rows show nothing extra', () => {
  assert.equal(notConnectedLine(['Ada calendar', 'Ada Slack']), 'Not connected: Ada calendar, Ada Slack');
  assert.deepEqual(sectionNote({ status: 'not_connected', notConnected: ['Ada Slack'], rows: [] }), { kind: 'not_connected', text: 'Not connected: Ada Slack' });
  assert.deepEqual(sectionNote({ status: 'empty', emptyLine: 'Nothing to prepare', rows: [] }), { kind: 'empty', text: 'Nothing to prepare' });
  assert.deepEqual(sectionNote({ status: 'ok', rows: [row('a')] }), { kind: 'rows', text: '' });
  assert.deepEqual(sectionNote({ status: 'empty', rows: [] }), { kind: 'empty', text: 'Nothing here' }, 'a missing emptyLine does not leave a blank');
});

test('agendaBullets keeps the server\'s order and every kind of bullet with its source, at most the limit', () => {
  const items = ['q', 'a', 'b', 'c', 'd'].map((t, i) => ({ text: t, url: null, kind: i ? 'agenda' : 'question', source: `s${i}` }));
  assert.deepEqual(agendaBullets({ detail: { items } }).map(i => [i.text, i.source]), [['q', 's0'], ['a', 's1'], ['b', 's2'], ['c', 's3']]);
  assert.deepEqual(agendaBullets({}), []);
});

test('cardIdFromHref reads a board card link and leaves every other link external', () => {
  assert.equal(cardIdFromHref('#card=s8', 'http://127.0.0.1:4177'), 's8');
  assert.equal(cardIdFromHref('/#card=decision%3A2026-11-19%2Flint-chips', 'http://127.0.0.1:4177'), 'decision:2026-11-19/lint-chips');
  assert.equal(cardIdFromHref('http://127.0.0.1:4177/#card=s8', 'http://127.0.0.1:4177'), 's8');
  assert.equal(cardIdFromHref('http://localhost:4177/#card=s8', 'http://127.0.0.1:4177'), '', 'another origin is a different page');
  assert.equal(cardIdFromHref('https://github.com/dialpad/dialtone/pull/1', 'http://127.0.0.1:4177'), '');
  assert.equal(cardIdFromHref(null, 'http://127.0.0.1:4177'), '');
  assert.equal(cardIdFromHref('https://example.com/#card=x', 'http://127.0.0.1:4177'), '');
});

test('levelFor gives five levels, zero only for none, and a lone item is not the darkest', () => {
  assert.equal(levelFor(0, 8), 0);
  assert.equal(levelFor(1, 8), 1);
  assert.equal(levelFor(3, 8), 2);
  assert.equal(levelFor(5, 8), 3);
  assert.equal(levelFor(8, 8), 4);
  assert.equal(levelFor(1, 1), 1, 'a quiet two weeks does not paint one item as the busiest day');
  assert.equal(levelFor(4, 4), 4);
});

test('gridWeeks lays 14 days in week columns, Monday on top, padded with empty cells, counts are prs + tickets', () => {
  const days = [];
  for (let d = 26; d <= 30; d++) days.push({ date: `2026-11-${d}`, prs: d === 26 ? 1 : 0, tickets: d === 26 ? 2 : 0 });
  for (let d = 1; d <= 9; d++) days.push({ date: `2026-12-0${d}`, prs: 0, tickets: d === 3 ? 1 : 0 });
  const g = gridWeeks(days);
  assert.equal(days.length, 14);
  assert.equal(g.weeks.length, 3);
  assert.ok(g.weeks.every(w => w.length === 7));
  const flat = g.weeks.flat().filter(Boolean);
  assert.equal(flat.length, 14);
  assert.equal(g.weeks[0][3].date, '2026-11-26', 'Thursday is the fourth row');
  assert.deepEqual(g.weeks[0].map(c => c && c.date), [null, null, null, '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'], 'Monday to Wednesday of the first week are before the range');
  assert.deepEqual(g.weeks[2].map(c => c && c.date), ['2026-12-07', '2026-12-08', '2026-12-09', null, null, null, null], 'the last week stops at today');
  assert.equal(g.weeks[1][0].date, '2026-11-30', 'Monday starts the second column');
  assert.equal(g.weeks[0][3].count, 3);
  assert.equal(g.weeks[0][3].level, 3);
  assert.equal(g.weeks[1][3].level, 1, '1 item is the lightest shade');
  assert.equal(g.max, 3);
  assert.deepEqual(gridWeeks([]).weeks, []);
});

test('cellTitle gives the date and both numbers in words', () => {
  assert.equal(cellTitle({ date: '2026-11-26', prs: 1, tickets: 2 }), 'Thu Nov 26: 1 PR merged, 2 tickets closed');
  assert.equal(cellTitle({ date: '2026-11-27', prs: 0, tickets: 0 }), 'Fri Nov 27: nothing');
  assert.equal(cellTitle({ date: '2026-11-28', prs: 2, tickets: 1 }), 'Sat Nov 28: 2 PRs merged, 1 ticket closed');
});

test('routedLine says where the note went, with the effort name from the topic map', () => {
  const topicMap = { topics: [{ id: 'ada-config-agent', name: 'config agent', streamId: 'ada-config-agent' }] };
  assert.equal(routedLine({ ok: true, routedTo: 'holding' }, topicMap), 'Saved to Holding');
  assert.equal(routedLine({ ok: true, routedTo: 'effort', effortId: 'ada-config-agent' }, topicMap), 'Sent to config agent');
  assert.equal(routedLine({ ok: true, routedTo: 'effort', effortId: 'other' }, topicMap), 'Sent to other');
  assert.equal(routedLine({ ok: true, routedTo: 'effort' }, null), 'Sent to the effort');
  assert.equal(routedLine({ ok: false, error: 'text is empty' }, topicMap), 'Not sent: text is empty');
  assert.equal(routedLine({ ok: false }, topicMap), 'Not sent. Try again.');
});

test('holdingIdOf finds the holding entry a Holding row stands for', () => {
  const holding = [{ id: 'h_1', text: 'ask Ana' }, { id: 'h_2', text: 'ask Bo' }];
  assert.equal(holdingIdOf(row('h_2'), holding), 'h_2');
  assert.equal(holdingIdOf(row('holding:h_1'), holding), 'h_1');
  assert.equal(holdingIdOf(row('nope'), holding), null);
  assert.equal(holdingIdOf(row('h_1'), undefined), 'h_1', 'a row id that looks like a holding id works without the list');
});

// The fixtures stand in for the builder's output (briefing/CONTRACT.md section 4): they must keep its shape, and the copies the page serves must match.
const fixture = (dir, name) => readFileSync(new URL(`${dir}${name}`, import.meta.url), 'utf8');
for (const [name, copy] of [['briefing.json', 'briefing-fixture.json'], ['briefing-sparse.json', 'briefing-fixture-sparse.json']]) {
  test(`${name} keeps the contract shape and its public copy is identical`, () => {
    const b = JSON.parse(fixture('./fixtures/', name));
    assert.deepEqual(b.sections.map(s => s.id), ['needs_you', 'schedule', 'people', 'milestones', 'pushing', 'holding', 'last_two_weeks']);
    for (const s of b.sections) {
      if (s.status === 'not_connected') assert.ok(s.notConnected.length && !s.rows.length, `${s.id}: no rows when not connected`);
      for (const r of s.rows) assert.ok(r.sources.length && r.sources.every(x => x.rule), `${s.id}/${r.id} needs a source rule`);
    }
    const rows = id => b.sections.find(s => s.id === id).rows;
    assert.ok(rows('needs_you').length <= b.limits.needs_you && rows('people').length <= b.limits.people && rows('pushing').length <= b.limits.pushing);
    assert.ok(rows('people').filter(r => r.person.noReplyNeeded).length <= b.limits.noReplyNeeded);
    assert.ok(rows('schedule').every(r => agendaBullets(r, 99).length <= b.limits.agenda_per_meeting));
    assert.ok(b.lastTwoWeeks.orgs.every(o => o.days.length === 14));
    assert.equal(fixture('../public/', copy), fixture('./fixtures/', name));
  });
}

test('sourceLines: a refreshed source says how long ago, a failing one says since when and why, a never-fetched one says not connected', () => {
  const now = Date.parse('2026-12-10T16:00:00Z');
  const table = [
    { source: 'calendar', org: 'dialpad', fetchedAt: '2026-12-10T15:48:00Z', staleSince: null },
    { source: 'calendar', org: 'ada', fetchedAt: null, staleSince: null },
    { source: 'slack', org: 'dialpad', fetchedAt: '2026-12-10T13:00:00Z', staleSince: '2026-12-10T14:30:00Z', refreshError: 'timed out after 480 s' },
    { source: 'github', org: 'dialpad', fetchedAt: '2026-12-10T15:59:00Z' },
  ];
  const lines = Object.fromEntries(sourceLines(table, now).map(l => [l.source, l]));
  assert.deepEqual([lines.calendar.stale, lines.calendar.text], [false, 'As of 10:48 AM, 12 min ago']);
  assert.equal(lines.slack.stale, true);
  assert.equal(lines.slack.text, 'Stale since Thu 9:30 AM, last refreshed 3 h ago: timed out after 480 s');
  assert.equal(lines.drive.text, 'Not connected');
  assert.equal(lines.github.text, 'As of 10:59 AM, just now', 'GitHub, Linear and Jira are listed too, each with its as-of time');
});

test('sourceLines: a refreshed source says which way it was read, direct or a connector run', () => {
  const now = Date.parse('2026-12-10T16:00:00Z');
  const table = [{ source: 'calendar', org: 'dialpad', fetchedAt: '2026-12-10T15:58:00Z', path: 'direct' }, { source: 'slack', org: 'dialpad', fetchedAt: '2026-12-10T15:00:00Z', path: 'connector' }];
  const lines = Object.fromEntries(sourceLines(table, now).map(l => [l.source, l]));
  assert.equal(lines.calendar.text, 'As of 10:58 AM, 2 min ago (direct)');
  assert.equal(lines.slack.text, 'As of 10:00 AM, 60 min ago (connector run)');
});

test('sourceLines: a source being refreshed says so and keeps the age of what is shown; a queued one waits', () => {
  const now = Date.parse('2026-12-10T16:00:00Z');
  const table = [{ source: 'calendar', org: 'dialpad', fetchedAt: '2026-12-10T15:20:00Z' }, { source: 'slack', org: 'dialpad', fetchedAt: '2026-12-10T15:20:00Z' }];
  const lines = Object.fromEntries(sourceLines(table, now, 'America/New_York', [{ source: 'calendar', state: 'running' }, { source: 'slack', state: 'queued' }]).map(l => [l.source, l]));
  assert.equal(lines.calendar.text, 'Refreshing calendar… (shown: 40 min ago)'); assert.equal(lines.calendar.refreshing, true);
  assert.equal(lines.slack.text, 'Waiting to refresh (shown: 40 min ago)');
});

test('row order: a poll never moves a row, opening the panel ranks again; new rows arrive at the end, a returning row too', () => {
  const sec = ids => ({ sections: [{ id: 'people', rows: ids.map(id => row(id)) }] });
  const ids = b => b.sections[0].rows.map(r => r.id);
  const keeper = createOrderKeeper();
  assert.deepEqual(ids(keeper.merge(sec(['a', 'b', 'c']))), ['a', 'b', 'c'], 'the first read after opening takes the server order');
  assert.deepEqual(ids(keeper.merge(sec(['c', 'b', 'a', 'd']))), ['a', 'b', 'c', 'd'], 'a poll keeps the order and puts the new row last');
  assert.deepEqual(ids(keeper.merge(sec(['c', 'a', 'd']))), ['a', 'c', 'd'], 'a row that left is dropped, the rest stay');
  assert.deepEqual(ids(keeper.merge(sec(['b', 'd', 'a', 'c']))), ['a', 'c', 'd', 'b'], 'a row that came back arrives at the end');
  keeper.reset();
  assert.deepEqual(ids(keeper.merge(sec(['c', 'b', 'a', 'd']))), ['c', 'b', 'a', 'd'], 'opening the panel again re-ranks');
});

test('a row marked as read is hidden until a message newer than the one seen arrives', () => {
  const r = { id: 'person_1', latestAt: '2026-12-09T13:00:00.000Z' };
  const marks = { person_1: Date.parse('2026-12-09T13:00:00.000Z') };
  assert.equal(isMarked(r, marks), true);
  assert.equal(isMarked({ ...r, latestAt: '2026-12-09T13:00:01.000Z' }, marks), false, 'newer message: the row is back');
  assert.equal(isMarked({ id: 'person_2', latestAt: r.latestAt }, marks), false, 'another row is not marked');
  assert.equal(isMarked(r, {}), false);
  assert.equal(isMarked({ id: 'person_1', latestAt: null }, marks), true, 'a row with no message time stays out once marked');
});

test('the Queue shows eight rows and folds the rest; opening it shows them all', () => {
  const rows = Array.from({ length: 11 }, (_, i) => row(`r${i}`));
  assert.deepEqual([capRows(rows).rows.length, capRows(rows).hidden], [8, 3]);
  assert.deepEqual(capRows(rows).rows.map(r => r.id), rows.slice(0, 8).map(r => r.id), 'the first eight, in order');
  assert.deepEqual([capRows(rows, 8, true).rows.length, capRows(rows, 8, true).hidden], [11, 0]);
  assert.deepEqual([capRows(rows.slice(0, 8)).rows.length, capRows(rows.slice(0, 8)).hidden], [8, 0], 'exactly eight: nothing to fold');
});

// ---------- freshness and the failing-source toast ----------
const failing = (source, label, since, why = 'timed out') => ({ source, label, state: 'failing', asOf: '2026-12-10T15:02:00Z', since, why });
test('a row says when its source was checked; a row whose source could not be checked is dimmed and says since when, never hidden', () => {
  const ok = rowFreshness({ source: 'slack', label: 'Slack', state: 'ok', asOf: '2026-12-10T15:02:00Z' }, 'America/New_York', Date.parse('2026-12-10T18:00:00Z'));
  assert.deepEqual([ok.text, ok.dim], ['as of 10:02 AM', false]);
  assert.equal(rowFreshness({ source: 'linear', label: 'Linear', state: 'stale', asOf: '2026-12-10T15:02:00Z' }, 'America/New_York', Date.parse('2026-12-16T18:00:00Z')).text, 'Linear not checked recently, as of Dec 10, 10:02 AM', 'an old check names its day');
  const bad = rowFreshness({ source: 'slack', label: 'Slack', state: 'failing', asOf: '2026-12-10T15:02:00Z', since: '2026-12-10T15:30:00Z', why: 'token expired' }, 'America/New_York', Date.parse('2026-12-10T18:00:00Z'));
  assert.deepEqual([bad.dim, bad.text], [true, 'Could not check Slack since 10:30 AM, as of 10:02 AM: token expired']);
  assert.equal(rowFreshness(null), null, 'a row from the board itself is live and says nothing');
});

test('one toast per failing source, not per attempt: more failed attempts in the same streak are the same notice; a source that is fine has none; each carries Reconnect and no token', () => {
  const one = healthNotices([failing('github', 'GitHub', '2026-12-10T15:10:00Z', 'attempt 1'), { source: 'slack', label: 'Slack', state: 'ok', asOf: '2026-12-10T15:02:00Z' }, { source: 'drive', label: 'Drive', state: 'off' }], 'America/New_York');
  assert.deepEqual(one.map(n => n.source), ['github']);
  const later = healthNotices([failing('github', 'GitHub', '2026-12-10T15:10:00Z', 'attempt 7: another error')], 'America/New_York');
  assert.equal(later[0].id, one[0].id, 'a dismissal of the first notice still holds');
  assert.notEqual(healthNotices([failing('github', 'GitHub', '2026-12-10T18:00:00Z')], 'America/New_York')[0].id, one[0].id, 'a new failure after a good check shows again');
  assert.equal(healthNotices([failing('github', 'GitHub', '2026-12-10T15:10:00Z'), failing('github', 'GitHub', '2026-12-10T15:20:00Z')]).length, 1);
  assert.ok(one[0].reconnect.command && !/ghp_|Bearer|lin_api_/.test(JSON.stringify(one)), 'the notice names a command, never a token');
});

test('year chart: fixed count thresholds give five levels, and each cell dates from the first column\'s Sunday', () => {
  assert.deepEqual([0, 1, 4, 5, 9, 10, 19, 20, 400].map(yearLevel), [0, 1, 1, 2, 2, 3, 3, 4, 4]);
  const cells = yearCells({ from: '2025-12-14', weeks: [[null, null, null, 2, 0, 0, 0], [22, 0, 0, 0, 0, 0, 12]] });
  assert.equal(cells.length, 2);
  assert.deepEqual(cells[0].map(c => c && c.date), [null, null, null, '2025-12-17', '2025-12-18', '2025-12-19', '2025-12-20']);
  assert.deepEqual(cells[1][0], { date: '2025-12-21', count: 22, level: 4 });
  assert.deepEqual(cells[1][6], { date: '2025-12-27', count: 12, level: 3 });
  assert.deepEqual(yearCells(null), []);
});
