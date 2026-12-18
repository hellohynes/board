// Back and forward through what you opened. Browser history holds one entry for each change of the open card, the tab or a chip filter; nothing is stored on the server.
// The address bar is the record (#card=..&tab=..&effort=..&area=..&by=.., see hash.js) and each entry also carries its position, so the header's Back and Forward buttons
// know whether there is somewhere to go. The controller takes `history` and `location` as arguments so a test can drive it without a browser.
import { reactive } from 'vue';
import { formatNav, parseNav, sameNav } from './hash.js';

const MAX_KEY = 'board.nav.max';

export function createNav({ history, location, storage = null }) {
  const state = reactive({ idx: 0, max: 0 });
  let started = false, replaceNext = false;
  const saveMax = () => { try { storage && storage.setItem(MAX_KEY, String(state.max)); } catch { /* storage unavailable: Forward just stays off after a reload */ } };
  const urlFor = nav => location.pathname + location.search + formatNav(nav);
  const entryN = () => (history.state && Number.isInteger(history.state.n) ? history.state.n : null);

  return {
    state,
    get canBack() { return state.idx > 0; },
    get canForward() { return state.idx < state.max; },
    // Called once the page has applied the address it was opened with: from here on a change of state makes an entry.
    start(current) {
      const n = entryN();
      state.idx = n == null ? 0 : n;
      let stored = 0;
      try { stored = Number(storage && storage.getItem(MAX_KEY)) || 0; } catch { /* none */ }
      state.max = Math.max(state.idx, n == null ? 0 : stored);
      try { history.replaceState({ n: state.idx }, '', urlFor(current)); } catch { /* sandboxed frame */ }
      saveMax();
      started = true;
    },
    // The next change replaces the current entry instead of adding one (stepping through cards with J and K).
    replaceNext() { replaceNext = true; },
    // `current` is the state the page is in now. Differs from the address -> push an entry (or replace, once).
    sync(current) {
      if (!started) return;
      const same = sameNav(current, parseNav(location.hash));
      if (!same) {
        try {
          if (replaceNext) history.replaceState({ n: state.idx }, '', urlFor(current));
          else { state.idx += 1; state.max = state.idx; history.pushState({ n: state.idx }, '', urlFor(current)); saveMax(); }
        } catch { /* sandboxed frame: the page still works, without history */ }
      }
      replaceNext = false;
    },
    // popstate: the browser moved to another entry. The page applies the address; this keeps the position.
    popped() {
      const n = entryN();
      if (n == null) {
        // An address typed or a link followed: the browser made a new entry that carries none of ours. It follows the one we were on.
        state.idx += 1; state.max = state.idx;
        try { history.replaceState({ n: state.idx }, '', location.pathname + location.search + location.hash); } catch { /* sandboxed frame */ }
      } else state.idx = n;
      if (state.idx > state.max) state.max = state.idx;
      saveMax();
    },
    back() { history.back(); },
    forward() { history.forward(); },
  };
}
