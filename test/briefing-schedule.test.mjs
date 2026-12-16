// The Schedule rules the user decided: which meeting is shown, which effort a meeting belongs to, and what its agenda says happened since the last meeting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseKeywords } from '../lib/briefing/meetingtopics.mjs';
import { fixtureInputs, fixtureBuild, section } from './briefing-helpers.mjs';

const BASE = fixtureInputs().calendar.data.events[0];
const meeting = (id, title, start, end) => ({ ...BASE, id, title, start, end, attendees: [], description: '', docs: [] });
const at = (now, events, extra = {}) => {
  const inputs = fixtureInputs();
  inputs.calendar.data.events = events;
  return section(fixtureBuild({ now: new Date(now), inputs, ...extra }), 'schedule').rows;
};

test('Look-ahead: the first meeting of the next working day shows only after the last meeting today is over; Saturday and Sunday show Monday', () => {
  const events = [
    meeting('f1', 'Friday late', '2026-12-11T20:00:00Z', '2026-12-11T21:00:00Z'), // 3 PM in New York
    meeting('s1', 'Saturday call', '2026-12-12T15:00:00Z', '2026-12-12T16:00:00Z'),
    meeting('m1', 'Monday first', '2026-12-14T14:00:00Z', '2026-12-14T14:30:00Z'),
    meeting('m2', 'Monday second', '2026-12-14T18:00:00Z', '2026-12-14T19:00:00Z'),
  ];
  const subjects = now => at(now, events).map(r => r.subject);
  assert.deepEqual(subjects('2026-12-11T15:00:00Z'), ['Friday late'], 'Friday 10 AM: Monday waits while a meeting is left today');
  assert.deepEqual(subjects('2026-12-11T21:30:00Z'), ['Monday first'], 'Friday 4:30 PM: today is over, Monday\'s first meeting only');
  assert.deepEqual(subjects('2026-12-12T14:00:00Z'), ['Saturday call'], 'a Saturday meeting still to come is shown on Saturday');
  assert.deepEqual(subjects('2026-12-12T22:00:00Z'), ['Monday first'], 'Saturday evening');
  assert.deepEqual(subjects('2026-12-13T17:00:00Z'), ['Monday first'], 'Sunday');
});

test('Keywords: a word in the meeting title names its effort, the longest phrase wins, an unknown effort or a note key is skipped', () => {
  const planning = [meeting('p1', 'Weekly planning', '2026-12-09T20:00:00Z', '2026-12-09T21:00:00Z')];
  const row = keywords => at('2026-12-09T15:00:00Z', planning, { meetingKeywords: parseKeywords(keywords) })[0];
  assert.equal(row({}).org, 'dialpad', 'no keyword: the title names no effort');
  const ada = row({ planning: 'ada-config-agent' });
  assert.equal(ada.org, 'ada', 'the keyword puts the meeting on the config agent effort');
  assert.ok(ada.detail.items.some(i => /Chat organization/.test(i.text)), 'and the effort\'s waiting cards become agenda bullets');
  assert.equal(row({ planning: 'dialtone-resizable', 'weekly planning': 'ada-config-agent' }).org, 'ada', 'the longer phrase wins');
  assert.equal(row({ planning: 'no-such-effort' }).org, 'dialpad', 'an effort the board does not have is skipped');
  assert.deepEqual(parseKeywords({ _about: 'a note', planning: 7, 'config agent': 'ada-config-agent' }).map(k => k.keyword), ['config agent']);
});

test('Agenda by effort: what was merged or closed on the effort since the last meeting with the same people, each citing its source; one group cannot crowd out the rest', () => {
  const inputs = fixtureInputs(); // the last Config Agent Sync recap with these people is Dec 2
  inputs.github.data.mergedPrs = [
    { org: 'ada', repo: 'AdaSupport/monorepo', number: 15801, title: 'feat: Add config agent page shell', mergedAt: '2026-12-08T20:00:00Z', url: 'https://github.com/AdaSupport/monorepo/pull/15801' },
    { org: 'ada', repo: 'AdaSupport/monorepo', number: 15790, title: 'fix: config agent empty state', mergedAt: '2026-11-30T20:00:00Z', url: 'https://github.com/AdaSupport/monorepo/pull/15790' },
    { org: 'dialpad', repo: 'dialpad/dialtone', number: 1800, title: 'fix(resizable): handle drag', mergedAt: '2026-12-08T21:00:00Z', url: 'https://github.com/dialpad/dialtone/pull/1800' },
  ];
  inputs.linear.data.completed = [{ id: 'AGI-9', title: 'Config agent launch checklist', completedAt: '2026-12-07T15:00:00Z', url: 'https://linear.app/x/AGI-9' }];
  const sync = section(fixtureBuild({ inputs }), 'schedule').rows.find(r => r.subject === 'Config Agent Sync');
  const mine = sync.detail.items.filter(i => /^(Merged|Closed)/.test(i.text));
  assert.deepEqual(mine.map(i => [i.text, i.source]), [['Merged Dec 8: Add config agent page shell', 'PR #15801']], 'one bullet: the group gets its turn; nothing before the Dec 2 meeting, nothing from another effort');
  assert.equal(mine[0].url, 'https://github.com/AdaSupport/monorepo/pull/15801');
  assert.ok(sync.detail.items.length <= 4 && sync.detail.items.every(i => i.source), 'every bullet cites a source');
  assert.ok(sync.sources.some(x => /merged since your last meeting/.test(x.rule)));
});
