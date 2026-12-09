import { test } from 'node:test';
import assert from 'node:assert/strict';
import { age, lastLook, moreLine, needsConfirm, savedLine, SESSION_GAP_MS, sinceLine, splitSessions, topSentence, waited, windowLabel } from '../next/src/lib/brief.js';

const T = s => Date.parse('2026-12-08T' + s + 'Z');
const clock = t => new Date(t).toISOString().slice(11, 16) + ' UTC';
const item = (id, o = {}) => ({ id, title: 'Item ' + id, brief: 'Brief ' + id, state: 'new', needsYou: true, streamId: 's1', ...o });

test('a session is a run of actions less than 45 minutes apart', () => {
  assert.equal(SESSION_GAP_MS, 45 * 60 * 1000);
  const ss = splitSessions(['10:00', '10:20', '11:10', '11:20'].map(s => T(s)));
  assert.deepEqual(ss.map(s => s.length), [2, 2], 'a 50-minute gap starts a new session');
  const close = splitSessions(['10:00', '10:44'].map(s => T(s)));
  assert.equal(close.length, 1, '44 minutes is still one session');
});

test('last look: Seen/close time first, then a closed look, then the end of the previous session', () => {
  const seen = T('12:00'), at = T('10:00'), now = T('12:30');
  assert.equal(lastLook({ seenAt: seen, look: { open: false, at }, now }), seen);
  assert.equal(lastLook({ look: { open: false, at }, now }), at);
  assert.equal(lastLook({ look: null, now }), null);
  // The panel is open with no seen time: the previous session ended at 10:00 (the next action is 12:30, a gap).
  assert.equal(lastLook({ look: { open: true, at }, actions: [T('09:30'), at], now }), at);
});

test('the since line counts new items and updates per effort, latest 3 each, and says when nothing changed', () => {
  const anchor = T('09:00'), iso = s => new Date(T(s)).toISOString();
  const items = [
    item(1, { createdAt: iso('10:00'), changedAt: iso('10:00'), streamId: 'ada' }),
    item(2, { createdAt: iso('08:00'), changedAt: iso('10:30'), streamId: 'ada' }),
    item(3, { createdAt: iso('08:00'), changedAt: iso('10:10'), streamId: 'ada' }),
    item(4, { createdAt: iso('08:00'), changedAt: iso('10:20'), streamId: 'ada' }),
    item(5, { createdAt: iso('08:00'), changedAt: iso('10:40'), streamId: 'ada' }),
    item(6, { createdAt: iso('08:00'), changedAt: iso('10:05'), streamId: 'dt' }),
    item(7, { createdAt: iso('08:00'), changedAt: iso('08:30'), streamId: 'dt' }), // before the anchor: not counted
  ];
  const efforts = [{ id: 'ada', name: 'Ada' }, { id: 'dt', name: 'Dialtone' }];
  const line = sinceLine({ anchor, items, efforts, clock });
  assert.equal(line.newCount, 1);
  assert.equal(line.updateCount, 5, 'items 2-6; the new one is new, not an update, and 7 is before the anchor');
  assert.equal(line.effortCount, 2);
  assert.equal(line.mostOn, 'Ada', 'the effort with the most updates');
  assert.match(line.text, /^Since 09:00 UTC: 1 new for you, 5 updates on 2 efforts, most on Ada\.$/);
  const ada = line.groups.find(g => g.effortId === 'ada');
  assert.equal(ada.count, 4);
  assert.deepEqual(ada.items.map(i => i.id), [5, 2, 4], 'latest 3 by change time');
  assert.equal(line.groups[0].effortId, 'ada', 'the busiest effort first');

  const onlyNew = sinceLine({ anchor, items: [items[0]], efforts, clock });
  assert.equal(onlyNew.text, 'Since 09:00 UTC: 1 new for you.', 'no updates: that clause is left out');
  const none = sinceLine({ anchor, items: [], clock });
  assert.equal(none.text, 'Nothing new since 09:00 UTC.');
  assert.equal(none.none, true);
});

test('the top sentence: what is stuck, then the first required question verbatim', () => {
  const card = { id: 'pr-13', title: 'PR #13: reports with sources', decision: { open: ['q2', 'q1', 'notes'], optionalIds: ['notes'], items: [{ id: 'q1', title: 'Which layout?' }, { id: 'q2', title: 'is it OK that the reports now include Firespotter source snippets?' }] } };
  assert.equal(topSentence({ item: { id: 1, payload: {} }, card }), 'PR #13: reports with sources is waiting on 2 calls from you: Which layout?');
  const one = { ...card, decision: { ...card.decision, open: ['q2'] } };
  assert.equal(topSentence({ item: { id: 1 }, card: one }), 'PR #13: reports with sources is waiting on one call from you: is it OK that the reports now include Firespotter source snippets?');
  assert.equal(topSentence({ item: { id: 2, payload: { kind: 'threads', pr: 13, count: 1, threads: [{ text: 'Why 240px?' }] } } }), 'PR #13 has 1 review thread waiting on a call from you: Why 240px?');
  assert.match(topSentence({ item: { id: 3, payload: { kind: 'merge', count: 2 } } }), /^Merge 2 approved PRs/);
  assert.equal(needsConfirm('merge'), true);
  assert.equal(needsConfirm('threads'), false);
});

test('the small lines: more, saved, window and wait', () => {
  assert.equal(moreLine({ more: 3, live: 1, today: 2, fresh: 1 }), '3 more need you · 1 live, 2 today · 1 new');
  assert.equal(moreLine({ more: 0 }), '');
  assert.equal(savedLine(2), '2 saved for a review session');
  assert.equal(savedLine(0), '');
  assert.equal(windowLabel('live'), 'Live');
  assert.equal(windowLabel('today'), 'Today');
  assert.equal(windowLabel('today', true), 'Today, carried over');
  assert.equal(windowLabel(null), 'Today');
  assert.equal(waited(2 * 3600e3 + 5 * 60e3), 'waiting 2h 5m');
  assert.equal(waited(30e3), 'waiting 30s');
  assert.equal(waited(2 * 864e5), 'waiting 2d');
  // The top item's meta is "<effort> · <age>": the age is the same duration without the word.
  assert.equal(age(30e3), '30s');
  assert.equal(age(2 * 3600e3 + 5 * 60e3), '2h 5m');
  assert.equal(age(22 * 864e5), '22d');
});
