// One indicator, one fact: how fresh what you see is. "updated" is live.generatedAt, the last time the server re-derived GitHub, Jira and agent data (every 2 minutes).
// Live: connected and that data is recent. Stale: a source is failing, or the data is older than STALE_AFTER (two missed 2-minute cycles plus slack for a slow call).
// Offline: the event stream is down. Refresh / Retry shows only in the last two. Same rules as the current page (app/src/board.js, renderLive).
import { computed, watch } from 'vue';
import { live, ui } from '../store.js';
import { clock } from './clock.js';

export const STALE_AFTER = 5 * 60 * 1000;
const NAMES = { github: 'GitHub', jira: 'Jira', hc: 'agents' };

export const fresh = computed(() => {
  const s = live.value.sources || {}, bad = Object.keys(NAMES).filter(k => s[k] && s[k].ok === false);
  const gen = live.value.generatedAt ? Date.parse(live.value.generatedAt) : NaN, at = isNaN(gen) ? '' : clock(live.value.generatedAt);
  const late = !isNaN(gen) && ui.now + ui.skew - gen > STALE_AFTER; // ui.now ticks every 15 s and when the tab comes back
  let state, label, when = '', detail = '';
  if (!ui.online && !ui.loaded && !ui.everFailed) { state = 'connecting'; label = 'Connecting…'; }
  else if (!ui.online) { state = 'offline'; label = 'Offline'; when = at ? ` · showing data from ${at}` : ''; detail = 'Lost the connection to the board server. Reconnecting.'; }
  else if (bad.length || late) {
    state = 'stale'; label = 'Stale';
    const since = bad.length && s[bad[0]].staleSince ? clock(s[bad[0]].staleSince) : '';
    when = bad.length ? ` · ${bad.map(k => NAMES[k]).join(', ')} unavailable${since ? ' since ' + since : ''}` : (at ? ` · updated ${at}` : '');
    detail = bad.length ? bad.map(k => `${NAMES[k]}: ${s[k].error || 'unavailable'}`).join('\n') : `Live data has not refreshed since ${at}.`;
  } else { state = 'live'; label = 'Live'; when = at ? ` · updated ${at}` : ' · waiting'; detail = `Connected. GitHub, Jira and agent data last checked${at ? ' ' + at : ''}.`; }
  // a passing "Refreshed" or "Reconnected" note replaces the words while it lasts; a lost connection outranks it
  const flash = ui.refreshNote && state !== 'connecting' && state !== 'offline' ? { text: ui.refreshNote, warn: ui.refreshWarn } : null;
  return { state, label, when, detail, flash, warn: state === 'stale' || state === 'offline' || !!(flash && flash.warn), needButton: state === 'stale' || state === 'offline' };
});

// What a screen reader hears: once per state or note, never on a tick.
export const sayKey = computed(() => { const f = fresh.value; return f.state + '|' + (f.flash ? f.flash.text : ''); });
export function sayText(prev) {
  const f = fresh.value;
  if (f.flash) return f.flash.text;
  if (f.state === 'connecting' || (f.state === 'live' && prev === 'connecting')) return '';
  return f.label + '.' + (f.when ? ' ' + f.when.replace(/^ · /, '').replace(/^./, c => c.toUpperCase()) + '.' : '');
}

// A lost connection drops any pending note, like the current page does.
watch(() => fresh.value.state, st => { if (st === 'offline') ui.refreshNote = ''; });
