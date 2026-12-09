// Board health: what is quietly going wrong in the background (App.vue feeds it the server's warnings and the
// GitHub sync clocks), shown in the footer and never as a toast over the Now panel.
// A card-writer failure is retried by the writer itself, and an unreadable board file leaves the rest of the board
// working, so neither needs an answer from the user right now. What does need one (the server is unreachable, the
// board data cannot be read) stays a notice with a Retry (lib/notices.js).
import { syncOverdue } from './sync.js';

// The card writer's own failure lines, as the server words them (lib/scribestate.mjs).
export const SCRIBE_WARNING = /^The card writer could not update "/;

const hhmm = iso => { const t = Date.parse(iso || ''); if (Number.isNaN(t)) return null; const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };

// The GitHub sync line: the last notification poll and the last full reconcile, with an
// overdue or unavailable clock called out. null when the server sent no sync at all.
export function syncHealth(sync = {}, now = Date.now()) {
  if (!sync || (!sync.notificationsAt && !sync.reconcileAt && !sync.notificationsError && !sync.userEventsError && !sync.refsError)) return null;
  const over = syncOverdue(sync, now), n = hhmm(sync.notificationsAt), r = hhmm(sync.reconcileAt), parts = [];
  parts.push(n ? `events polled ${n}` : 'events not polled yet');
  if (sync.notificationsUnavailable) parts.push('notifications unavailable');
  else if (sync.notificationsError) parts.push(`events failing: ${sync.notificationsError}`);
  // Your own GitHub events (work and personal login): said only when something is wrong, with the account named in the details.
  if (sync.userEventsUnavailable) parts.push('user events unavailable');
  else if (sync.userEventsError) parts.push(`user events failing: ${sync.userEventsError}`);
  // The local ref watcher (pushes and fetches in your checkouts): said only when it fails.
  if (sync.refsError) parts.push(`ref watcher failing: ${sync.refsError}`);
  parts.push(r ? `reconcile ${r}` : 'reconcile not run yet');
  if (over.notifications) parts.push('events overdue');
  if (over.reconcile) parts.push('reconcile overdue');
  return {
    key: 'sync', text: `GitHub sync · ${parts.join(' · ')}`,
    details: [sync.notificationsError, sync.userEventsError, sync.refsError, sync.notificationsAt, sync.reconcileAt].filter(Boolean),
    warn: over.notifications || over.reconcile || !!sync.notificationsError || !!sync.notificationsUnavailable || !!sync.userEventsError || !!sync.userEventsUnavailable || !!sync.refsError,
  };
}

// Pure: the problems for a list of server warnings (and the sync clocks). One line per kind,
// the raw messages kept as details. Items carry `warn` (default true) so a healthy sync line
// does not turn the footer into a warning.
export function healthItems(warnings = [], sync = null, now = Date.now()) {
  const scribe = [], files = [];
  for (const w of warnings || []) (SCRIBE_WARNING.test(w) ? scribe : files).push(w);
  const out = [];
  if (scribe.length) {
    const ids = scribe.map(w => (/^The card writer could not update "([^"]*)"/.exec(w) || [])[1] || '?');
    out.push({ key: 'scribe', text: scribe.length === 1 ? `Card writer could not update ${ids[0]} (the old text stays)` : `Card writer could not update ${scribe.length} cards (the old text stays): ${ids.join(', ')}`, details: scribe });
  }
  if (files.length) out.push({ key: 'files', text: files.length === 1 ? files[0] : `${files.length} board files could not be read`, details: files });
  const syncItem = syncHealth(sync || {}, now);
  if (syncItem) out.push(syncItem);
  return out;
}
