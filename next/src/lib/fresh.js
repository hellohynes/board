// One indicator, one fact: how fresh what you see is. GitHub events arrive by notification poll
// (every X-Poll-Interval, 60 s by default) and the full reconcile is a 30-minute backstop, so
// "fresh" is judged on those two clocks (lib/sync.js), not on generatedAt, which only moves on a
// reconcile. Live: connected, no source failing, neither clock overdue. Stale: a source is
// failing or a clock is. Offline: the event stream is down. Refresh / Retry shows only in the last two.
import { computed, watch } from 'vue';
import { live, ui } from '../store.js';
import { clock } from './clock.js';
import { syncOverdue, refreshIntent } from './sync.js';

const NAMES = { github: 'GitHub', jira: 'Jira', hc: 'agents' };

export const fresh = computed(() => {
  const s = live.value.sources || {}, bad = Object.keys(NAMES).filter(k => s[k] && s[k].ok === false);
  const sync = live.value.sync || {}, over = syncOverdue(sync, ui.now + ui.skew);
  // "updated" is the newest fact: a 60 s notification poll is fresher than the 30-minute reconcile.
  const stamps = [live.value.generatedAt, sync.notificationsAt, sync.reconcileAt].map(x => Date.parse(x || '')).filter(t => !Number.isNaN(t));
  const at = stamps.length ? clock(new Date(Math.max(...stamps)).toISOString()) : '';
  const late = over.notifications || over.reconcile;
  let state, label, when = '', detail = '';
  if (!ui.online && !ui.loaded && !ui.everFailed) { state = 'connecting'; label = 'Connecting…'; }
  else if (!ui.online) { state = 'offline'; label = 'Offline'; when = at ? ` · showing data from ${at}` : ''; detail = 'Lost the connection to the board server. Reconnecting.'; }
  else if (bad.length || late) {
    state = 'stale'; label = 'Stale';
    const since = bad.length && s[bad[0]].staleSince ? clock(s[bad[0]].staleSince) : '';
    when = bad.length ? ` · ${bad.map(k => NAMES[k]).join(', ')} unavailable${since ? ' since ' + since : ''}`
      : over.notifications ? ` · GitHub events have not polled${sync.notificationsAt ? ' since ' + clock(sync.notificationsAt) : ''}`
        : ` · full reconcile is overdue${sync.reconcileAt ? ' (last ' + clock(sync.reconcileAt) + ')' : ''}`;
    detail = bad.length ? bad.map(k => `${NAMES[k]}: ${s[k].error || 'unavailable'}`).join('\n')
      : over.notifications ? 'The GitHub notifications poll has not run recently. Push or Refresh to reconcile.'
        : 'The full reconcile has not run recently. Refresh to reconcile.';
  } else { state = 'live'; label = 'Live'; when = at ? ` · updated ${at}` : ' · waiting'; detail = `Connected. GitHub, Jira and agent data last checked${at ? ' ' + at : ''}.`; }
  // a passing "Refreshed" or "Reconnected" note replaces the words while it lasts; a lost connection outranks it
  const flash = ui.refreshNote && state !== 'connecting' && state !== 'offline' ? { text: ui.refreshNote, warn: ui.refreshWarn } : null;
  return { state, label, when, detail, flash, warn: state === 'stale' || state === 'offline' || !!(flash && flash.warn), needButton: state === 'stale' || state === 'offline' };
});

// What the Refresh button does: reconcile when connected, reconnect when the stream is down.
export const onRefreshIntent = () => refreshIntent(ui.online);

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
