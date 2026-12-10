// Calendar input for the briefing, read directly (no model, no tokens) through the `gws` CLI. gws holds the Google login in the
// keychain and refreshes its own tokens; this file never sees one. Read-only: only `events list` is ever called.
// A second calendar (another Google login, another org) is one more `account` entry: the window, mapping and filters are the same.
import { homedir } from 'node:os';
import { run as defaultRun } from '../../hc.mjs';
import { nyMidnight } from '../connectors/common.mjs';
import { nowMs, iso, envelope, scrubber, plural } from './common.mjs';

const MAX_PAGES = 4;
const MAX_ATTENDEES = 15;
const FIELDS = 'nextPageToken,items(id,status,eventType,summary,description,start,end,htmlLink,hangoutLink,visibility,organizer,creator,attendees(email,displayName,responseStatus,self),attachments(title,fileUrl),conferenceData(entryPoints(entryPointType,uri)))';
// Types that are never a meeting on the user's day. outOfOffice goes to data.ooo instead.
const SKIP_TYPES = new Set(['workingLocation', 'birthday', 'focusTime', 'outOfOffice']);
const RESPONSES = ['accepted', 'declined', 'tentative', 'needsAction'];
// An expired Google re-auth shows up as invalid_grant or invalid_rapt; a revoked or missing login reads like the others.
const AUTH = /invalid_grant|invalid_rapt|invalid_token|unauthenticated|autherror|auth error|login required|no credentials|not (logged|signed) in|not authenticated|gws auth|reauth|token (has been )?(expired|revoked)|"code"\s*:\s*401/i;
export const GOOGLE_EXPIRED = 'Google login expired; run: gws auth login';

export const defaultGwsBin = (env = process.env) => env.GWS_BIN || homedir() + '/Library/pnpm/bin/gws';

