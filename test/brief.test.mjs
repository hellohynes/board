import { test } from 'node:test';
import assert from 'node:assert/strict';
import { age, fitSentence, lastLook, moreLine, needsConfirm, savedLine, SESSION_GAP_MS, sinceLine, splitSessions, subjectOf, topParts, topSentence, waited, windowLabel } from '../next/src/lib/brief.js';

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

test('the since line leads with the new count, names where the activity was, and shows no update count', () => {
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
  assert.equal(line.mostOn, 'Ada', 'the effort with the most activity (new and updated items together)');
  assert.equal(line.text, 'Since 09:00 UTC: 1 new for you · most activity on Ada');
  assert.doesNotMatch(line.text, /update/, 'no update count');
  const ada = line.groups.find(g => g.effortId === 'ada');
  assert.equal(ada.count, 4);
  assert.deepEqual(ada.items.map(i => i.id), [5, 2, 4], 'latest 3 by change time');
  assert.equal(line.groups[0].effortId, 'ada', 'the busiest effort first');

  const onlyNew = sinceLine({ anchor, items: [items[0]], efforts, clock });
  assert.equal(onlyNew.text, 'Since 09:00 UTC: 1 new for you · most activity on Ada');
  const onlyUpdates = sinceLine({ anchor, items: [items[1], items[5]], efforts, clock });
  assert.equal(onlyUpdates.text, 'Since 09:00 UTC: 0 new for you · most activity on Ada', 'the new count still leads when it is 0; a tie goes to the name that sorts first');
  const none = sinceLine({ anchor, items: [], clock });
  assert.equal(none.text, 'Nothing new since 09:00 UTC.');
  assert.equal(none.none, true);
});

test('the top sentence: a short subject (effort or ticket id, never the title), what is stuck, then the first required question verbatim', () => {
  const effort = { id: 'dt-kpis', name: 'Dialtone KPIs' };
  const card = { id: 'pr-13', title: 'PR #13: reports with sources', decision: { open: ['q2', 'q1', 'notes'], optionalIds: ['notes'], items: [{ id: 'q1', title: 'Which layout?' }, { id: 'q2', title: 'is it OK that the reports now include Firespotter source snippets?' }] } };
  assert.equal(topSentence({ item: { id: 1, payload: {} }, card, effort }), 'Dialtone KPIs needs 2 calls from you: Which layout?');
  const one = { ...card, decision: { ...card.decision, open: ['q2'] } };
  assert.equal(topSentence({ item: { id: 1 }, card: one, effort }), 'Dialtone KPIs needs one call from you: is it OK that the reports now include Firespotter source snippets?');
  assert.equal(topSentence({ item: { id: 1 }, card: { ...one, ref: 'DDT-1768' } }), 'DDT-1768 needs one call from you: is it OK that the reports now include Firespotter source snippets?', 'no effort: the ticket id');
  assert.equal(subjectOf({ card: one }), 'A card', 'neither effort nor ticket: never the title');
  assert.equal(topSentence({ item: { id: 5, payload: { reasons: ['failed'] } }, card: { id: 'x', title: 'A long card title' }, effort }), 'The send on Dialtone KPIs failed and needs a retry.');
  assert.equal(topSentence({ card: { id: 'x', title: 'A long card title' }, effort }), 'Dialtone KPIs needs a decision from you.', 'an owner-only card still gets a sentence, never the card title');
  assert.equal(topSentence({ item: { id: 2, payload: { kind: 'threads', pr: 13, count: 1, threads: [{ text: 'Why 240px?' }] } } }), 'PR #13 has 1 review thread waiting on a call from you: Why 240px?');
  assert.match(topSentence({ item: { id: 3, payload: { kind: 'merge', count: 2 } } }), /^Merge 2 approved PRs/);
  assert.equal(needsConfirm('merge'), true);
  assert.equal(needsConfirm('threads'), false);
});

test('over three lines only the subject is cut, never the question', () => {
  const parts = topParts({ item: { id: 1 }, card: { id: 'c', decision: { open: ['q'], items: [{ id: 'q', title: 'is slice 4 ready for a PR?' }] } }, effort: { name: 'A very long effort name that does not fit anywhere near the line' } });
  const fits = max => t => t.length <= max; // a stand-in for "3 lines": a length cap
  const full = topSentence({ item: { id: 1 }, card: { id: 'c', decision: { open: ['q'], items: [{ id: 'q', title: 'is slice 4 ready for a PR?' }] } }, effort: { name: 'A very long effort name that does not fit anywhere near the line' } });
  assert.equal(fitSentence(parts, fits(500)), full, 'it fits: untouched');
  const cut = fitSentence(parts, fits(70));
  assert.ok(cut.length <= 70 && cut.includes('…'), cut);
  assert.ok(cut.endsWith(' needs one call from you: is slice 4 ready for a PR?'), 'the question is whole');
  const huge = fitSentence(parts, fits(10));
  assert.equal(huge, '… needs one call from you: is slice 4 ready for a PR?', 'a question too long for any line still shows in full');
  const noSubject = topParts({ item: { id: 3, payload: { kind: 'merge', count: 2 } } });
  assert.equal(fitSentence(noSubject, fits(5)), topSentence({ item: { id: 3, payload: { kind: 'merge', count: 2 } } }), 'a line with no subject is never cut');
});

test('the small lines: more, saved, window and wait', () => {
  assert.equal(moreLine({ more: 3, live: 1, today: 2, fresh: 1 }), '3 more need you · 1 live, 2 today', 'no "new" any more, even when a caller still passes it');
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

test('the thread sentence drops the bot marker, and leaves a long first comment to the thread list', () => {
  const short = topSentence({ item: { id: 2, payload: { kind: 'threads', pr: 7, count: 2, threads: [{ text: '<!-- m --> **[nit]** Rename it?' }] } } });
  assert.equal(short, 'PR #7 has 2 review threads waiting on a call from you: [nit] Rename it?');
  const long = topSentence({ item: { id: 2, payload: { kind: 'threads', pr: 7, count: 2, threads: [{ text: 'x'.repeat(300) }] } } });
  assert.equal(long, 'PR #7 has 2 review threads waiting on a call from you.');
});
