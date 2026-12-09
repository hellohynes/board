// The two GitHub clocks the header and board health read, kept pure so both can share them:
// the last notification poll and the last full reconcile. GitHub events are the main source
// now (a conditional /notifications poll), and the full reconcile is a 30-minute backstop,
// so freshness is judged on these two clocks, not on generatedAt (which only moves on a reconcile).

// Overdue = nothing for this long. Notifications: a few missed 60 s polls.
// Reconcile: the 30-minute cycle plus slack for a slow full derive.
export const NOTIFY_OVERDUE = 5 * 60 * 1000;
export const RECONCILE_OVERDUE = 75 * 60 * 1000;

// Pure: which clock is overdue. A missing timestamp is not overdue (the first poll has not
// happened yet), and a source the server already reports as unavailable (a token without the
// notifications scope) is unavailable, not overdue: board health says so and the header stays
// honest instead of going Stale forever.
export function syncOverdue(sync = {}, now = Date.now()) {
  const age = iso => { const t = iso ? Date.parse(iso) : NaN; return Number.isNaN(t) ? null : Math.max(0, now - t); };
  const n = age(sync.notificationsAt), r = age(sync.reconcileAt);
  return { notifications: !sync.notificationsUnavailable && n !== null && n > NOTIFY_OVERDUE, reconcile: r !== null && r > RECONCILE_OVERDUE };
}

// What the Refresh button does: reconcile when connected, reconnect when the stream is down.
export const refreshIntent = online => (online ? 'refresh' : 'reconnect');
