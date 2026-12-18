// The drawer's Status menu and the line under a card's title, as plain data so they can be checked without a browser.
// A card's own status (Working, Ready to merge, Changes requested, Done ...) is derived from live evidence: the menu shows it as text
// and never offers it as a choice. The menu only sets what a person can decide: hold, pause, archive and their undo.
import { dateOnly, dateTime } from './clock.js';

export const MENU_IDS = ['hold-tomorrow', 'hold-next-week', 'hold-date', 'pause', 'resume', 'bring-back', 'archive'];

const morning = d => { const x = new Date(d); x.setHours(8, 0, 0, 0); return x; };

// 8 AM tomorrow, and 8 AM on the next Monday (a Monday asks for the one after it, so "next week" is never today or tomorrow).
export function holdTimes(now = new Date()) {
  const t = new Date(now); t.setDate(t.getDate() + 1);
  const m = new Date(now); m.setDate(m.getDate() + (((8 - m.getDay()) % 7) || 7));
  return { tomorrow: morning(t).toISOString(), nextWeek: morning(m).toISOString() };
}

// A picked date holds until 8 AM that day; today or the past is no hold, so it returns null.
export function dateToHold(ymd, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
  if (!m) return null;
  const at = morning(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return at.getTime() > now.getTime() ? at.toISOString() : null;
}

export function statusMenu(card, now = new Date()) {
  const times = holdTimes(now);
  const held = !!card.hold, paused = !!card.paused;
  const note = held ? 'On hold until ' + dateTime(card.hold.until) : paused ? 'Paused' : '';
  const items = [];
  if (paused) items.push({ id: 'resume', label: 'Resume' });
  else {
    if (held) items.push({ id: 'bring-back', label: 'Bring back' });
    items.push({ id: 'hold-tomorrow', label: 'Hold until tomorrow morning', until: times.tomorrow });
    items.push({ id: 'hold-next-week', label: 'Hold until next week', until: times.nextWeek });
    items.push({ id: 'hold-date', label: 'Hold until a date…' });
    items.push({ id: 'pause', label: 'Pause until I resume it' });
  }
  items.push({ id: 'archive', label: 'Archive' });
  // card.status is the derived text. A held or paused card keeps its derived column in holdFrom or pausedFrom.
  return { derived: card.status || '', note, items };
}

export function cardSub(card, streamName) {
  return [streamName, card.ref, card.branch, card.decision ? 'Decision' : '',
    card.createdAt ? 'created ' + dateOnly(card.createdAt) : '', card.touchedAt ? 'updated ' + dateTime(card.touchedAt) : ''].filter(Boolean).join(' · ');
}