// "ana.lee@x.com" -> "Ana Lee": the display name when Google has none.
export function nameFromEmail(email) {
  const local = String(email || '').split('@')[0].replace(/\+.*$/, '');
  return local.split(/[._-]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ') || String(email || '');
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
// Google's descriptions are HTML: block ends become newlines, tags go, entities decode, whitespace is tidied, cut to 400.
export function plainText(html, max = 400) {
  let t = String(html == null ? '' : html)
    .replace(/<\s*br\s*\/?>|<\/(p|div|li|ul|ol|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#?\w+);/g, (m, e) => (e in ENT ? ENT[e] : /^#\d+$/.test(e) ? String.fromCodePoint(Number(e.slice(1))) : m))
    .replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (t.length > max) t = t.slice(0, max - 1).trimEnd() + '…';
  return t;
}

// gws prints a status line ("Using keyring backend: keyring") before the JSON on some builds, on stderr on others: parse from the first "{".
export function parseGws(stdout) {
  const s = String(stdout || '');
  const a = s.indexOf('{');
  if (a < 0) throw new Error('no JSON in the gws output');
  return JSON.parse(s.slice(a));
}

const utc = t => iso(Date.parse(t)).replace('.000Z', 'Z');
const lower = s => String(s || '').toLowerCase();

// One API event -> the calendar envelope's event, or null when it is not a work meeting of mine.
// Personal means: nobody else is invited and I made it (a haircut, a reminder). An invite someone else sent me stays even when the
// guest list is hidden from me, so the response entry is the only attendee.
export function mapEvent(e, { org, owner }) {
  if (!e || e.status === 'cancelled' || SKIP_TYPES.has(e.eventType)) return null;
  const start = e.start && e.start.dateTime, end = e.end && e.end.dateTime;
  if (!start || !end) return null; // an all-day event has date, not dateTime
  const att = Array.isArray(e.attendees) ? e.attendees : [];
  const others = att.filter(a => a && !a.self);
  const org_ = e.organizer || {};
  const mine = !org_.email || org_.self || lower(org_.email) === lower(owner);
  if (!others.length && mine) return null;
  const self = att.find(a => a && a.self);
  const calendar = (self && self.email) || (org_.self && org_.email) || owner || 'primary';
  const mapped = att.filter(a => a && a.email).map(a => ({ name: a.displayName || nameFromEmail(a.email), email: a.email, responded: RESPONSES.includes(a.responseStatus) ? a.responseStatus : 'needsAction', self: !!a.self }));
  // At most 15, but my own entry always stays: the builder reads my answer from it.
  let attendees = mapped.slice(0, MAX_ATTENDEES);
  const own = mapped.find(a => a.self);
  if (own && !attendees.includes(own)) attendees = [...attendees.slice(0, MAX_ATTENDEES - 1), own];
  attendees = attendees.map(({ self: _s, ...a }) => a);
  const video = ((e.conferenceData && e.conferenceData.entryPoints) || []).find(p => p.entryPointType === 'video' && p.uri);
  return {
    id: e.id, org, calendar, title: String(e.summary || '').trim() || '(no title)', start: utc(start), end: utc(end), allDay: false,
    attendees,
    organizer: { name: org_.displayName || nameFromEmail(org_.email), email: org_.email || null },
    description: plainText(e.description),
    docs: (e.attachments || []).filter(a => a && a.fileUrl).map(a => ({ title: a.title || a.fileUrl, url: a.fileUrl })),
    meetingUrl: (video && video.uri) || e.hangoutLink || null,
    url: e.htmlLink || null,
  };
}

// opts: run (injected runner, hc.mjs `run` shape), account { org, email? } (more than one login later), bin, tz, now.
export async function fetchGcal({ run = defaultRun, account = { org: 'dialpad' }, bin = defaultGwsBin(), now = Date.now, timeoutMs = 30e3, env = process.env } = {}) {
  const t0 = nowMs(now);
  const org = account.org || 'dialpad';
  const base = { source: 'calendar', orgs: [org], now: t0 };
  const scrub = scrubber();
  const timeMin = nyMidnight(t0, -1), timeMax = nyMidnight(t0, 4); // start of yesterday through the end of day+3, New York
  const events = [], ooo = [];
  let listed = 0, pageToken = null, truncated = false, owner = account.email || null;
  const raw = [];
  const fail = (status, why, summary) => envelope({ ...base, status, summary, errors: [`calendar ${org}: ${scrub(why)}`] });

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const params = { calendarId: 'primary', timeMin, timeMax, singleEvents: true, orderBy: 'startTime', maxResults: 250, fields: FIELDS, ...(pageToken ? { pageToken } : {}) };
    let r;
    try { r = await run(bin, ['calendar', 'events', 'list', '--params', JSON.stringify(params)], { timeout: timeoutMs, env: { PATH: `${homedir()}/Library/pnpm/bin:${env.PATH || '/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin'}` } }); }
    catch (e) { return fail('error', `could not run gws: ${(e && e.message) || e}`, 'could not run gws'); }
    const out = String((r && r.stdout) || ''), err = String((r && r.stderr) || '');
    let body = null;
    try { body = parseGws(out); } catch { body = null; }
    const apiError = body && body.error;
    if (apiError || !r || r.code !== 0 || !body) {
      const text = `${apiError ? JSON.stringify(apiError) : ''} ${err} ${body ? '' : out}`;
      if (/ENOENT|not found/i.test(String((r && r.error) || '')) && !body) return fail('not_connected', 'gws is not installed (expected at ' + bin + ')', 'gws not installed');
      if (AUTH.test(text)) return fail('not_connected', GOOGLE_EXPIRED, 'Google login expired');
      if (r && r.error === 'timed out') return fail('error', 'gws timed out', 'gws timed out');
      return fail('error', apiError ? `Google Calendar: ${(apiError.message || apiError.code || 'request failed')}` : `gws failed${r && r.code ? ` (exit ${r.code})` : ''}: ${err || out || (r && r.error) || 'no output'}`, 'could not read the calendar');
    }
    const items = Array.isArray(body.items) ? body.items : [];
    raw.push(...items);
    listed += items.length;
    pageToken = body.nextPageToken || null;
    if (!pageToken) break;
    if (page === MAX_PAGES - 1) truncated = true;
  }

  // My own address: the account's, else the first response entry flagged self on any event.
  if (!owner) { for (const e of raw) { const s = (e.attendees || []).find(a => a && a.self && a.email); if (s) { owner = s.email; break; } } }
  for (const e of raw) {
    if (e.eventType === 'outOfOffice' && e.status !== 'cancelled' && (e.start && (e.start.dateTime || e.start.date))) {
      ooo.push({ title: e.summary || 'Out of office', start: e.start.dateTime ? utc(e.start.dateTime) : e.start.date, end: e.end && (e.end.dateTime ? utc(e.end.dateTime) : e.end.date), who: owner ? nameFromEmail(owner) : 'me' });
      continue;
    }
    const m = mapEvent(e, { org, owner });
    if (m) events.push({ ...m, org });
  }
  const errors = truncated ? [`calendar ${org}: more than ${MAX_PAGES} pages; later events were not read`] : [];
  const counts = { events: events.length, ooo: ooo.length, listed };
  return envelope({ ...base, status: 'connected', summary: `${plural(events.length, 'work event')}, ${timeMin.slice(0, 10)} to ${timeMax.slice(0, 10)}`, counts, errors, data: { events, ooo } });
}
