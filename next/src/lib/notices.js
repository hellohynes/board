// Notices: what the board tells the user about the connection, board data and unreadable files. Ported from app/src/board.js (noticeList, renderNotices, dismissal).
// They show as toasts at the bottom left (NoticeHost), never in the page flow. Dismissed notices are remembered by key + message text for this tab session;
// a changed message shows again, and a restored connection forgets its dismissal. Storage is optional: without it the dismissal is kept in memory.
import { computed, reactive, watch } from 'vue';
import { reconnectNow, server, ui } from '../store.js';
import { clock } from './clock.js';
import { note, refresh } from './refresh.js';

const DISMISS_KEY = 'board.dismissedNotices';
const dismissed = reactive({});
try { JSON.parse(window.sessionStorage.getItem(DISMISS_KEY) || '[]').forEach(k => { dismissed[k] = true; }); } catch { /* no storage */ }
function saveDismissed() { try { window.sessionStorage.setItem(DISMISS_KEY, JSON.stringify(Object.keys(dismissed))); } catch { /* no storage: kept in memory only */ } }

// Which "Details" disclosures are open, by notice key (they stay open across live updates).
export const detailsOpen = reactive({});

// A card-writer failure ("The card writer could not update "<id>": ...") is retried by the writer itself; Refresh would only re-read its state, so it has no Retry.
const SCRIBE = /^The card writer could not update "/;
export const noticeList = computed(() => {
  const s = server.value, list = [], scribeW = [], fileW = [];
  s.warnings.forEach(w => (SCRIBE.test(w) ? scribeW : fileW).push(w));
  if (!ui.online) list.push(ui.loaded
    ? { key: 'conn', kind: 'warning', alert: true, title: 'Lost the connection to the board server', message: 'Showing the last data. Reconnecting…', retry: 'conn' }
    : { key: 'conn', kind: 'critical', alert: true, title: 'The board server is not reachable', message: 'Retrying…', retry: 'conn' });
  if (s.error) list.push({ key: 'err', kind: 'critical', alert: true, title: 'The board data could not be read', message: ui.loaded ? 'Showing the last good board.' : 'Nothing to show yet.', details: [s.error], retry: 'refresh' });
  if (fileW.length) list.push({ key: 'files', kind: 'warning', title: fileW.length === 1 ? 'A board file could not be read' : fileW.length + ' board files could not be read', message: fileW.length === 1 ? fileW[0] : 'The rest of the board still loads.', details: fileW.length === 1 ? null : fileW, retry: 'refresh' });
  if (scribeW.length) {
    const ids = scribeW.map(w => (/^The card writer could not update "([^"]*)"/.exec(w) || [])[1] || '?');
    list.push({ key: 'scribe', kind: 'warning', title: scribeW.length === 1 ? 'Could not update the text of card ' + ids[0] : 'Could not update the text of ' + scribeW.length + ' cards', message: scribeW.length === 1 ? 'The old text stays.' : 'The old text stays on each: ' + ids.join(', ') + '.', details: scribeW });
  }
  list.forEach(n => { n.id = [n.key, n.title, n.message, (n.details || []).join('|')].join('|'); });
  return list;
});
export const notices = computed(() => noticeList.value.filter(n => !dismissed[n.id]));

export function dismiss(n) { dismissed[n.id] = true; saveDismissed(); }
export function retry(n) { if (n.retry === 'conn') reconnectNow(); else refresh(); }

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
