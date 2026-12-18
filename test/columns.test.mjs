import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveColumn, applyColumns, allLinkedFinished } from '../lib/placement.mjs';
import { agentCards, selectAgents } from '../lib/columns.mjs';
import { tmpdir } from 'node:os';
import { createDeriver, changesBy } from '../lib/derive.mjs';

const NOW_MS = Date.parse('2026-11-17T12:00:00Z'), daysAgo = n => new Date(NOW_MS - n * 864e5).toISOString();
const pr = (state, extra = {}) => ({ state, mergeable: null, checks: { pass: 5, fail: 0, pending: 0 }, updatedAt: daysAgo(1), ...extra });
const live = { prs: {
  'o/r#1': pr('merged'), 'o/r#2': pr('closed'), 'o/r#3': pr('open', { draft: true }),
  'o/r#4': pr('approved', { mergeState: 'CLEAN', mergeable: true }),
  'o/r#5': pr('changes', { changesBy: 'automated review', mergeState: 'BLOCKED', updatedAt: daysAgo(2) }),
  'o/r#6': pr('changes', { changesBy: 'human', updatedAt: daysAgo(20) }),
  'o/r#7': pr('open', { mergeState: 'DIRTY', mergeable: false }),
  'o/r#8': pr('open', { checks: { pass: 3, fail: 1, pending: 0 }, mergeState: 'UNSTABLE' }),
  'o/r#9': pr('open', { mergeState: 'BLOCKED' }),
  'o/r#10': pr('open', { checks: { pass: 3, fail: 0, pending: 2 }, mergeState: 'UNSTABLE' }),
  'o/r#11': pr('approved', { mergeState: 'BLOCKED', checks: { pass: 3, fail: 0, pending: 2 } }),
  'o/r#12': pr('approved', { mergeState: 'DIRTY', mergeable: false }),
  'o/r#13': pr('approved', { mergeState: 'BEHIND' }),
  'o/r#14': pr('approved', { mergeable: true }),
  'o/r#15': pr('open', { checks: { pass: 3, fail: 1, pending: 0 }, draft: true }),
  'o/r#16': pr('approved', { mergeState: 'CLEAN', mergeable: true, checks: { pass: 3, fail: 0, pending: 7 } }),
  'o/r#17': pr('approved', { mergeState: 'CLEAN', mergeable: true, checks: { pass: 3, fail: 2, pending: 7 } }) },
  agents: { t1: { state: 'working' }, t2: { state: 'idle' }, t3: { state: 'blocked' }, t4: { state: 'done' }, t5: { state: 'gone' } } };
const card = (prs = [], terminal, extra = {}) => ({ id: 'c', col: 'building', status: 'Working', prs: prs.map(n => ({ n, repo: 'o/r', state: 'open' })), terminal, ...extra });
const d = (prs, terminal, extra) => deriveColumn(card(prs, terminal, extra), live, NOW_MS);
const row = (x, col, status, from) => { assert.equal(x.col, col); assert.equal(x.status, status); if (from) assert.match(x.from, from); };

