// The Now panel's briefing state: the flag, the last briefing the server built, and the two things the page may do (tell it something, mark a holding item done).
// Nothing here sends to an outside system; the server's routes only write the user's own notes (see briefing/CONTRACT.md, section 6).
import { reactive } from 'vue';
import { postJson } from '../store.js';
import { flagFrom, holdingIdOf, mergeBriefing, routedLine } from './briefing.js';

const KEY = 'board.briefing';
const lget = () => { try { return window.localStorage.getItem(KEY); } catch { return null; } };
const lput = v => { try { if (v) window.localStorage.setItem(KEY, v); else window.localStorage.removeItem(KEY); } catch { /* storage unavailable: the flag lasts for this load */ } };
const flag = flagFrom(window.location.search, lget());
if (flag.store !== null) lput(flag.store);
export const briefingOn = flag.on; // false only with ?briefing=0: the Now panel then shows the old card queue alone

// ?fixture=1 reads /briefing-fixture.json (next/public) instead of the server, for looking at the view without the builder.
// fixture=<name> reads /briefing-fixture-<name>.json.
const fixture = new URLSearchParams(window.location.search).get('fixture');
const SOURCE = fixture && /^[a-z0-9-]+$/.test(fixture) ? `/briefing-fixture${fixture === '1' ? '' : '-' + fixture}.json` : '/api/briefing';

export const POLL_MS = 20000;
export const briefing = reactive({ data: null, error: '', sent: '', sending: false });

let order = {}; // { sectionId: [rowIds] } for this page session: rows keep their place across refreshes
let inflight = null;
export function loadBriefing() {
  if (inflight) return inflight;
  inflight = fetch(SOURCE, { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : Promise.reject(new Error(`the server answered ${r.status}`))))
    .then(j => { const m = mergeBriefing(order, j); order = m.order; briefing.data = m.briefing; briefing.error = ''; })
    .catch(e => { briefing.error = e.message || 'could not reach the board server'; }) // the last briefing stays on screen
    .then(() => { inflight = null; });
  return inflight;
}
// Poll while the view is open, and refresh when the tab comes back. Returns the stop function.
export function watchBriefing() {
  loadBriefing();
  const timer = setInterval(loadBriefing, POLL_MS);
  const back = () => { if (!document.hidden) loadBriefing(); };
  document.addEventListener('visibilitychange', back); window.addEventListener('focus', back);
  return () => { clearInterval(timer); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
}

// Resolves true when the note was taken, so the box can clear itself.
export async function sendInput(text) {
  const t = String(text || '').trim();
  if (!t || briefing.sending) return false;
  briefing.sending = true; briefing.sent = '';
  let res;
  try { res = await postJson('/api/briefing/input', { text: t }); } catch { res = null; }
  briefing.sending = false;
  briefing.sent = routedLine(res, briefing.data && briefing.data.topicMap);
  if (res && res.ok) await loadBriefing();
  return !!(res && res.ok);
}
export async function markHoldingDone(row) {
  const id = holdingIdOf(row, briefing.data && briefing.data.holding);
  if (!id) { briefing.sent = 'Could not find that item in Holding.'; return; }
  let res;
  try { res = await postJson(`/api/briefing/holding/${encodeURIComponent(id)}/done`, {}); } catch { res = null; }
  if (res && res.ok) await loadBriefing(); else briefing.sent = 'Could not mark it done. Try again.';
}
