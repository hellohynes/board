// The Briefing view's pure rules: the flag, the order a reader keeps, and the text and grid shapes the view draws.
// No Vue and no DOM here, so every rule runs in node tests (next/test/briefing.test.mjs).

// ---------- the flag ----------
// The briefing is the Now panel. ?briefing=0 turns it off (the old card queue shows alone) and keeps it off; ?briefing=1 turns it back on.
// `store` is what to write to localStorage (null: leave it; '' removes it; '0' is the stored off switch).
export function flagFrom(search, stored) {
  const q = new URLSearchParams(search || '').get('briefing');
  if (q === '0') return { on: false, store: '0' };
  if (q === '1') return { on: true, store: '' };
  return { on: stored !== '0', store: null };
}

// ---------- never reorder what is being read ----------
// Rows already shown keep their place; rows that are gone drop; new rows go to the end, in the order the server sent them.
// The newest content wins for a row that stays.
export function orderRows(prevIds, rows) {
  const byId = new Map(rows.map(r => [r.id, r]));
  const kept = (prevIds || []).filter(id => byId.has(id));
  const known = new Set(kept);
  return kept.map(id => byId.get(id)).concat(rows.filter(r => !known.has(r.id)));
}
// `order` is { sectionId: [rowIds] }, kept for the session. Returns the briefing with every section's rows ordered, and the order for the next refresh.
// Everything outside the rows (headline, grid, holding list) is taken as sent: it updates in place.
export function mergeBriefing(order, briefing) {
  const next = {};
  const sections = (briefing.sections || []).map(s => {
    const rows = orderRows((order || {})[s.id], s.rows || []);
    next[s.id] = rows.map(r => r.id);
    return { ...s, rows };
  });
  return { briefing: { ...briefing, sections }, order: next };
}

// The order is kept for as long as the panel stays open and starts over when it opens: a poll never moves a row under the reader, an open re-ranks.
// merge(briefing) -> the briefing with its rows in the kept order; reset() forgets the order, so the next merge takes the server's.
export function createOrderKeeper() {
  let order = {};
  return {
    merge(briefing) { const m = mergeBriefing(order, briefing); order = m.order; return m.briefing; },
    reset() { order = {}; },
  };
}

// ---------- the Queue and Needs your response ----------
// The Queue shows this many rows and folds the rest behind a button (the payload's limits.needs_you_shown says the same).
export const QUEUE_SHOWN = 8;
// -> { rows, hidden }: the first `shown` rows, or all of them once opened; `hidden` is how many the fold holds back.
export function capRows(rows, shown = QUEUE_SHOWN, all = false) {
  const list = rows || [];
  if (all || list.length <= shown) return { rows: list, hidden: 0 };
  return { rows: list.slice(0, shown), hidden: list.length - shown };
}
// The panel's own names for the sections it draws (the builder's titles stay as the contract has them).
const SECTION_TITLES = { needs_you: 'Queue', people: 'Needs your response' };
export const sectionTitle = s => SECTION_TITLES[s.id] || s.title;
// A row the reader marked as read stays out until a newer message arrives. `marks` is { rowId: the newest message time (ms) the reader saw }.
// The page applies it at once, before the server has answered, so the row fades out on the click.
export function isMarked(row, marks) {
  if (!marks || !Object.hasOwn(marks, row.id)) return false;
  const at = Date.parse(row.latestAt || '');
  return Number.isNaN(at) || at <= marks[row.id];
}
// Whether a message needs a "Show more": it runs past what the clamp shows.
export const isLong = text => { const t = String(text || ''); return t.length > 280 || t.split('\n').length > 4; };