test('PR table: every row of the column rules', () => {
  row(d([1]), 'done', 'Done', /PR #1 merged/);
  row(d([2]), 'done', 'Closed, not merged', /PR #2 closed/);
  row(d([3]), 'review', 'Draft, awaiting review', /draft with no agent working/);
  row(d([15]), 'review', 'Draft, awaiting review');                    // failing checks do not make a draft Working
  row(d([3], 't1'), 'progress', 'Working', /agent is working/);        // a draft with an agent on the card stays Working
  row(d([3], 't2'), 'review', 'Draft, awaiting review');               // an idle agent is not working
  row(d([4]), 'review', 'Ready to merge', /approved and mergeable/);
  row(d([14]), 'review', 'Ready to merge');                                  // no mergeState yet: mergeable=true counts as clean
  row(d([5]), 'progress', 'Changes requested', /changes requested by automated review/); assert.equal(d([5]).blockedBy, 'automated review'); assert.equal(d([5]).stale, undefined);
  row(d([6]), 'progress', 'Changes requested', /by human.*20 days \(stale\)/); assert.equal(d([6]).blockedBy, 'human'); assert.equal(d([6]).stale, true);
  row(d([7]), 'progress', 'Conflicts', /merge conflicts/);
  row(d([8]), 'progress', 'Checks failing', /failing checks/);
  row(d([9]), 'review', 'Awaiting review');                            // open, no decision, merge blocked only by the missing review
  row(d([10]), 'review', 'Awaiting review');                           // checks pending
  row(d([11]), 'review', 'Approved, waiting for checks');
  row(d([12]), 'progress', 'Conflicts');                                  // approved but conflicting needs the author
  row(d([13]), 'review', 'Approved, not mergeable yet');
  // CLEAN counts required checks only: an optional check still running or failing must not read as Mergeable
  row(d([16]), 'review', 'Approved, checks running', /checks are still running/);
  row(d([17]), 'review', 'Approved, checks failing', /a check is failing/);   // failing wins over running
});

test('stale applies to the Needs changes column only', () => {
  const old = { prs: { 'o/r#1': pr('open', { updatedAt: daysAgo(40) }), 'o/r#2': pr('open', { mergeable: false, updatedAt: daysAgo(40) }), 'o/r#3': pr('open', { mergeable: false, updatedAt: daysAgo(14) }) } };
  assert.equal(deriveColumn(card([1]), old, NOW_MS).stale, undefined, 'an old PR that just awaits review is not stale');
  assert.equal(deriveColumn(card([2]), old, NOW_MS).stale, true);
  assert.equal(deriveColumn(card([3]), old, NOW_MS).stale, undefined, 'exactly 14 days is not over 14');
});

test('several PRs: all merged -> Done; any open decides; the furthest-behind open PR wins', () => {
  row(d([1, 1]), 'done', 'Done');
  row(d([1, 2]), 'done', 'Done', /merged/);                           // merged plus closed, none open
  row(d([2, 2]), 'done', 'Closed, not merged');
  row(d([1, 6]), 'progress', 'Changes requested');                        // one merged, one open: the open one decides
  row(d([2, 9]), 'review', 'Awaiting review');
  row(d([4, 9]), 'review', 'Awaiting review');                         // ready + review -> review
  row(d([4, 4]), 'review', 'Ready to merge');
  row(d([4, 16]), 'review', 'Approved, checks running');              // one PR still running speaks for the card, whatever order they are listed in
  row(d([16, 4]), 'review', 'Approved, checks running');
  row(d([16, 17]), 'review', 'Approved, checks failing');
  row(d([4, 17, 16]), 'review', 'Approved, checks failing');
  row(d([4, 7, 9]), 'progress', 'Conflicts');
  row(d([3, 9], 't1'), 'progress', 'Working');                        // a draft with its agent working is furthest behind
  assert.equal(d([3, 9]).col, 'review', 'a draft and an open PR, nobody working: both are in review');
  assert.equal(d([99]).col, 'review', 'a PR with no live data but last seen open goes to review, never Done');
  const lastSeenMerged = deriveColumn({ ...card([99]), prs: [{ n: 99, repo: 'o/r', state: 'merged' }] }, live, NOW_MS);
  assert.equal(lastSeenMerged.col, 'done', 'unknown to live but last seen merged: finished and marked stale'); assert.equal(lastSeenMerged.stale, true);
});

test('terminals: working -> Building, finished terminal -> Idle, a PR beats the terminal', () => {
  assert.equal(d([], 't1').col, 'progress');
  for (const t of ['t2', 't3', 't4']) assert.equal(d([], t).col, 'todo');
  assert.equal(d([], 't5', { col: 'building' }).col, 'todo'); assert.match(d([], 't5', { col: 'building' }).from, /ended/);
  assert.equal(d([], 't5', { col: 'idle' }), null, 'a gone terminal moves only a card that claims to be Building');
  assert.equal(d([], 't5', { col: 'done' }), null);
  assert.equal(d([9], 't1').col, 'review');
  assert.equal(d([], undefined), null);
});

test('applyColumns: evidence beats the stored col; pin and terminal-only moves out of done are left alone', () => {
  const cs = [{ ...card([1]), id: 'a' }, { ...card([1]), id: 'b', pin: true }, { ...card([1]), id: 'w', col: 'waiting' }, { ...card([], 't1'), id: 'd', col: 'done', status: 'Done' }, { ...card([], 't2'), id: 'i' },
    { ...card([6]), id: 'n', col: 'review', status: 'Awaiting review' }, { ...card([2]), id: 'x', col: 'review', status: 'Awaiting review' }, { ...card([5]), id: 'p', pin: true, col: 'review' }];
  const by = Object.fromEntries(applyColumns(cs, live, NOW_MS).map(c => [c.id, c]));
  assert.equal(by.a.col, 'done'); assert.equal(by.a.status, 'Done'); assert.equal(by.a.colFrom, 'PR #1 merged'); assert.equal(by.a.colHand, 'building');
  assert.equal(by.b.col, 'progress'); assert.equal(by.b.colFrom, undefined);
  assert.equal(by.w.col, 'done', 'a Waiting card with no options whose PR merged is finished'); assert.equal(by.d.col, 'done'); assert.equal(by.i.col, 'todo'); assert.equal(by.i.status, 'Parked');
  assert.equal(by.n.col, 'progress'); assert.equal(by.n.status, 'Changes requested'); assert.equal(by.n.stale, true); assert.equal(by.n.blockedBy, 'human'); assert.equal(by.n.colHand, 'review');
  assert.equal(by.x.col, 'done'); assert.equal(by.x.status, 'Closed, not merged'); assert.match(by.x.colFrom, /PR #2 closed/);
  assert.equal(by.p.col, 'review', 'pinned PR card keeps its column'); assert.equal(by.p.status, 'Working'); assert.equal(by.p.colFrom, undefined);
});

test('applyColumns: a Waiting card follows its PR evidence; one with none stays in Waiting (yours to do), it does not go to Parked', () => {
  const w = (id, prs, extra = {}) => ({ ...card(prs), id, col: 'waiting', status: 'Awaiting you', ...extra });
  const by = Object.fromEntries(applyColumns([
    w('merged', [1]), w('options', [1], { drawer: { options: [{ id: 'a', label: 'A', detail: 'd' }] } }), w('decision', [1], { auto: 'decision' }),
    w('mixed', [1, 3]), w('both-finished', [1, 2]), w('nopr', []),
  ], live, NOW_MS).map(c => [c.id, c]));
  assert.equal(by.merged.col, 'done'); assert.equal(by['both-finished'].col, 'done');
  // A merged PR finishes the work a Waiting card was about: it leaves Waiting marked stale, even with options.
  for (const id of ['options', 'decision']) { assert.equal(by[id].col, 'done', id); assert.equal(by[id].stale, true, id); }
  assert.notEqual(by.mixed.col, 'blocked', 'an open PR puts it in a PR column, not on your list');
  assert.equal(by.nopr.col, 'blocked'); assert.equal(by.nopr.status, 'Needs decision');
  assert.equal(applyColumns([w('nopr', [])], {}, NOW_MS)[0].col, 'blocked', 'a Waiting card that asks nothing is a Do card and stays, even with no live data');
  const quiet = applyColumns([w('quiet', [], { terminal: 't2' })], live, NOW_MS)[0];
  assert.equal(quiet.col, 'blocked', 'an idle terminal is the normal state of a card handed to you');
  assert.equal(applyColumns([w('options', [], { drawer: { options: [{ id: 'a', label: 'A' }] } })], {}, NOW_MS)[0].col, 'blocked', 'a card with options still waits');
});
test('a card is Blocked only when it names what it waits on, and never on a paused effort', () => {
  const idle = (id, status, extra = {}) => ({ ...card([]), id, col: 'idle', status, ...extra });
  const by = Object.fromEntries(applyColumns([
    idle('bare', 'Blocked'), idle('deploy', 'Blocked', { drawer: { waitingOn: 'the deploy to finish' } }),
    idle('pr', 'Blocked', { drawer: { next: 'waiting on PR #123' } }), idle('person', 'Blocked', { drawer: { waitingOn: 'Francis' } }),
    idle('me', 'Blocked', { drawer: { waitingOn: 'you' } }), idle('term', 'Idle', { terminal: 't3' }),
    idle('pinned', 'Blocked', { pin: true, drawer: { waitingOn: 'a deploy' } }),
    idle('paused', 'Blocked', { stream: 'pz', drawer: { waitingOn: 'a deploy' } }),
    idle('hand-idle', 'Idle'),
  ], live, NOW_MS, { pausedStreams: new Set(['pz']) }).map(c => [c.id, c]));
  assert.equal(by.bare.col, 'todo'); assert.equal(by.bare.status, 'Parked', 'a bare Blocked names nothing');
  assert.equal(by.term.col, 'todo'); assert.equal(by.term.status, 'Parked', 'a blocked terminal with no named blocker is Parked');
  assert.equal(by.me.col, 'todo', 'waiting on me is not an external blocker');
  assert.equal(by.deploy.col, 'blocked', 'a deploy is specific');
  assert.equal(by.pr.col, 'blocked', 'another PR is specific');
  assert.equal(by.person.col, 'blocked', 'a person is specific');
  assert.equal(by.pinned.col, 'blocked', 'a pinned card is split too: Blocked is how the board draws that status, not a move');
  assert.equal(by.paused.col, 'todo'); assert.equal(by.paused.status, 'Parked', 'a paused effort is never Blocked');
  assert.equal(by['hand-idle'].col, 'todo');
});
test('Building only while a working agent terminal is attached; otherwise Idle', () => {
  const b = (id, terminal, extra = {}) => ({ ...card([]), id, col: 'building', status: 'Working', terminal, ...extra });
  const by = Object.fromEntries(applyColumns([b('working', 't1'), b('idle', 't2'), b('none', undefined), b('gone', 't5')], live, NOW_MS).map(c => [c.id, c]));
  assert.equal(by.working.col, 'progress');
  assert.equal(by.idle.col, 'todo'); assert.equal(by.idle.status, 'Parked');
  assert.equal(by.none.col, 'todo', 'no terminal attached: the stored Building column is not evidence');
  assert.equal(by.gone.col, 'todo');
});
test('a Waiting card whose PRs are all merged and tickets done is marked stale, not left waiting', () => {
  const done = { prs: { 'o/r#1': pr('merged'), 'o/r#2': pr('closed') }, jira: { 'DT-1': { status: 'Done' } }, agents: {} };
  const c = { ...card([1, 2]), id: 's', col: 'waiting', status: 'Awaiting you', ref: 'DT-1', drawer: { options: [{ id: 'a', label: 'A' }] } };
  const out = applyColumns([c], done, NOW_MS)[0];
  assert.equal(out.col, 'done'); assert.equal(out.stale, true);
  // unknown ticket state is not "done": the card keeps waiting
  const unknown = applyColumns([c], { ...done, jira: {} }, NOW_MS)[0];
  assert.equal(unknown.col, 'blocked'); assert.notEqual(unknown.stale, true);
});

test('allLinkedFinished finds tickets in the title, drawer and comments, not only ref; an unknown ticket never finishes', () => {
  const c = { ...card([]), id: 't', title: 'DDT-42: fix the thing', drawer: { summary: 'see also DDT-43' }, comments: [{ text: 'and DDT-44' }] };
  const jira = map => ({ prs: {}, jira: map, agents: {} });
  assert.equal(allLinkedFinished(c, jira({ 'DDT-42': { status: 'Done' }, 'DDT-43': { status: 'Done' }, 'DDT-44': { status: 'Done' } })), true);
  assert.equal(allLinkedFinished(c, jira({ 'DDT-42': { status: 'Done' } })), false, 'an unknown ticket is not finished');
  assert.equal(allLinkedFinished(c, jira({ 'DDT-42': { status: 'Done' }, 'DDT-43': { status: 'Done' }, 'DDT-44': { status: 'In progress' } })), false, 'an unfinished ticket is not finished');
  assert.equal(allLinkedFinished({ ...card([]), id: 'none' }, jira({})), false, 'no links -> false');
  // the same card in Waiting is marked stale once the title ticket is done
  const out = applyColumns([{ ...c, col: 'waiting', status: 'Awaiting you', drawer: { ...c.drawer, options: [{ id: 'a', label: 'A' }] } }], jira({ 'DDT-42': { status: 'Done' }, 'DDT-43': { status: 'Done' }, 'DDT-44': { status: 'Done' } }), NOW_MS)[0];
  assert.equal(out.stale, true);
});

test('a structured review request keeps a Waiting card; an open PR alone does not', () => {
  const c = { ...card([]), id: 'r', col: 'waiting', status: 'Awaiting you', prs: [{ n: 1, repo: 'o/r', state: 'open' }] };
  assert.equal(applyColumns([c], { prs: { 'o/r#1': pr('open') }, agents: {} }, NOW_MS)[0].col, 'review', 'no explicit request: it follows the PR');
  assert.equal(applyColumns([{ ...c, reviewRequested: true }], { prs: { 'o/r#1': pr('open') }, agents: {} }, NOW_MS)[0].col, 'blocked');
});

test('deriveColumn: a merged PR does not finish a card while another PR on it has no live answer yet', () => {
  assert.equal(deriveColumn({ ...card([1, 99]) }, live, NOW_MS).col, 'review', 'the unknown PR is last seen open, so it stays in review');
  assert.equal(deriveColumn({ ...card([1]) }, live, NOW_MS).col, 'done');
});

test('a PR unknown to live but last seen open keeps the card in review, never Building or Done', () => {
  const c = { ...card([99]), col: 'building', status: 'Working', prs: [{ n: 99, repo: 'gone/repo', state: 'open' }] };
  const out = deriveColumn(c, live, NOW_MS);
  assert.equal(out.col, 'review'); assert.match(out.from, /unknown to live/);
  const merged = { ...card([1]), prs: [{ n: 1, repo: 'o/r', state: 'merged' }, { n: 99, repo: 'gone/repo', state: 'open' }] };
  assert.equal(deriveColumn(merged, live, NOW_MS).col, 'review', 'an unknown open PR blocks the Done');
});

test('a Waiting card that asks something still moves to Building while its agent is working', () => {
  const c = { ...card([], 't1'), id: 'w', col: 'waiting', status: 'Awaiting you', drawer: { options: [{ id: 'a', label: 'A' }] } };
  assert.equal(applyColumns([c], live, NOW_MS)[0].col, 'progress');
  assert.equal(applyColumns([c], { ...live, agents: { t1: { state: 'idle' } } }, NOW_MS)[0].col, 'blocked', 'an idle agent leaves it waiting');
});

const NOW = Date.parse('2026-11-16T20:00:00Z'), H = 3600e3;
const term = (address, name, status, hoursAgo, state = 'live') => ({ address, name, state, status, title: 'brief ' + name, since: NOW - hoursAgo * H, cwd: '~/x' });
test('an unknown PR finishes a card only when it was last seen merged or closed, never when it was open', () => {
  const base = { ...card([99]), col: 'review', status: 'Awaiting review', prs: [{ n: 99, repo: 'gone/repo', state: 'merged' }] };
  const out = deriveColumn(base, live, NOW_MS);
  assert.equal(out.col, 'done'); assert.equal(out.status, 'Done'); assert.equal(out.stale, true); assert.equal(out.prUnknown, true);
  assert.equal(deriveColumn({ ...base, prs: [{ n: 99, repo: 'gone/repo', state: 'closed' }] }, live, NOW_MS).status, 'Closed, not merged');
  assert.equal(deriveColumn({ ...base, prs: [{ n: 99, repo: 'gone/repo', state: 'merged' }, { n: 98, repo: 'gone/repo', state: 'open' }] }, live, NOW_MS).col, 'review', 'an unknown open PR wins');
  assert.equal(deriveColumn({ ...base, prs: [{ n: 99, repo: 'gone/repo', state: 'merged' }, { n: 9, repo: 'o/r', state: 'open' }] }, live, NOW_MS).col, 'review', 'a live open PR wins');
});

test('agent cards: named agents only, live, not done for over six hours, not already on a hand card', () => {
  const terms = [term('a', 'worker-one', 'working', 1), term('b', 'builder-two', 'done', 2), term('c', 'review-old', 'done', 7), term('d', 'lead-gone', null, 1, 'finished'),
    term('e', 'board-server', 'working', 1), term('f', 'shell', 'working', 1), term('g', 'researcher-x', 'blocked', 1), term('h', 'worker-taken', 'working', 1), term('i', 'lead-callout-ui', 'working', 1)];
  assert.deepEqual(selectAgents(terms, NOW).map(t => t.address), ['a', 'b', 'g', 'h', 'i']);
  const cards = agentCards(terms, [{ terminal: 'h' }], [{ id: 'callout', lead: { terminal: 'i' } }], NOW);
  assert.deepEqual(cards.map(c => [c.id, c.col, c.status, c.stream]), [['agent:a', 'progress', 'Working', 'other'], ['agent:b', 'todo', 'Parked', 'other'], ['agent:g', 'blocked', 'Blocked', 'other'], ['agent:i', 'progress', 'Working', 'callout']]);
  assert.equal(cards[0].title, 'worker-one'); assert.equal(cards[0].line, 'brief worker-one'); assert.equal(cards[0].updatedAt, new Date(NOW - H).toISOString());
});

test('the deriver turns gh and hc output into live PR state (with mergeable) and the agent terminal list', async () => {
  const runner = async (cmd, args) => {
    if (cmd === 'gh') return { ok: true, stdout: JSON.stringify({ state: 'OPEN', reviewDecision: 'APPROVED', url: 'u', title: 't', mergeable: 'MERGEABLE', isDraft: false, statusCheckRollup: [{ conclusion: 'SUCCESS', status: 'COMPLETED' }] }) };
    if (args[0] === 'ls') return { ok: true, stdout: JSON.stringify({ terminals: [{ address: 't9', name: 'worker-nine', state: 'live', status: 'working' }, { address: 't8', name: 'board-server', state: 'live', status: 'working' }] }) };
    if (args[0] === 'get') return { ok: true, stdout: JSON.stringify({ address: args[1], name: 'worker-nine', state: 'live', status: { state: 'working' }, status_ms: NOW, title: 'doing it', cwd: '/Users/someone/proj' }) };
    return { ok: false, error: 'unexpected' };
  };
  const board = { cards: [{ id: 'x', prs: [{ n: 5, repo: 'o/r', state: 'open' }], terminal: 't9' }] };
  const d = createDeriver({ getBoard: () => board, runner, now: () => NOW, jiraTokenFile: '/nonexistent' });
  await d.refresh(true);
  const snap = d.snapshot();
  assert.equal(snap.prs['o/r#5'].state, 'approved'); assert.equal(snap.prs['o/r#5'].mergeable, true);
  assert.deepEqual(snap.terminals.map(t => [t.address, t.title, t.cwd]), [['t9', 'doing it', '~/proj']]);
  assert.equal(snap.agents.t9.state, 'working');
});

test('the deriver asks GitHub again when the merge state is still UNKNOWN, so a clean PR does not read as not mergeable yet', async () => {
  let calls = 0;
  const view = state => ({ state: 'OPEN', reviewDecision: 'APPROVED', url: 'u', title: 't', mergeable: 'MERGEABLE', isDraft: false, mergeStateStatus: state, statusCheckRollup: [{ conclusion: 'SUCCESS', status: 'COMPLETED' }] });
  // Only `gh pr view` counts: the refresh also makes a GraphQL call for the extras, which is not a retry.
  const runner = async (cmd, args) => (cmd === 'gh' ? (args[0] === 'pr' && args[1] === 'view' ? { ok: true, stdout: JSON.stringify(view(++calls === 1 ? 'UNKNOWN' : 'CLEAN')) } : { ok: false, error: 'x' }) : { ok: false, error: 'x' });
  const d = createDeriver({ getBoard: () => ({ cards: [{ id: 'x', prs: [{ n: 5, repo: 'o/r', state: 'open' }] }] }), runner, now: () => NOW, sleep: async () => {}, jiraTokenFile: '/nonexistent' });
  await d.refresh(true);
  assert.equal(calls, 2); assert.equal(d.snapshot().prs['o/r#5'].mergeState, 'CLEAN');
  const c = deriveColumn({ id: 'x', col: 'review', prs: [{ n: 5, repo: 'o/r', state: 'open' }] }, d.snapshot(), NOW_MS);
  row(c, 'review', 'Ready to merge');
});

test('a PR kept as merged is live at once after a restart, so its card leaves In review without a reconcile; only merged or closed PRs are kept', async () => {
  const card = { id: 'x', col: 'review', prs: [{ n: 5, repo: 'o/r', state: 'open' }] };
  // Before: nothing known to live, a PR last seen open keeps the card In review.
  assert.equal(deriveColumn(card, createDeriver({ getBoard: () => ({ cards: [card] }), runner: async () => ({ ok: false, error: 'x' }), now: () => NOW, jiraTokenFile: '/nonexistent' }).snapshot(), NOW_MS).col, 'review');
  // After: the earlier run kept it as merged.
  const d = createDeriver({ getBoard: () => ({ cards: [card] }), runner: async () => ({ ok: false, error: 'x' }), now: () => NOW, jiraTokenFile: '/nonexistent', loadFinalPrs: () => [{ key: 'o/r#5', state: 'merged', value: {} }] });
  const c = deriveColumn(card, d.snapshot(), NOW_MS);
  assert.equal(c.col, 'done'); assert.equal(c.status, 'Done');
  // A fetched PR is kept only once it is merged or closed.
  const saved = [];
  const states = { 5: 'MERGED', 6: 'OPEN', 7: 'CLOSED' };
  const runner = async (cmd, args) => (cmd === 'gh' && args[0] === 'pr' && args[1] === 'view' ? { ok: true, stdout: JSON.stringify({ state: states[args[2]], reviewDecision: '', url: 'u', title: 't', mergeable: 'MERGEABLE', isDraft: false, statusCheckRollup: [] }) } : { ok: false, error: 'x' });
  const d2 = createDeriver({ getBoard: () => ({ cards: [5, 6, 7].map(n => ({ id: 'c' + n, prs: [{ n, repo: 'o/r', state: 'open' }] })) }), runner, now: () => NOW, sleep: async () => {}, jiraTokenFile: '/nonexistent', saveFinalPr: (key, value) => saved.push([key, value.state]) });
  await d2.refresh(true);
  assert.deepEqual(saved.sort(), [['o/r#5', 'merged'], ['o/r#7', 'closed']]);
});

test('the deriver keeps merge state, update time and who asked for changes (bots are automated review)', async () => {
  const gh = { state: 'OPEN', reviewDecision: 'CHANGES_REQUESTED', url: 'u', title: 't', mergeable: 'MERGEABLE', isDraft: false, mergeStateStatus: 'BLOCKED', updatedAt: '2026-11-17T22:29:01Z', statusCheckRollup: [],
    latestReviews: [{ author: { login: 'chatgpt-codex-connector' }, state: 'COMMENTED' }, { author: { login: 'coderabbitai' }, state: 'CHANGES_REQUESTED' }] };
  const runner = async cmd => (cmd === 'gh' ? { ok: true, stdout: JSON.stringify(gh) } : { ok: false, error: 'x' });
  const d = createDeriver({ getBoard: () => ({ cards: [{ id: 'x', prs: [{ n: 5, repo: 'o/r', state: 'open' }] }] }), runner, now: () => NOW, jiraTokenFile: '/nonexistent' });
  await d.refresh(true);
  const v = d.snapshot().prs['o/r#5'];
  assert.equal(v.state, 'changes'); assert.equal(v.mergeState, 'BLOCKED'); assert.equal(v.updatedAt, '2026-11-17T22:29:01Z'); assert.equal(v.changesBy, 'automated review');
  assert.equal(changesBy([{ author: { login: 'jane' }, state: 'CHANGES_REQUESTED' }, { author: { login: 'coderabbitai' }, state: 'CHANGES_REQUESTED' }]), 'human');
  assert.equal(changesBy([{ author: { login: 'jane' }, state: 'APPROVED' }]), null);
});

const NOT_VISIBLE = "GraphQL: Could not resolve to a Repository with the name 'o/priv'. (repository)";
const OK_PR = JSON.stringify({ state: 'OPEN', reviewDecision: '', url: 'u', title: 't', mergeable: 'MERGEABLE', isDraft: false, statusCheckRollup: [] });

test('gh runs from a neutral folder: the gh shim picks the personal token from the cwd repo, and the board lives in a personal repo', async () => {
  const cwds = [];
  const runner = async (cmd, args, o) => { if (cmd === 'gh') cwds.push(o && o.cwd); return { ok: false, error: 'x' }; };
  const d = createDeriver({ getBoard: () => ({ cards: [{ id: 'x', prs: [{ n: 5, repo: 'o/r', state: 'open' }] }] }), runner, now: () => NOW, sleep: async () => {}, jiraTokenFile: '/nonexistent' });
  await d.refresh(true);
  assert.ok(cwds.length > 0 && cwds.every(c => c === tmpdir()), `every gh call runs in ${tmpdir()}, saw ${[...new Set(cwds)]}`);
});

test('github stays unavailable while PRs still have no value, even on a poll where every failing PR is waiting out its backoff', async () => {
  let t = NOW; const ok = new Set(['o/r#1']);
  const runner = async (cmd, args) => {
    if (cmd !== 'gh') return { ok: false, error: 'x' };
    const repo = args[args.indexOf('--repo') + 1];
    if (args[1] === 'list') return repo === 'o/r'
      ? { ok: true, stdout: JSON.stringify([{ number: 1, state: 'OPEN', title: 't', url: 'u', reviewDecision: null, isDraft: false, mergeStateStatus: 'CLEAN', mergeable: 'MERGEABLE', updatedAt: 'T' }]) }
      : { ok: false, error: NOT_VISIBLE };
    return ok.has(`${repo}#${args[2]}`) ? { ok: true, stdout: OK_PR } : { ok: false, error: NOT_VISIBLE };
  };
  const prs = [1, 2, 3].map(n => ({ n, repo: n === 1 ? 'o/r' : 'o/priv', state: 'open' }));
  const d = createDeriver({ getBoard: () => ({ cards: [{ id: 'x', prs }] }), runner, now: () => t, sleep: async () => {}, jiraTokenFile: '/nonexistent' });
  await d.refresh(true); t += 60e3; await d.refresh(true); // two failures: PRs 2 and 3 now wait 4 minutes
  t += 2 * 60e3; await d.refresh(false); // PR 1 is due and succeeds; 2 and 3 are not due and are not even tried
  const g = d.snapshot().sources.github;
  assert.equal(g.ok, false, 'a poll that only retried the healthy PR must not report success');
  assert.equal(g.failed, 2); assert.equal(g.total, 3); assert.match(g.error, /2 of 3/); assert.match(g.error, /o\/priv/);
  assert.ok(g.staleSince, 'stale since is kept across polls');
});

test('a repo GitHub cannot show is tried once per refresh, not once per PR and three times each', async () => {
  let calls = 0;
  const runner = async cmd => { if (cmd === 'gh') calls += 1; return { ok: false, error: NOT_VISIBLE }; };
  const prs = Array.from({ length: 20 }, (_, i) => ({ n: i + 1, repo: 'o/priv', state: 'open' }));
  const d = createDeriver({ getBoard: () => ({ cards: [{ id: 'x', prs }] }), runner, now: () => NOW, sleep: async () => {}, jiraTokenFile: '/nonexistent' });
  await d.refresh(true);
  assert.ok(calls <= 4, `at most one in-flight probe per worker, saw ${calls} calls`);
  const g = d.snapshot().sources.github;
  assert.equal(g.failed, 20); assert.equal(g.total, 20);
});

test('a flaky 502 is still retried in the same refresh', async () => {
  let calls = 0;
  const runner = async cmd => (cmd === 'gh' ? (++calls < 3 ? { ok: false, error: 'HTTP 502' } : { ok: true, stdout: OK_PR }) : { ok: false, error: 'x' });
  const d = createDeriver({ getBoard: () => ({ cards: [{ id: 'x', prs: [{ n: 5, repo: 'o/r', state: 'open' }] }] }), runner, now: () => NOW, sleep: async () => {}, jiraTokenFile: '/nonexistent' });
  await d.refresh(true);
  assert.equal(d.snapshot().sources.github.ok, true); assert.equal(d.snapshot().prs['o/r#5'].state, 'open');
});

test('one dead terminal ref gives that card a "gone" agent and leaves the hc source healthy (hc reports not_found with an underscore)', async () => {
  const dead = '{"error":{"hint":"see `hc ls --all`","kind":"not_found","message":"no terminal \\"t16k\\""}}';
  const runner = async (cmd, args) => {
    if (cmd === 'gh') return { ok: false, error: 'x' };
    if (args[0] === 'ls') return { ok: true, stdout: JSON.stringify({ terminals: [{ address: 't9', name: 'worker-nine', state: 'live', status: 'working' }, { address: 't7', name: 'worker-seven', state: 'live', status: 'working' }] }) };
    if (args[0] === 'get' && args[1] === 't16k') return { ok: false, error: dead };
    if (args[0] === 'get' && args[1] === 't7') return { ok: false, error: dead }; // ended between ls and get
    if (args[0] === 'get') return { ok: true, stdout: JSON.stringify({ address: args[1], name: 'worker-nine', state: 'live', status: { state: 'working' }, status_ms: NOW, title: 'x', cwd: '/p' }) };
    return { ok: false, error: 'unexpected' };
  };
  const d = createDeriver({ getBoard: () => ({ cards: [{ id: 'a', terminal: 't16k', prs: [] }, { id: 'b', terminal: 't9', prs: [] }] }), runner, now: () => NOW, jiraTokenFile: '/nonexistent' });
  await d.refresh(true);
  const snap = d.snapshot();
  assert.equal(snap.sources.hc.ok, true); assert.equal(snap.agents.t16k.state, 'gone'); assert.equal(snap.agents.t9.state, 'working');
  assert.deepEqual(snap.terminals.map(t => t.address), ['t9']);
  const failing = createDeriver({ getBoard: () => ({ cards: [{ id: 'a', terminal: 't9', prs: [] }] }), runner: async (c, a) => (a[0] === 'ls' ? { ok: true, stdout: '{"terminals":[]}' } : { ok: false, error: 'timed out' }), now: () => NOW, jiraTokenFile: '/nonexistent' });
  await failing.refresh(true); assert.equal(failing.snapshot().sources.hc.ok, false, 'a real failure still marks the source stale');
});
test('deriveColumn: a PR with no repo is finished by its stored merged state, but a stored open one proves nothing', () => {
  const norepo = state => ({ ...card([]), prs: [{ n: 433, state }] });
  assert.equal(deriveColumn(norepo('merged'), live, NOW_MS).col, 'done');
  assert.equal(deriveColumn(norepo('open'), live, NOW_MS), null);
});

test('a review card leaves In review from its stored merged/closed PRs, with no live state at all', () => {
  const c = { ...card([]), id: 'r', col: 'review', status: 'Awaiting review', prs: [{ n: 1, repo: 'o/r', state: 'merged' }, { n: 2, repo: 'o/r', state: 'closed' }] };
  const out = applyColumns([c], {}, NOW_MS)[0];
  assert.equal(out.col, 'done');
  assert.equal(out.status, 'Done');
  assert.equal(out.stale, true, 'finished from stored state is marked stale');
  assert.equal(out.colHand, 'review');
});

test('a PR named as work to do is not a blocker; one named as what the card waits on is', () => {
  const idle = (id, extra = {}) => ({ ...card([]), id, col: 'idle', status: 'Blocked', ...extra });
  const by = Object.fromEntries(applyColumns([
    idle('merge-todo', { title: 'Dialtone lint burndown', need: 'Review the shots; then merge #88156 and #3649.', drawer: { waitingOn: 'you' } }),
    idle('waiting-pr', { drawer: { next: 'waiting on PR #123' } }),
    idle('blocked-pr', { drawer: { changed: 'Blocked by #456 until the fix lands.' } }),
    idle('plain-blocked', { title: 'Something', drawer: { waitingOn: 'you' } }),
  ], live, NOW_MS).map(c => [c.id, c]));
  assert.equal(by['merge-todo'].col, 'todo');
  assert.equal(by['merge-todo'].status, 'Parked', 'merge #88156 is your work, not a dependency');
  assert.equal(by['waiting-pr'].col, 'blocked');
  assert.equal(by['blocked-pr'].col, 'blocked');
  assert.equal(by['plain-blocked'].status, 'Parked');
});

test('Local review: a stored local-review card stays with its terminal working or quiet, and only PR evidence moves it', () => {
  const card = extra => ({ id: 'c1', col: 'local-review', status: 'Working', title: 'Built, not pushed', stream: 's', prs: [], terminal: 't1', ...extra });
  const place = c => applyColumns([c], live, NOW_MS)[0];
  const working = place(card());
  assert.equal(working.col, 'progress', 'a working terminal is not a reason to leave');
  assert.equal(working.status, 'Local, not pushed');
  assert.equal(place(card({ terminal: 't2' })).col, 'progress', 'a quiet terminal does not park it either');
  assert.equal(place(card({ terminal: null })).col, 'progress');
  // once a PR exists the normal PR rules win
  assert.equal(place(card({ prs: [{ n: 4, repo: 'o/r', state: 'open' }] })).col, 'review', 'approved and clean');
  assert.equal(place(card({ prs: [{ n: 9, repo: 'o/r', state: 'open' }] })).col, 'review');
  assert.equal(place(card({ prs: [{ n: 3, repo: 'o/r', state: 'open' }] })).col, 'progress', 'a draft PR with its agent working');
  assert.equal(place(card({ prs: [{ n: 3, repo: 'o/r', state: 'open' }], terminal: 't2' })).col, 'review', 'a draft PR with a quiet agent');
  assert.equal(place(card({ prs: [{ n: 1, repo: 'o/r', state: 'open' }] })).col, 'done', 'a merged PR');
  assert.equal(place(card({ prs: [{ n: 99, repo: 'o/r', state: 'open' }] })).col, 'review', 'a PR live has not answered for, last seen open, is no longer local');
});

test('a live terminal registered through start_effort gets a card whatever its name; the naming rule still applies to the rest', async () => {
  const terms = [{ address: 't9', name: 'claude', state: 'live' }, { address: 't8', name: 'worker-x', state: 'live' }, { address: 't7', name: 'shell', state: 'live' }];
  const runner = async (cmd, args) => {
    if (args[0] === 'ls') return { ok: true, stdout: JSON.stringify({ terminals: terms }) };
    if (args[0] === 'get') return { ok: true, stdout: JSON.stringify({ name: terms.find(t => t.address === args[1]).name, state: 'live', status: { state: 'working' }, title: 'doing it', cwd: '/x' }) };
    return { ok: false, error: 'no ' + args[0] };
  };
  const d = createDeriver({ getBoard: () => ({ cards: [] }), runner, sleep: async () => {}, jiraTokenFile: '/nonexistent', notificationsToken: 'tok', getRegisteredTerminals: () => new Map([['t9', 'skills']]) });
  await d.refresh(true);
  const seen = d.snapshot().terminals;
  assert.deepEqual(seen.map(t => t.address).sort(), ['t8', 't9']);
  const cards = agentCards(seen, [], [{ id: 'skills', name: 'Skills' }], Date.now());
  assert.deepEqual(cards.map(c => [c.terminal, c.stream, c.col]).sort(), [['t8', 'other', 'progress'], ['t9', 'skills', 'progress']]);
  assert.equal(cards.find(c => c.terminal === 't9').title, 'claude');
});
