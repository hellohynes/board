import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchGcal, plainText, nameFromEmail, GOOGLE_EXPIRED } from '../lib/briefing/fetch/gcal.mjs';
import { validateEnvelope } from '../lib/briefing/store.mjs';

const NOW = Date.parse('2026-12-10T15:00:00Z');
const ME = 'me@dialpad.com';
const STATUS = 'Using keyring backend: keyring\n';
const ok = body => ({ ok: true, code: 0, stdout: STATUS + JSON.stringify(body), stderr: '', error: null });
const att = (email, responseStatus, extra = {}) => ({ email, responseStatus, ...extra });
const when = (iso, z = '-05:00') => ({ dateTime: iso + z });

const meeting = (over = {}) => ({
  id: 'ev1', status: 'confirmed', summary: 'Config Agent sync', start: when('2026-12-10T10:30:00'), end: when('2026-12-10T11:00:00'),
  htmlLink: 'https://www.google.com/calendar/event?eid=abc', organizer: { email: 'ana.lee@dialpad.com' },
  attendees: [att('ana.lee@dialpad.com', 'accepted', { displayName: 'Ana Lee' }), att(ME, 'accepted', { self: true })],
  conferenceData: { entryPoints: [{ entryPointType: 'phone', uri: 'tel:+1' }, { entryPointType: 'video', uri: 'https://meet.example/abc' }] }, ...over,
});

// A runner that answers each call with the next canned reply and remembers what it was asked.
const gws = (...replies) => { const calls = []; const run = async (bin, args, opts) => { calls.push({ bin, args, opts }); const r = replies[Math.min(calls.length - 1, replies.length - 1)]; if (r instanceof Error) throw r; return r; }; return { run, calls }; };
const params = c => JSON.parse(c.args[c.args.indexOf('--params') + 1]);

test('maps the listing to the calendar envelope: work meetings stay, declined ones with my answer, and personal, all-day, cancelled and location items go; the second page is read', async () => {
  const page1 = { items: [
    meeting(),
    meeting({ id: 'ev2', summary: '  Standup  ', attendees: [att('bo@dialpad.com', 'accepted'), att(ME, 'declined', { self: true })], organizer: { email: 'bo@dialpad.com' } }),
    meeting({ id: 'hidden', summary: 'Outage review', organizer: { email: 'ops@dialpad.com' }, attendees: [att(ME, 'needsAction', { self: true })] }),
    meeting({ id: 'haircut', summary: 'Haircut', organizer: { email: ME, self: true }, attendees: undefined }),
    meeting({ id: 'priv', summary: 'Personal', visibility: 'private', organizer: { email: ME, self: true }, attendees: [att(ME, 'accepted', { self: true })] }),
    { id: 'allday', status: 'confirmed', summary: 'Company holiday', start: { date: '2026-12-11' }, end: { date: '2026-12-12' }, organizer: { email: 'hr@dialpad.com' }, attendees: [att(ME, 'accepted', { self: true })] },
    meeting({ id: 'gone', status: 'cancelled' }),
    meeting({ id: 'wl', eventType: 'workingLocation', summary: 'Home' }),
    meeting({ id: 'focus', eventType: 'focusTime', summary: 'Focus' }),
    meeting({ id: 'oo', eventType: 'outOfOffice', summary: 'Out of office', start: { date: '2026-12-14' }, end: { date: '2026-12-15' }, attendees: undefined }),
  ], nextPageToken: 'P2' };
  const page2 = { items: [meeting({ id: 'late', summary: 'Friday sync', start: when('2026-12-11T09:00:00'), end: when('2026-12-11T09:30:00'),
    description: '<p>Agenda &amp; notes</p><ul><li>one</li><li>two</li></ul>', attachments: [{ title: 'Plan', fileUrl: 'https://docs.example/plan' }], hangoutLink: 'https://meet.google.com/xyz', conferenceData: undefined })] };
  const g = gws(ok(page1), ok(page2));
  const env = await fetchGcal({ run: g.run, now: () => NOW, account: { org: 'dialpad' }, bin: '/x/gws' });

  assert.equal(env.status, 'connected'); assert.deepEqual(env.errors, []); assert.deepEqual(env.orgs, ['dialpad']);
  assert.deepEqual(validateEnvelope(env), []);
  assert.deepEqual(env.data.events.map(e => e.id), ['ev1', 'ev2', 'hidden', 'late']);
  assert.equal(env.fetched.counts.listed, 11);

  const [ev1, ev2, hidden, late] = env.data.events;
  assert.deepEqual(ev1, { id: 'ev1', org: 'dialpad', calendar: ME, title: 'Config Agent sync', start: '2026-12-10T15:30:00Z', end: '2026-12-10T16:00:00Z', allDay: false,
    attendees: [{ name: 'Ana Lee', email: 'ana.lee@dialpad.com', responded: 'accepted' }, { name: 'Me', email: ME, responded: 'accepted' }],
    organizer: { name: 'Ana Lee', email: 'ana.lee@dialpad.com' }, description: '', docs: [], meetingUrl: 'https://meet.example/abc', url: 'https://www.google.com/calendar/event?eid=abc' });
  assert.equal(ev2.title, 'Standup');
  assert.equal(ev2.attendees.find(a => a.email === ME).responded, 'declined', 'my own entry carries my answer, so the builder can drop it');
  assert.deepEqual(hidden.attendees, [{ name: 'Me', email: ME, responded: 'needsAction' }], 'an invite from someone else stays even when only my entry is listed');
  assert.equal(hidden.calendar, ME);
  assert.equal(late.description, 'Agenda & notes\none\ntwo');
  assert.deepEqual(late.docs, [{ title: 'Plan', url: 'https://docs.example/plan' }]);
  assert.equal(late.meetingUrl, 'https://meet.google.com/xyz');
  assert.deepEqual(env.data.ooo, [{ title: 'Out of office', start: '2026-12-14', end: '2026-12-15', who: 'Me' }]);

  // The request: primary calendar, singleEvents, ordered, yesterday 00:00 through the end of day+3 in New York, then the page token.
  assert.equal(g.calls.length, 2);
  assert.deepEqual(g.calls[0].args.slice(0, 3), ['calendar', 'events', 'list']);
  const p1 = params(g.calls[0]), p2 = params(g.calls[1]);
  assert.deepEqual([p1.calendarId, p1.singleEvents, p1.orderBy, p1.maxResults], ['primary', true, 'startTime', 250]);
  assert.equal(p1.timeMin, '2026-12-09T05:00:00.000Z'); assert.equal(p1.timeMax, '2026-12-14T05:00:00.000Z');
  assert.ok(p1.fields && !('pageToken' in p1)); assert.equal(p2.pageToken, 'P2');
  assert.equal(g.calls[0].bin, '/x/gws');
});

