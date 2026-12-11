// The notification latency log, kept in the store for a 24-hour measurement.
//
// Every PR change the latency log (lib/gh-latency.mjs) reports carries the path that noticed it.
// Only two paths are measured here: a GitHub notification poll (`notification`) and the paced
// reconcile (`reconcile`). A change the notification missed is therefore visible as a reconcile
// row for the same PR. The event time is GitHub's own time for the change and reflected_at is
// when the targeted refetch finished and the live state held it, so latency_ms is the real gap.
//
// Pure SQL helpers over an open connection; the server calls recordLatency and bin/db.mjs calls
// notificationReport. A source that is not one of the two measured paths is not recorded.

// GitHub event sources (gh-latency's entry.source) -> the caught_by value.
export const CAUGHT_BY = { notifications: 'notification', reconcile: 'reconcile' };
// The merge-queue PR the measurement follows: slow to land, so its row says which path caught it.
export const WATCH = { repo: 'dialpad/firespotter', pr: 88156 };

export const caughtByFor = source => CAUGHT_BY[String(source || '')] || null;

const isNum = v => typeof v === 'number' && Number.isFinite(v);
const median = nums => {
  if (!nums.length) return null;
  const a = nums.slice().sort((x, y) => x - y), m = a.length >> 1;
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
};

// One row for one latency entry, when its path is measured. `reason` is the notification's reason
// ('mention', 'review_requested', ...) or the reconcile's own word; null when unknown.
// Returns the new row id, or null when nothing was written.
export function recordLatency(db, entry, { reason = null } = {}, now = Date.now) {
  if (!db || !entry) return null;
  const caughtBy = caughtByFor(entry.source);
  const pr = Number(entry.number);
  if (!caughtBy || !entry.repo || !Number.isInteger(pr)) return null;
  const latency = isNum(entry.latencyMs) ? Math.max(0, Math.round(entry.latencyMs)) : null;
  const r = db.prepare(`INSERT INTO notification_log (at, repo, pr, reason, event_time, reflected_at, latency_ms, caught_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(new Date(now()).toISOString(), String(entry.repo), pr, reason == null ? null : String(reason), entry.eventAt || null, entry.seenAt || null, latency, caughtBy);
  return Number(r.lastInsertRowid);
}

const stats = rows => {
  const nums = rows.map(r => r.latency_ms).filter(isNum);
  return { count: rows.length, medianMs: median(nums), maxMs: nums.length ? Math.max(...nums) : null };
};
const asRow = r => ({ at: r.at, repo: r.repo, pr: r.pr, reason: r.reason, eventTime: r.event_time, reflectedAt: r.reflected_at, latencyMs: r.latency_ms, caughtBy: r.caught_by });

// The report over whatever rows exist (the 24 hours accrue after the deploy): count, median and max
// per caught_by, and every row for the watched PR so "notification or reconcile" is readable.
export function notificationReport(db, { watch = WATCH } = {}) {
  // An older store may not have the table yet (the server adds it on its next open): an empty report, not an error.
  const ready = db && db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notification_log'").get();
  const rows = ready
    ? db.prepare('SELECT at, repo, pr, reason, event_time, reflected_at, latency_ms, caught_by FROM notification_log ORDER BY id').all()
    : [];
  const by = { notification: [], reconcile: [] };
  for (const r of rows) (by[r.caught_by] ||= []).push(r);
  const name = String(watch.repo || '').split('/').pop();
  const watched = rows.filter(r => r.pr === watch.pr && String(r.repo || '').split('/').pop() === name);
  return {
    total: rows.length,
    byCaughtBy: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, stats(v)])),
    watched: { key: `${watch.repo}#${watch.pr}`, caughtBy: [...new Set(watched.map(r => r.caught_by))], rows: watched.map(asRow) },
  };
}
