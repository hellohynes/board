// The Now panel's briefing state: the flag, the last briefing the server built, and the two things the page may do (tell it something, mark a holding item done).
// Nothing here sends to an outside system; the server's routes only write the user's own notes (see briefing/CONTRACT.md, section 6).
import { reactive } from 'vue';
import { postJson } from '../store.js';
import { toast } from './drawer.js';
import { createOrderKeeper, flagFrom, holdingIdOf, routedLine } from './briefing.js';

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
// `marked`: { rowId: newest message time (ms) } for rows the reader marked as read this page session; they fade out at once.
// `watching`: the Now panel is open and reading (the failing-source toasts show only then). `forcing`: a Refresh request is in flight.
export const briefing = reactive({ data: null, error: '', sent: '', sending: false, marked: {}, watching: false, forcing: false });

const keeper = createOrderKeeper(); // rows keep their place across polls; opening the panel starts the order over
let inflight = null;
export function loadBriefing() {
  if (inflight) return inflight;
  inflight = fetch(SOURCE, { cache: 'no-store' })
    .then(r => (r.ok ? r.json() : Promise.reject(new Error(`the server answered ${r.status}`))))
    .then(j => { briefing.data = keeper.merge(j); briefing.error = ''; })
    .catch(e => { briefing.error = e.message || 'could not reach the board server'; }) // the last briefing stays on screen
    .then(() => { inflight = null; followWhileRefreshing(); });
  return inflight;
}
// While the server is refreshing connector sources or writing the summary, read the briefing again every few seconds (the same endpoint and the same loader as the
// 20 s poll) so a finished source appears at once; it stops by itself when nothing is refreshing.
const FOLLOW_MS = 3000;
let follow = null;
function followWhileRefreshing() {
  const d = briefing.data;
  // Also while a summary is queued or being written, so the page sees the run start and finish (the scramble needs both).
  const busy = d && ((Array.isArray(d.refreshing) && d.refreshing.length) || (Array.isArray(d.writing) && d.writing.length));
  if (follow || !busy) return;
  follow = setTimeout(() => { follow = null; loadBriefing(); }, FOLLOW_MS);
}
// Poll while the view is open, and refresh when the tab comes back. Returns the stop function.
export function watchBriefing() {
  briefing.watching = true;
  keeper.reset(); // the panel just opened: this read ranks the rows, the polls after it only add and drop
  loadBriefing();
  setTimeout(loadBriefing, 1500); // opening Now also asks the server to refresh stale sources; this read picks up that it started
  const timer = setInterval(loadBriefing, POLL_MS);
  const back = () => { if (!document.hidden) loadBriefing(); };
  document.addEventListener('visibilitychange', back); window.addEventListener('focus', back);
  return () => { briefing.watching = false; clearInterval(timer); document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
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

// The reader has read a Needs-your-response row: it fades out now and the server keeps it out until a newer message arrives.
export async function markRead(row) {
  const seen = row.latestAt && Date.parse(row.latestAt);
  briefing.marked = { ...briefing.marked, [row.id]: Number.isNaN(seen) || seen == null ? Date.now() : seen };
  let res;
  try { res = await postJson('/api/briefing/read', { id: row.id, latestAt: row.latestAt || null }); } catch { res = null; }
  if (res && res.ok) { await loadBriefing(); return true; }
  const { [row.id]: _undone, ...rest } = briefing.marked;
  briefing.marked = rest; // not saved: the row comes back
  toast('Could not mark it as read. Try again.');
  return false;
}

// Refresh: force a recheck of every source (GitHub, Linear, Jira, calendar, Slack and the rest), or of one source when `only` names it.
// The server answers at once and works in the background; the loader then follows `refreshing` until every source has finished.
export async function refreshBriefing(only) {
  if (briefing.forcing) return false;
  briefing.forcing = true;
  let res;
  try { res = await postJson(`/api/briefing/refresh?force=1${only ? `&only=${encodeURIComponent(only)}` : ''}`, {}); } catch { res = null; }
  await loadBriefing();
  briefing.forcing = false;
  if (!res || !res.ok) toast('Could not start the refresh. Try again.');
  return !!(res && res.ok);
}

// Ask the server to write the summary again after a failure (the failed notice's Retry). The server answers at once; the loader follows `writing`.
export async function retrySummary() {
  let res;
  try { res = await postJson('/api/briefing/summary', {}); } catch { res = null; }
  await loadBriefing();
  if (!res || !res.ok) toast('Could not start the summary. Try again.');
  return !!(res && res.ok);
}
