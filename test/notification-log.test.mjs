import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { recordLatency, notificationReport, caughtByFor } from '../lib/notification-log.mjs';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const entry = (over = {}) => ({
  repo: 'o/r', number: 5, kind: 'comment', eventAt: '2026-12-09T11:59:00.000Z',
  seenAt: '2026-12-09T12:00:00.000Z', latencyMs: 60e3, source: 'notifications', watch: false, ...over,
});

test('a notification change writes one row with its reason, event time, reflected time and latency', () => {
  const db = openDb(':memory:');
  const id = recordLatency(db, entry(), { reason: 'mention' }, () => NOW);
  assert.ok(id);
  const row = db.prepare('SELECT * FROM notification_log').get();
  assert.equal(row.at, '2026-12-09T12:00:00.000Z');
  assert.equal(row.repo, 'o/r'); assert.equal(row.pr, 5); assert.equal(row.reason, 'mention');
  assert.equal(row.event_time, '2026-12-09T11:59:00.000Z'); assert.equal(row.reflected_at, '2026-12-09T12:00:00.000Z');
  assert.equal(row.latency_ms, 60e3); assert.equal(row.caught_by, 'notification');
  db.close();
});

test('a reconcile-caught PR is recorded as reconcile, and an unmeasured path is not recorded', () => {
  const db = openDb(':memory:');
  recordLatency(db, entry({ source: 'reconcile', latencyMs: 5 * 60e3 }), { reason: 'reconcile' }, () => NOW);
  assert.equal(recordLatency(db, entry({ source: 'refs' }), {}, () => NOW), null);
  assert.equal(recordLatency(db, entry({ source: 'events' }), {}, () => NOW), null);
  assert.equal(recordLatency(db, entry({ source: 'repo-event' }), {}, () => NOW), null);
  const rows = db.prepare('SELECT caught_by, latency_ms FROM notification_log').all();
  assert.deepEqual(rows.map(r => [r.caught_by, r.latency_ms]), [['reconcile', 5 * 60e3]]);
  assert.equal(caughtByFor('notifications'), 'notification'); assert.equal(caughtByFor('reconcile'), 'reconcile'); assert.equal(caughtByFor('refs'), null);
  db.close();
});

test('the report gives count, median and max per caught_by and lists the watched PR', () => {
  const db = openDb(':memory:');
  const w = (latency, source, pr = 5, repo = 'o/r') => recordLatency(db, entry({ latencyMs: latency, source, number: pr, repo }), {}, () => NOW);
  w(10e3, 'notifications'); w(30e3, 'notifications'); w(20e3, 'notifications');
  w(90e3, 'reconcile'); w(120e3, 'reconcile');
  w(45e3, 'notifications', 88156, 'dialpad/firespotter');
  w(75e3, 'reconcile', 88156, 'dialpad/firespotter');
  const r = notificationReport(db);
  assert.equal(r.total, 7);
  assert.deepEqual(r.byCaughtBy.notification, { count: 4, medianMs: 25e3, maxMs: 45e3 });
  assert.deepEqual(r.byCaughtBy.reconcile, { count: 3, medianMs: 90e3, maxMs: 120e3 });
  assert.equal(r.watched.key, 'dialpad/firespotter#88156');
  assert.deepEqual(r.watched.caughtBy, ['notification', 'reconcile']);
  assert.deepEqual(r.watched.rows.map(x => [x.pr, x.caughtBy, x.latencyMs]), [[88156, 'notification', 45e3], [88156, 'reconcile', 75e3]]);
  db.close();
});

test('an empty log reports zeroes rather than failing', () => {
  const db = openDb(':memory:');
  const r = notificationReport(db);
  assert.equal(r.total, 0);
  assert.deepEqual(r.byCaughtBy.notification, { count: 0, medianMs: null, maxMs: null });
  assert.deepEqual(r.watched.rows, []); assert.deepEqual(r.watched.caughtBy, []);
  db.close();
});

test('bin/db.mjs notifications-report prints the report of an existing store', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'board-notify-')), 'board.db');
  const db = openDb(file);
  recordLatency(db, entry(), { reason: 'review_requested' }, () => NOW);
  recordLatency(db, entry({ source: 'reconcile', number: 88156, repo: 'dialpad/firespotter', latencyMs: 90e3 }), {}, () => NOW);
  db.close();
  const out = JSON.parse(execFileSync(process.execPath, ['bin/db.mjs', 'notifications-report', '--db', file], { encoding: 'utf8' }));
  assert.equal(out.total, 2);
  assert.equal(out.byCaughtBy.notification.count, 1);
  assert.equal(out.byCaughtBy.reconcile.maxMs, 90e3);
  assert.equal(out.watched.rows[0].caughtBy, 'reconcile');
});