// ---------- text ----------
const dayKey = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const dayNum = key => Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)) / 864e5;
// "10:30 AM" for a meeting today, "Tomorrow 9:00 AM" or "Mon 9:00 AM" for another day, in the briefing's zone.
export function meetingTime(meeting, now, tz) {
  const start = meeting && new Date(meeting.start);
  if (!start || Number.isNaN(start.getTime())) return '';
  const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(start).replace(/\s/g, ' ');
  const diff = dayNum(dayKey(start, tz)) - dayNum(dayKey(new Date(now), tz));
  if (diff === 0) return time;
  const day = diff === 1 ? 'Tomorrow' : new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(start);
  return `${day} ${time}`;
}
// The left column of a meeting: "10:30" for the morning, "1:30 PM" for the afternoon, and a day word under it for another day.
export function meetingWhen(meeting, now, tz) {
  const t = meetingTime(meeting, now, tz);
  if (!t) return { time: '', day: '' };
  const m = /^(?:(Tomorrow|[A-Z][a-z]{2}) )?(\d{1,2}:\d{2}) (AM|PM)$/.exec(t);
  if (!m) return { time: t, day: '' };
  return { time: m[3] === 'PM' ? `${m[2]} PM` : m[2], day: m[1] || '' };
}
// The first letter of a line's subject in capitals when the whole first word is lower case ("config agent" -> "Config agent"); "iOS Weekly Sync" stays.
export const capFirst = text => (/^[a-z]+(?:\s|$)/.test(String(text || '')) ? text[0].toUpperCase() + text.slice(1) : String(text || ''));
// "Good morning, Josh." by the reader's local hour (morning until 11:59, afternoon until 4:59 PM, then evening); no name, no comma.
export function greeting(hour, name) {
  const part = hour >= 5 && hour < 12 ? 'morning' : hour >= 12 && hour < 17 ? 'afternoon' : 'evening';
  return `Good ${part}${name ? `, ${name}` : ''}.`;
}
// "Wednesday, Dec 9 · 9:40 AM" in the given zone (the reader's own when none is given).
export function dateLine(ms, tz) {
  const d = new Date(ms);
  const day = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long', month: 'short', day: 'numeric' }).format(d);
  const time = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(d).replace(/\s/g, ' ');
  return `${day} \u00b7 ${time}`;
}
// The reader's hour in the given zone (the reader's own when none is given).
export const hourOf = (ms, tz) => Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date(ms)));
// Google Calendar's day view for the day of `ms` in `tz`: what "Full day" opens.
export function dayViewUrl(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `https://calendar.google.com/calendar/u/0/r/day/${p.year}/${p.month}/${p.day}`;
}
export function initials(name) {
  const w = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '?';
  return (w[0][0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase();
}
export const notConnectedLine = names => `Not connected: ${(names || []).join(', ')}`;
// What a section shows when it has no rows to draw (a section whose rows were all marked as read has no line from the server).
const EMPTY_LINES = { needs_you: 'Nothing needs you right now', people: 'Nobody is waiting on you' };
export function sectionNote(s) {
  if (s.status === 'not_connected') return { kind: 'not_connected', text: notConnectedLine(s.notConnected) };
  if (!(s.rows || []).length) return { kind: 'empty', text: s.emptyLine || EMPTY_LINES[s.id] || 'Nothing here' };
  return { kind: 'rows', text: '' };
}
// A meeting's agenda bullets, as the server chose and ordered them (each carries its source), at most `max`.
export const agendaBullets = (row, max = 4) => ((row.detail && row.detail.items) || []).slice(0, max);
// The card a link opens inside this page, or '' for any other link (those open in a new tab).
export function cardIdFromHref(href, origin) {
  const m = /^(.*?)\/?#card=(.+)$/.exec(String(href || ''));
  if (!m || (m[1] && m[1] !== origin)) return '';
  try { return decodeURIComponent(m[2]); } catch { return m[2]; }
}
// The line under the input box once the server answered.
export function routedLine(res, topicMap) {
  if (!res || !res.ok) return res && res.error ? `Not sent: ${res.error}` : 'Not sent. Try again.';
  if (res.routedTo !== 'effort') return 'Saved to Holding';
  const t = ((topicMap && topicMap.topics) || []).find(x => x.id === res.effortId || x.streamId === res.effortId);
  return `Sent to ${t ? t.name : res.effortId || 'the effort'}`;
}
// The holding entry a Holding row stands for: its id, or "holding:<id>".
export function holdingIdOf(row, holding) {
  const id = String(row.id).replace(/^holding:/, '');
  if (!holding) return /^h_/.test(id) ? id : null;
  return holding.some(h => h.id === id) ? id : null;
}

// ---------- the contribution grid ----------
// Five levels (0 to 4) from the count of PRs and tickets. The scale never drops under 4, so a single item is the lightest shade, not the darkest.
export function levelFor(count, max) {
  if (!count) return 0;
  return Math.min(4, Math.ceil((count / Math.max(max, 4)) * 4));
}
const utc = date => new Date(`${date}T00:00:00Z`);
// Week columns, Monday on top, Sunday at the bottom, the days outside the range left empty. Returns { weeks: [[cell|null x 7]], max }.
const mondayIndex = t => (t.getUTCDay() + 6) % 7;
export function gridWeeks(days) {
  if (!days || !days.length) return { weeks: [], max: 0 };
  const cells = days.map(d => ({ ...d, count: (d.prs || 0) + (d.tickets || 0) }));
  const max = Math.max(...cells.map(c => c.count));
  const first = utc(cells[0].date), start = first.getTime() - mondayIndex(first) * 864e5;
  const weeks = [];
  cells.forEach(c => {
    const t = utc(c.date), w = Math.floor((t.getTime() - start) / (7 * 864e5));
    if (!weeks[w]) weeks[w] = Array(7).fill(null);
    weeks[w][mondayIndex(t)] = { ...c, level: levelFor(c.count, max) };
  });
  return { weeks: Array.from(weeks, w => w || Array(7).fill(null)), max };
}
// ---------- the past-year chart ----------
// Level 0 is no contribution; each number below is the first count of the next level (1 to 4, 5 to 9, 10 to 19, 20 or more, picked so this account's past year spreads over the four shades). The only place
// the year chart's shades are decided: GitHub counts commits, PRs, reviews and issues, so the 14-day grid's relative scale does not fit it.
export const YEAR_LEVEL_STARTS = [1, 5, 10, 20];
export const yearLevel = count => (count > 0 ? YEAR_LEVEL_STARTS.filter(t => count >= t).length : 0);
// The server's `year` ({ from, weeks: [[count|null x 7]] }) as cells: Sunday on top, the date of each from `from` (the Sunday of the first column).
export function yearCells(year) {
  if (!year || !year.from || !year.weeks || !year.weeks.length) return [];
  const start = utc(year.from).getTime();
  return year.weeks.map((week, w) => week.map((count, r) => (count == null ? null : { date: new Date(start + (7 * w + r) * 864e5).toISOString().slice(0, 10), count, level: yearLevel(count) })));
}
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const yearCellTitle = d => `${new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(utc(d.date)).replace(',', '')}: ${d.count ? plural(d.count, 'contribution', 'contributions') : 'no contributions'}`;
// The tooltip and screen-reader text of one day.
export function cellTitle(d) {
  const day = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(utc(d.date)).replace(',', '');
  const parts = [];
  if (d.prs) parts.push(`${plural(d.prs, 'PR', 'PRs')} merged`);
  if (d.tickets) parts.push(`${plural(d.tickets, 'ticket', 'tickets')} closed`);
  return `${day}: ${parts.join(', ') || 'nothing'}`;
}

// ---------- sources ----------
// The sources a connector refreshes on a timer; the page lists when each last refreshed and, when a refresh keeps failing, since when.
export const CONNECTOR_SOURCES = [['github', 'GitHub'], ['linear', 'Linear'], ['jira', 'Jira'], ['calendar', 'Calendar'], ['slack', 'Slack'], ['drive', 'Drive'], ['confluence', 'Confluence'], ['transcripts', 'Meeting recaps']];
const timeOnly = (iso, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
const clock = (iso, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
export function agoText(iso, now) {
  const min = Math.max(0, Math.round((new Date(now) - new Date(iso)) / 60000));
  if (min < 2) return 'just now';
  if (min < 90) return `${min} min ago`;
  const h = Math.round(min / 60);
  return h < 36 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}
// sourceTable rows (GET /api/briefing/sources) -> [{ source, label, text, stale, refreshing }] for the connector sources. A source that is stale says
// since when the refresh has been failing and what the last good copy is; one never fetched says so. `refreshing` is the briefing's
// [{ source, state: 'running' | 'queued' }]: a running source reads "Refreshing calendar…" with the age of what is shown, a queued one "Waiting to refresh".
export function sourceLines(table, now, tz = 'America/New_York', refreshing = []) {
  return CONNECTOR_SOURCES.map(([source, label]) => {
    const busy = (refreshing || []).find(r => r.source === source);
    const rows = (table || []).filter(r => r.source === source);
    const fetched = rows.map(r => r.fetchedAt).filter(Boolean).sort().pop() || null;
    const stale = rows.map(r => r.staleSince).find(Boolean) || null;
    const err = rows.map(r => r.refreshError).find(Boolean) || '';
    const via = { direct: ' (direct)', connector: ' (connector run)' }[rows.map(r => r.path).find(Boolean)] || '';
    const age = fetched ? ` (shown: ${agoText(fetched, now)})` : '';
    if (busy) return { source, label, stale: false, refreshing: true, text: `${busy.state === 'running' ? `Refreshing ${label.toLowerCase()}…` : 'Waiting to refresh'}${age}` };
    if (stale) return { source, label, stale: true, text: `Stale since ${clock(stale, tz)}${fetched ? `, last refreshed ${agoText(fetched, now)}` : ''}${err ? `: ${err}` : ''}` };
    if (fetched) return { source, label, stale: false, text: `As of ${timeOnly(fetched, tz)}, ${agoText(fetched, now)}${via}` };
    return { source, label, stale: false, text: 'Not connected' };
  });
}
