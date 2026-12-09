import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectChanges, makeEntry, summarize, isWatched, appendEntry, readEntries, DEFAULT_WATCH } from '../lib/gh-latency.mjs';

const base = { state: 'open', updatedAt: '2026-12-09T10:00:00Z', head: 'aaa', commentCount: 1, lastCommentAt: '2026-12-09T09:00:00Z', reviewCount: 0, lastReviewAt: null, reviewCommentCount: 0, lastReviewCommentAt: null, headCommittedAt: '2026-12-09T08:00:00Z' };

test('no stored record is a baseline, not a change', () => {
  assert.deepEqual(detectChanges(null, base), []);
  assert.deepEqual(detectChanges(base, base), [], 'an identical refetch logs nothing');
});

test('a new comment, review, review comment and push each log once with the time GitHub gave', () => {
  const next = { ...base, updatedAt: '2026-12-09T10:05:00Z', commentCount: 2, lastCommentAt: '2026-12-09T10:01:00Z', reviewCount: 1, lastReviewAt: '2026-12-09T10:02:00Z', state: 'approved', reviewCommentCount: 3, lastReviewCommentAt: '2026-12-09T10:03:00Z', head: 'bbb', headCommittedAt: '2026-12-09T10:04:00Z' };
  const got = detectChanges(base, next);
  assert.deepEqual(got, [
    { kind: 'review', eventAt: '2026-12-09T10:02:00Z' },
    { kind: 'comment', eventAt: '2026-12-09T10:01:00Z' },
    { kind: 'review_comment', eventAt: '2026-12-09T10:03:00Z' },
    { kind: 'push', eventAt: '2026-12-09T10:04:00Z' },
  ], 'a review that also moved the decision is one review entry');
});

test('merged and closed use their own timestamps; a reopen is other', () => {
  assert.deepEqual(detectChanges(base, { ...base, state: 'merged', mergedAt: '2026-12-09T10:10:00Z' }), [{ kind: 'merged', eventAt: '2026-12-09T10:10:00Z' }]);
  assert.deepEqual(detectChanges(base, { ...base, state: 'closed', closedAt: '2026-12-09T10:11:00Z' }), [{ kind: 'closed', eventAt: '2026-12-09T10:11:00Z' }]);
  assert.deepEqual(detectChanges({ ...base, state: 'closed' }, base), [{ kind: 'other', eventAt: base.updatedAt }]);
});

test('a decision that moves with no new review is other, and an unknown count is never a change', () => {
  assert.deepEqual(detectChanges({ ...base, state: 'approved' }, { ...base, state: 'open' }), [{ kind: 'other', eventAt: base.updatedAt }]);
  const light = { state: 'open', updatedAt: 'x' }; // a list or light fetch: no counts, no head
  assert.deepEqual(detectChanges(base, { ...light, updatedAt: '2026-12-09T10:20:00Z' }), []);
  assert.deepEqual(detectChanges(light, base), []);
});

test('a hint (a user event time) wins for its own kind only; closed and merged match each other', () => {
  const next = { ...base, state: 'merged', mergedAt: '2026-12-09T10:10:00Z', commentCount: 2, lastCommentAt: '2026-12-09T10:09:00Z' };
  const got = detectChanges(base, next, [{ kind: 'closed', eventAt: '2026-12-09T10:09:30Z' }]);
  assert.deepEqual(got, [{ kind: 'merged', eventAt: '2026-12-09T10:09:30Z' }, { kind: 'comment', eventAt: '2026-12-09T10:09:00Z' }]);
});

test('makeEntry computes latency and clamps clock skew; watch is set from the list', () => {
  const e = makeEntry({ repo: 'o/r', number: 5, kind: 'comment', eventAt: '2026-12-09T10:00:00Z', seenAt: '2026-12-09T10:00:42.500Z', source: 'notifications', watch: false });
  assert.deepEqual(e, { repo: 'o/r', number: 5, kind: 'comment', eventAt: '2026-12-09T10:00:00.000Z', seenAt: '2026-12-09T10:00:42.500Z', latencyMs: 42500, source: 'notifications', watch: false });
  assert.equal(makeEntry({ repo: 'o/r', number: 5, kind: 'push', eventAt: '2026-12-09T10:01:00Z', seenAt: '2026-12-09T10:00:00Z', source: 'refs' }).latencyMs, 0);
  assert.equal(makeEntry({ repo: 'o/r', number: 5, kind: 'other', eventAt: null, seenAt: '2026-12-09T10:00:00Z', source: 'reconcile' }).latencyMs, null);
  assert.ok(DEFAULT_WATCH.includes('dialpad/firespotter#88156'));
  assert.equal(isWatched('dialpad/firespotter', 88156), true);
  assert.equal(isWatched('dialpad/firespotter', 1), false);
  assert.equal(isWatched('o/r', 1, ['o/r#1']), true);
});

test('summarize gives count, median, max, per-source numbers and the last 20 entries', () => {
  const mk = (latencyMs, source, i) => ({ repo: 'o/r', number: i, kind: 'comment', eventAt: null, seenAt: `2026-12-09T10:00:${String(i % 60).padStart(2, '0')}Z`, latencyMs, source, watch: false });
  const entries = [mk(1000, 'notifications', 0), mk(3000, 'notifications', 1), mk(600000, 'reconcile', 2), mk(null, 'events', 3)];
  const s = summarize(entries);
  assert.equal(s.count, 4); assert.equal(s.medianMs, 3000); assert.equal(s.maxMs, 600000);
  assert.equal(s.since, '2026-12-09T10:00:00.000Z');
  assert.deepEqual(s.bySource.notifications, { count: 2, medianMs: 2000, maxMs: 3000 });
  assert.deepEqual(s.bySource.reconcile, { count: 1, medianMs: 600000, maxMs: 600000 });
  assert.deepEqual(s.bySource.events, { count: 1, medianMs: null, maxMs: null });
  assert.equal(summarize(Array.from({ length: 30 }, (_, i) => mk(i, 'refs', i))).recent.length, 20);
  assert.deepEqual(summarize([]), { since: null, count: 0, medianMs: null, maxMs: null, bySource: {}, recent: [] });
});

test('the file round-trips and a torn line or a missing file never throws', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'gh-lat-')), 'gh-latency.jsonl');
  assert.deepEqual(readEntries(file), []);
  appendEntry(file, { a: 1 });
  appendFileSync(file, '{"torn":\n');
  appendEntry(file, { a: 2 });
  assert.deepEqual(readEntries(file), [{ a: 1 }, { a: 2 }]);
});
