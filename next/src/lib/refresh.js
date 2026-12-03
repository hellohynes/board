// Refresh: the server re-reads every file and re-derives live data; the page then takes the new state the same way a live update does,
// so the open card, typed text, scroll and filters stay. Used by the header button and by the notices' Retry. The note beside the button
// (header) also carries "Reconnected hh:mm" after an outage.
import { postJson, reloadState, ui } from '../store.js';
import { clock } from './clock.js';

let noteTimer = null;
export function note(text, warn) {
  clearTimeout(noteTimer);
  ui.refreshNote = text; ui.refreshWarn = !!warn;
  noteTimer = setTimeout(() => { ui.refreshNote = ''; }, 6000);
}
export function refresh() {
  if (ui.refreshing) return;
  ui.refreshing = true; note('Refreshing…');
  postJson('/api/refresh', {}).then(j => { if (!j.ok) throw new Error('refresh refused'); return reloadState(); })
    .then(() => note('Refreshed ' + clock(new Date())), () => note('Could not refresh. Is the board server running?', true))
    .then(() => { ui.refreshing = false; });
}
