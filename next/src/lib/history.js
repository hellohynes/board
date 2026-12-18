// The page's one history controller (lib/nav.js) bound to the store: what is open, the tab and the chip filters, written to the address bar as they change.
import { watch } from 'vue';
import { ui } from '../store.js';
import { formatNav } from './hash.js';
import { createNav } from './nav.js';

const session = (() => { try { return window.sessionStorage; } catch { return null; } })();
export const nav = createNav({ history: window.history, location: window.location, storage: session });

// The state the address bar should name now. Settings, chat and the new-effort form are panels, not places: they take no entry.
export const currentNav = () => ({
  card: ui.view && (ui.view.type === 'card' || ui.view.type === 'effortcard') ? ui.view.id : '',
  tab: ui.page, effort: ui.fEffort || '', area: ui.fArea || '', by: ui.groupBy,
});

// Called once by App. After the page has applied the address it opened with, start() begins recording; a change of state after that is one entry.
export function bindNav() {
  watch(() => formatNav(currentNav()), () => nav.sync(currentNav()), { flush: 'post' });
}
