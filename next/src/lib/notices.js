// Notices: what the board tells the user about the connection and unreadable board data. Ported from app/src/board.js (noticeList, renderNotices, dismissal).
// They show as toasts at the bottom left (NoticeHost), never in the page flow. Dismissed notices are remembered by key + message text for this tab session;
// a changed message shows again, and a restored connection forgets its dismissal. Storage is optional: without it the dismissal is kept in memory.
import { computed, reactive, watch } from 'vue';
import { reconnectNow, server, ui } from '../store.js';
import { clock } from './clock.js';
import { note, refresh } from './refresh.js';
import { briefing, retrySummary } from './briefingStore.js';
import { healthNotices } from './sourceHealth.js';

const DISMISS_KEY = 'board.dismissedNotices';
const dismissed = reactive({});
try { JSON.parse(window.sessionStorage.getItem(DISMISS_KEY) || '[]').forEach(k => { dismissed[k] = true; }); } catch { /* no storage */ }
function saveDismissed() { try { window.sessionStorage.setItem(DISMISS_KEY, JSON.stringify(Object.keys(dismissed))); } catch { /* no storage: kept in memory only */ } }

// Which "Details" disclosures are open, by notice key (they stay open across live updates).
export const detailsOpen = reactive({});
// Which source notices show their reconnect command.
export const reconnectOpen = reactive({});

// Only what needs an answer is a toast: the connection and unreadable board data. Card-writer failures and unreadable board
// files are background failures: they go to board health (lib/health.js), shown in the footer.
export const noticeList = computed(() => {
  const s = server.value, list = [];
  if (!ui.online) list.push(ui.loaded
    ? { key: 'conn', kind: 'warning', alert: true, title: 'Lost the connection to the board server', message: 'Showing the last data. Reconnecting…', retry: 'conn' }
    : { key: 'conn', kind: 'critical', alert: true, title: 'The board server is not reachable', message: 'Retrying…', retry: 'conn' });
  if (s.error) list.push({ key: 'err', kind: 'critical', alert: true, title: 'The board data could not be read', message: ui.loaded ? 'Showing the last good board.' : 'Nothing to show yet.', details: [s.error], retry: 'refresh' });
  // One notice per failing source while the Now panel is reading: its id is the source and the start of the failure, so another failed attempt
  // is the same notice (see lib/sourceHealth.js).
  if (briefing.watching && briefing.data) list.push(...healthNotices(briefing.data.health, briefing.data.tz, Date.parse(briefing.data.generatedAt) || Date.now()));
  // The past-year chart could not be read: the 14-day grids stay. One notice per failure streak (its id carries when the chart was last read).
  if (briefing.watching && briefing.data && briefing.data.year && briefing.data.year.error) {
    const y = briefing.data.year;
    list.push({ key: 'year', id: `year:${y.asOf || 'never'}`, kind: 'warning', alert: false, title: 'GitHub: the year chart could not be read', message: y.weeks && y.weeks.length ? 'Showing the last good chart and the last two weeks.' : 'Showing the last two weeks only.', details: [y.error], retry: 'refresh' });
  }
  // The written summary could not be written: the template headline shows meanwhile. One notice per failed run (its id carries the facts' hash).
  if (briefing.watching && briefing.data && briefing.data.failed) list.push({ key: 'summary', id: `summary:${briefing.data.failed.hash}`, kind: 'warning', alert: false, title: 'The summary could not be written', message: 'Showing the standard headline instead.', details: briefing.data.failed.reason ? [briefing.data.failed.reason] : [], retry: 'summary' });
  list.forEach(n => { n.id = n.id || [n.key, n.title, n.message, (n.details || []).join('|')].join('|'); });
  return list;
});
export const notices = computed(() => noticeList.value.filter(n => !dismissed[n.id]));

export function dismiss(n) { dismissed[n.id] = true; saveDismissed(); }
export function retry(n) { if (n.retry === 'conn') reconnectNow(); else if (n.retry === 'summary') retrySummary(); else refresh(); }

// After an outage: a restored connection forgets its dismissal (the next outage shows again) and the header says "Reconnected hh:mm".
let wasLost = false;
watch(() => ui.online, online => {
  if (!online && ui.loaded) wasLost = true;
  else if (online) {
    if (wasLost) { wasLost = false; note('Reconnected ' + clock(new Date())); }
    const had = Object.keys(dismissed).filter(k => k.startsWith('conn|'));
    if (had.length) { had.forEach(k => delete dismissed[k]); saveDismissed(); }
  }
}, { flush: 'sync' });
