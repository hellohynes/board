import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripTitle, plainTitle, shortPhrase, firstSentence, outcomeSentence, milestoneName, slugPhrase, loginToName, joinNames, deadlineOf } from '../lib/briefing/language.mjs';

test('a title loses its commit prefix, ticket keys, PR numbers and a truncated last word', () => {
  assert.equal(stripTitle('fix(combobox-multi-select): DLT-4008 lay out chips and text in one wrapping row inside DtInput'), 'lay out chips and text in one wrapping row inside DtInput');
  assert.equal(stripTitle('NO-JIRA: Add jira-cli guidance for smart links'), 'Add jira-cli guidance for smart links');
  assert.equal(stripTitle('INFRA-21983: Add the errtrack skill (#412)'), 'Add the errtrack skill');
  assert.equal(stripTitle('feat!: AGI-8259 Keep a Banner action with an unset…'), 'Keep a Banner action with an');
  assert.equal(plainTitle('fix(vue): DLT-4050 trade resizable resizePanel space only with the panel across the handle', 40), 'trade resizable resizePanel space only');
  assert.doesNotMatch(plainTitle('chore(deps): bump DLT-1 and AGI-77 together'), /[A-Z]+-\d+|chore|\(/);
});

test('shortening cuts at a clause or a word, drops a dangling small word, and never adds an ellipsis', () => {
  assert.equal(shortPhrase('Add jira-cli guidance for smart links, comment edits, and Markdown bugs', 45), 'Add jira-cli guidance for smart links');
  assert.equal(shortPhrase('lay out chips and text in one wrapping row inside DtInput', 48), 'lay out chips and text in one wrapping row');
  assert.equal(shortPhrase('short one', 40), 'short one');
  assert.doesNotMatch(shortPhrase('a'.repeat(30) + ' ' + 'b'.repeat(30), 40), /…/);
});

test('a sentence is quoted only whole: the first sentence or two that fit, else nothing', () => {
  assert.equal(firstSentence("I'm helping the ADA team hire the Sr. Designer. Do you think we could talk about it this week, and who else should join the loop for this?", 60), "I'm helping the ADA team hire the Sr. Designer");
  assert.equal(firstSentence('The four Unit Tests failures come from staging, not this push. #1794 and #1796 merged today with tests that call resizePanel.', 70), 'The four Unit Tests failures come from staging, not this push');
  assert.equal(firstSentence('x'.repeat(200), 100), null);
  assert.equal(firstSentence('Is this <!-- hidden --> fine?', 40), 'Is this fine?');
});

test('a stream next line becomes one short plain outcome: no owner label, hash, port, card id, path, lead id or parenthetical', () => {
  const o = next => outcomeSentence(next, { today: '2026-12-09' });
  assert.equal(o('User, 2026-12-09 evening: answer cards onboarding-r9 (14 calls incl. starter go/no-go), chat-organization-r7 (10 calls, replaces r6; then send Figma layout), layout-framework (4 calls); review LOOP-4418 preview on :7300 (branch jh/LOOP-4418 rebased, head 41f35d2ed89, local). Nothing running; all leads done. GA is 2026-12-14.'), 'answer the open cards, since GA is Monday');
  assert.equal(o('User: answer decision page edit-hours-review (round 2: Part A beta check on :9000, Part B prototype on :7310, 6 questions). Then lead builds it.'), 'answer the open decision page');
  assert.equal(o('User: merge #1810 (head e79f32ee9, approved; comment fix pushed 2026-12-09, CodeRabbit re-review pending); #1788 to #1791 are merged. Then lead t273 starts slice 6 (DLT-4053).'), 'merge the PR');
  assert.equal(o('User: read styled-wrapper audit (sessions/2026-12-09/ada/styled-wrapper-audit/report.md, 4 questions; nothing changes before Monday) and Page vs PageShell report; say whether to assign AGI-8213.'), 'read styled-wrapper audit and Page vs PageShell report');
  assert.equal(o('User: say yes to a DP ticket for the Edit hours popover rebuild (local branch NO-JIRA-edit-hours-dialtone, lead t28c, paused) and review it on the beta page (needs :9000 and a beta sign-in) ...'), 'say yes to a DP ticket for the Edit hours popover rebuild and review it on the beta page');
  assert.equal(o('User: say yes to a DP ticket for the rebuild (lead t28c). web-clients #3649 and firespotter #88156 are merged.'), 'say yes to a DP ticket for the rebuild');
  assert.equal(o('User: review the layout, e.g. the header, then approve it. Later more.'), 'review the layout, e.g. the header, then approve it');
  assert.equal(o('Next: Nobody: paused by the user.'), '');
  assert.equal(o('PAUSED 2026-12-09 for machine sleep. User: after resume, approve the push'), '');
  const long = o('User: ' + 'review the proposal and plan the next steps with everyone on the team '.repeat(4));
  assert.ok(long.length <= 120 && !/…/.test(long));
});

test('a milestone is named the way it is said: no phase code, numbering or colon tail in the short form', () => {
  assert.equal(milestoneName('Solutions consolidation P0: Contain', { short: true }), 'Solutions consolidation');
  assert.equal(milestoneName('Release 1 · The variable editor and confidential values'), 'The variable editor and confidential values');
  assert.equal(milestoneName('M2 · Ground and gate'), 'Ground and gate');
  assert.equal(milestoneName('1. #alerts is high signal'), '#alerts is high signal');
  assert.equal(milestoneName('Cycle 4'), 'Cycle 4');
});

test('a card id becomes the name of what it asks about', () => {
  assert.equal(slugPhrase('decision:2026-12-08/chat-organization'), 'chat organization');
  assert.equal(slugPhrase('decision:2026-12-08/onboarding-spike'), 'onboarding');
  assert.equal(slugPhrase('decision:2026-12-09/chat-organization-r7'), 'chat organization');
  assert.equal(slugPhrase('decision:2026-12-09/edit-hours-review'), 'edit hours');
  assert.equal(slugPhrase('decision:2026-12-09/layout-rev2'), 'layout');
});

test('a deadline is a date or a weekday, the nearest one that has not passed; a weekday alone is its next occurrence', () => {
  assert.deepEqual(deadlineOf('GA is Monday 2026-12-14.', '2026-12-10'), { word: 'GA', date: '2026-12-14' });
  assert.deepEqual(deadlineOf('GA is Monday.', '2026-12-10'), { word: 'GA', date: '2026-12-14' });
  assert.deepEqual(deadlineOf('GA is Thursday.', '2026-12-10'), { word: 'GA', date: '2026-12-10' }, 'today counts');
  assert.deepEqual(deadlineOf('launch is 2026-12-20, GA is 2026-12-14', '2026-12-10'), { word: 'GA', date: '2026-12-14' });
  assert.equal(deadlineOf('GA is 2026-12-01.', '2026-12-10'), null, 'a past date is no deadline');
  assert.equal(deadlineOf('nothing due', '2026-12-10'), null);
});

test('a login becomes a person name: a known name wins, else a readable form without the company suffix', () => {
  const known = ['Francis Rupert', 'Alex Vukadinovic', 'Fabian Balboa'];
  assert.equal(loginToName('francisrupert', { known }), 'Francis Rupert');
  assert.equal(loginToName('avukadin', { known }), 'Alex Vukadinovic');
  assert.equal(loginToName('fbalboaDialpad', { known }), 'Fabian Balboa');
  assert.equal(loginToName('dialpad-kartikdeshpande', { known }), 'Kartikdeshpande');
  assert.equal(loginToName('jessefeng-ada', { known }), 'Jessefeng');
  assert.equal(loginToName('maxhumberstone-dp', { known }), 'Maxhumberstone');
  assert.equal(loginToName('danil_redko', { known }), 'Danil Redko');
  assert.equal(loginToName('Maiesandi-Dialpad', { known }), 'Maiesandi');
  assert.equal(loginToName('x', { known, names: { x: 'Real Name' } }), 'Real Name');
});

test('names join as a spoken list', () => {
  assert.equal(joinNames(['Sarah']), 'Sarah');
  assert.equal(joinNames(['Sarah', 'Alex']), 'Sarah and Alex');
  assert.equal(joinNames(['Sarah', 'Alex', 'Michele']), 'Sarah, Alex and Michele');
});
