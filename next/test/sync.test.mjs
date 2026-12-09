import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncOverdue, refreshIntent, NOTIFY_OVERDUE, RECONCILE_OVERDUE } from '../src/lib/sync.js';

const NOW = Date.parse('2026-12-09T12:00:00Z');
const ago = ms => new Date(NOW - ms).toISOString();

test('syncOverdue: neither clock overdue while both are inside their window', () => {
  assert.deepEqual(syncOverdue({ notificationsAt: ago(60e3), reconcileAt: ago(30 * 60e3) }, NOW), { notifications: false, reconcile: false });
  assert.deepEqual(syncOverdue({}, NOW), { notifications: false, reconcile: false }, 'nothing polled yet is not overdue');
});
test('syncOverdue: each clock goes overdue on its own, after its own limit', () => {
  assert.equal(syncOverdue({ notificationsAt: ago(NOTIFY_OVERDUE + 1) }, NOW).notifications, true);
  assert.equal(syncOverdue({ notificationsAt: ago(NOTIFY_OVERDUE - 1) }, NOW).notifications, false);
  assert.equal(syncOverdue({ reconcileAt: ago(RECONCILE_OVERDUE + 1) }, NOW).reconcile, true);
  assert.equal(syncOverdue({ reconcileAt: ago(RECONCILE_OVERDUE - 1) }, NOW).reconcile, false);
  const both = syncOverdue({ notificationsAt: ago(10 * 60e3), reconcileAt: ago(90 * 60e3) }, NOW);
  assert.deepEqual(both, { notifications: true, reconcile: true });
  assert.equal(syncOverdue({ notificationsAt: ago(10 * 60e3), notificationsUnavailable: true }, NOW).notifications, false, 'unavailable is not overdue');
});
test('the Refresh button reconciles when connected and reconnects when the stream is down', () => {
  assert.equal(refreshIntent(true), 'refresh');
  assert.equal(refreshIntent(false), 'reconnect');
});
