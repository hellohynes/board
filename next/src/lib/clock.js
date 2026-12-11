// Times on the page: 12-hour with AM/PM ("2:28 PM"), never 24-hour. Same output as app/src/clock.cjs.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const time = d => { const h = d.getHours(); return `${h % 12 || 12}:${('0' + d.getMinutes()).slice(-2)} ${h < 12 ? 'AM' : 'PM'}`; };
const month = d => `${MONTHS[d.getMonth()]} ${d.getDate()}`;
// "Today 2:28 PM" or "Nov 16 2:28 PM"; text that is not a date comes back as written
export function stamp(iso, now) {
  const d = new Date(iso); if (isNaN(d)) return String(iso == null ? '' : iso);
  const t = now || new Date();
  return d.toDateString() === t.toDateString() ? 'Today ' + time(d) : month(d) + ' ' + time(d);
}
// "Dec 10" and "Dec 10, 9:15 PM": the drawer's created and updated times. Always the date, never "Today", because the date is the point.
export const dateOnly = iso => { const d = new Date(iso); return isNaN(d) ? '' : month(d); };
export const dateTime = iso => { const d = new Date(iso); return isNaN(d) ? '' : month(d) + ', ' + time(d); };
export const clock = (iso, now) => stamp(iso, now).replace(/^Today /, '');
export function day(ymd) { const t = Date.parse(ymd + 'T12:00:00'); return isNaN(t) ? '' : month(new Date(t)); }
// how long: "45s", "4m", "2h 5m", "3d"
export function span(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60); if (m < 60) return m + 'm';
  const h = Math.floor(m / 60); if (h < 24) return h + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
  return Math.floor(h / 24) + 'd';
}