test('my own entry stays in an attendee list cut to 15', async () => {
  const many = Array.from({ length: 30 }, (_, i) => att(`p${i}@dialpad.com`, 'accepted'));
  const g = gws(ok({ items: [meeting({ attendees: [...many, att(ME, 'tentative', { self: true })] })] }));
  const env = await fetchGcal({ run: g.run, now: () => NOW });
  const a = env.data.events[0].attendees;
  assert.equal(a.length, 15); assert.equal(a.at(-1).email, ME); assert.equal(a.at(-1).responded, 'tentative');
});

test('an expired Google login is not_connected with the plain message, never a throw, and nothing is stored as data', async () => {
  for (const reply of [
    { ok: false, code: 1, stdout: STATUS + JSON.stringify({ error: { code: 401, message: 'invalid_grant: Token has been expired or revoked.' } }), stderr: '', error: 'x' },
    { ok: false, code: 1, stdout: '', stderr: 'Error: invalid_rapt: reauth related error', error: 'x' },
    { ok: true, code: 0, stdout: STATUS + JSON.stringify({ error: { code: 401, message: 'Request had invalid authentication credentials.' } }), stderr: '', error: null },
  ]) {
    const env = await fetchGcal({ run: gws(reply).run, now: () => NOW });
    assert.equal(env.status, 'not_connected');
    assert.deepEqual(env.data, {});
    assert.match(env.errors[0], new RegExp(GOOGLE_EXPIRED.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.deepEqual(validateEnvelope(env), []);
  }
});

test('other failures are errors, not auth: a timeout, a server error, a missing binary, and a second page that fails (no partial snapshot)', async () => {
  const env = r => fetchGcal({ run: r, now: () => NOW });
  assert.equal((await env(gws({ ok: false, code: 1, stdout: '', stderr: '', error: 'timed out' }).run)).status, 'error');
  const srv = await env(gws({ ok: false, code: 1, stdout: STATUS + JSON.stringify({ error: { code: 503, message: 'backend error' } }), stderr: '', error: 'x' }).run);
  assert.equal(srv.status, 'error'); assert.match(srv.errors[0], /backend error/);
  const missing = await env(gws({ ok: false, code: 'ENOENT', stdout: '', stderr: '', error: 'spawn gws ENOENT' }).run);
  assert.equal(missing.status, 'not_connected'); assert.match(missing.errors[0], /not installed/);
  const half = await env(gws(ok({ items: [meeting()], nextPageToken: 'P2' }), { ok: false, code: 1, stdout: '', stderr: 'boom', error: 'x' }).run);
  assert.equal(half.status, 'error'); assert.deepEqual(half.data, {});
  assert.equal((await env(async () => { throw new Error('spawn failed'); })).status, 'error', 'a runner that throws is still an envelope');
});

test('reading stops after four pages and says so', async () => {
  const g = gws(ok({ items: [meeting()], nextPageToken: 'more' }));
  const env = await fetchGcal({ run: g.run, now: () => NOW });
  assert.equal(g.calls.length, 4); assert.equal(env.status, 'connected');
  assert.match(env.errors[0], /more than 4 pages/);
});

test('a second account is the same fetcher with another org and address', async () => {
  const g = gws(ok({ items: [meeting({ attendees: [att('ana.lee@ada.support', 'accepted'), att('me@ada.support', 'accepted', { self: true })], organizer: { email: 'ana.lee@ada.support' } })] }));
  const env = await fetchGcal({ run: g.run, now: () => NOW, account: { org: 'ada', email: 'me@ada.support' } });
  assert.deepEqual(env.orgs, ['ada']); assert.equal(env.data.events[0].org, 'ada'); assert.equal(env.data.events[0].calendar, 'me@ada.support');
});

test('names come from the address when Google has no display name; descriptions lose tags and entities', () => {
  assert.equal(nameFromEmail('ana.lee@dialpad.com'), 'Ana Lee');
  assert.equal(nameFromEmail('first_last+tag@x.com'), 'First Last');
  assert.equal(plainText('a<br>b &lt;c&gt; &#39;d&#39;'), "a\nb <c> 'd'");
  assert.equal(plainText('x'.repeat(500)).length, 400);
});
