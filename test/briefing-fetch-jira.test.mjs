import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchJira, adfText } from '../lib/briefing/fetch/jira.mjs';

const NOW = Date.parse('2026-12-09T15:00:00Z');
const TOKEN = 'ATATT3xFAKEjiraTOKEN0000111122223333';
const SERVER = 'https://dialpad.atlassian.net';
const noSleep = async () => {};
const day = n => new Date(NOW + n * 864e5).toISOString();
const ME = { accountId: 'acc-me', displayName: 'Joshua Hynes', accountType: 'atlassian' };
const readFile = p => { if (/api-token/.test(p)) return TOKEN + '\n'; if (/\.config\.yml/.test(p)) return 'login: me@dialpad.com\nserver: https://dialpad.atlassian.net\nproject:\n'; throw new Error('ENOENT ' + p); };

const person = (accountId, displayName, accountType = 'atlassian') => ({ accountId, displayName, accountType, avatarUrls: { '48x48': `https://av/${accountId}.png` } });
const doc = (...parts) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: parts }] });
const text = t => ({ type: 'text', text: t });
const mention = (id, name) => ({ type: 'mention', attrs: { id, text: '@' + name } });
const comment = (id, author, body, createdAt) => ({ id, author, body, created: createdAt });
const issue = (key, fields) => ({ key, fields: { summary: `Title ${key}`, status: { name: 'In Progress' }, ...fields } });

function world() {
  const comments = {
    'DDT-1': [comment('c1', person('acc-ana', 'Ana Lee'), doc(text('Hi '), mention('acc-me', 'Joshua Hynes'), text(' please check')), day(-1)), comment('c2', person('acc-bot', 'Automation for Jira', 'app'), doc(text('auto')), day(-1)), comment('c3', ME, doc(text('mine')), day(-1)), comment('c0', person('acc-ana', 'Ana Lee'), doc(text('old')), day(-20))],
    'DDT-2': [comment('c4', person('acc-sam', 'Sam Lee'), doc(text('on my ticket, no mention')), day(-2))],
    'OTH-9': [comment('c5', person('acc-ana', 'Ana Lee'), doc(text('chatter on a ticket that is not mine')), day(-2)), comment('c6', person('acc-sam', 'Sam Lee'), doc(text('ping '), mention('acc-me', 'Joshua Hynes')), day(-2))],
  };
  const touched = [
    issue('DDT-1', { assignee: ME, reporter: person('acc-ana', 'Ana Lee'), comment: { total: 4, comments: comments['DDT-1'] } }),
    issue('DDT-2', { assignee: person('acc-ana', 'Ana Lee'), reporter: ME, comment: { total: 1, comments: comments['DDT-2'] } }),
    issue('OTH-9', { assignee: person('acc-sam', 'Sam Lee'), reporter: person('acc-sam', 'Sam Lee'), comment: { total: 2, comments: comments['OTH-9'] } }),
    // search returned fewer comments than exist: the full list is read from the comment endpoint
    issue('DDT-3', { assignee: ME, reporter: ME, comment: { total: 30, comments: [] } }),
  ];
  comments['DDT-3'] = [comment('c7', person('acc-lou', 'Lou Kim'), doc(text('deep in a long thread')), day(-1))];
  const resolved = [issue('DDT-7', { resolutiondate: day(-3).replace('Z', '+0000'), status: { name: 'Done' } })];
  const assigned = [issue('DDT-1', { status: { name: 'In Progress' }, updated: day(-1) }), issue('DDT-5', { status: { name: 'To Do' }, updated: day(-4) })];
  const versionMine = [issue('DDT-1', { fixVersions: [{ id: '5001', name: 'Release 12.15', releaseDate: '2026-12-15', released: false }, { id: '5002', name: 'Far away', releaseDate: '2027-02-01', released: false }, { id: '5003', name: 'Past', releaseDate: '2026-12-01', released: false }] })];
  const versionAll = [issue('DDT-1', { assignee: ME, status: { name: 'In Review' } }), issue('DDT-8', { assignee: person('acc-sam', 'Sam Lee'), status: { name: 'To Do' } })];
  return { comments, touched, resolved, assigned, versionMine, versionAll };
}

function fakeFetch({ w = world(), status = {} } = {}) {
  const seen = [];
  const impl = async (url, opts = {}) => {
    const u = new URL(url);
    seen.push({ url, headers: opts.headers || {}, method: opts.method || 'GET' });
    const reply = (s, body) => ({ ok: s >= 200 && s < 300, status: s, json: async () => body, text: async () => JSON.stringify(body) });
    if (status[u.pathname]) return reply(status[u.pathname], { errorMessages: ['nope ' + TOKEN] });
    if (u.pathname === '/rest/api/3/myself') return reply(200, ME);
    let m;
    if ((m = /^\/rest\/api\/3\/issue\/([^/]+)\/comment$/.exec(u.pathname))) return reply(200, { comments: w.comments[m[1]] || [], total: (w.comments[m[1]] || []).length });
    if (u.pathname === '/rest/api/3/search/jql') {
      const jql = u.searchParams.get('jql');
      let issues = [];
      if (/resolved >= -14d/.test(jql)) issues = w.resolved;
      else if (/comment ~ currentUser/.test(jql)) issues = w.touched;
      else if (/fixVersion in unreleasedVersions/.test(jql)) issues = w.versionMine;
      else if (/^fixVersion = /.test(jql)) issues = /5001/.test(jql) ? w.versionAll : [];
      else if (/resolution = Unresolved/.test(jql)) issues = w.assigned;
      return reply(200, { issues });
    }
    return reply(404, { errorMessages: ['unknown ' + url] });
  };
  return { impl, seen };
}
const run = async (extra = {}) => { const f = fakeFetch(extra); const out = await fetchJira({ fetchImpl: f.impl, now: () => NOW, sleep: noSleep, readFile, ...(extra.opts || {}) }); return { out, seen: f.seen }; };

test('no token file is not_connected and nothing is fetched', async () => {
  const f = fakeFetch();
  const out = await fetchJira({ fetchImpl: f.impl, now: () => NOW, sleep: noSleep, readFile: () => { throw new Error('ENOENT'); } });
  assert.equal(out.source, 'jira'); assert.deepEqual(out.orgs, ['dialpad']);
  assert.equal(out.status, 'not_connected'); assert.deepEqual(out.data, {});
  assert.match(out.errors[0], /token/i);
  assert.equal(f.seen.length, 0);
});

test('envelope and basic auth built from the token file and the CLI login', async () => {
  const { out, seen } = await run();
  assert.equal(out.status, 'connected'); assert.deepEqual(out.errors, []);
  assert.equal(out.fetchedAt, new Date(NOW).toISOString());
  assert.ok(out.fetched.summary);
  const want = 'Basic ' + Buffer.from('me@dialpad.com:' + TOKEN).toString('base64');
  for (const s of seen) { assert.equal(s.headers.authorization, want); assert.equal(s.method, 'GET'); assert.ok(s.url.startsWith(SERVER + '/rest/api/3/')); }
});

test('resolved: my tickets resolved in the last 14 days', async () => {
  const { out } = await run();
  assert.deepEqual(out.data.resolved, [{ key: 'DDT-7', title: 'Title DDT-7', resolvedAt: day(-3), url: SERVER + '/browse/DDT-7' }]);
});

test('assigned: my unresolved tickets', async () => {
  const { out } = await run();
  assert.deepEqual(out.data.assigned.map(i => [i.key, i.status, i.url]), [['DDT-1', 'In Progress', SERVER + '/browse/DDT-1'], ['DDT-5', 'To Do', SERVER + '/browse/DDT-5']]);
  assert.equal(out.data.assigned[0].updatedAt, day(-1));
});

test('mentions: mentions of me anywhere, any comment by others on my tickets; no bots, no me, 14 days', async () => {
  const { out } = await run();
  const got = out.data.mentions.map(m => `${m.key}:${m.by}`).sort();
  assert.deepEqual(got, ['DDT-1:Ana Lee', 'DDT-2:Sam Lee', 'DDT-3:Lou Kim', 'OTH-9:Sam Lee']);
  const m = out.data.mentions.find(x => x.key === 'DDT-1');
  assert.deepEqual(m, { key: 'DDT-1', title: 'Title DDT-1', url: SERVER + '/browse/DDT-1?focusedCommentId=c1', by: 'Ana Lee', byAvatar: 'https://av/acc-ana.png', text: 'Hi @Joshua Hynes please check', createdAt: day(-1) });
});

test('a truncated comment list is read in full from the comment endpoint', async () => {
  const { seen } = await run();
  assert.ok(seen.some(s => s.url.includes('/issue/DDT-3/comment')));
  assert.ok(!seen.some(s => s.url.includes('/issue/DDT-1/comment')));
});

test('versions: released within 14 days and holding my tickets, with the open tickets in each', async () => {
  const { out } = await run();
  assert.equal(out.data.versions.length, 1);
  const v = out.data.versions[0];
  assert.equal(v.name, 'Release 12.15'); assert.equal(v.releaseDate, '2026-12-15');
  assert.equal(v.url, SERVER + '/projects/DDT/versions/5001');
  assert.deepEqual(v.issues.map(i => [i.key, i.mine, i.assignee, i.status]), [['DDT-1', true, 'Joshua Hynes', 'In Review'], ['DDT-8', false, 'Sam Lee', 'To Do']]);
});

test('adfText flattens a document with mentions, links and breaks', () => {
  const d = { type: 'doc', content: [{ type: 'paragraph', content: [text('a '), mention('x', 'Pat'), { type: 'hardBreak' }, { type: 'text', text: 'link', marks: [{ type: 'link', attrs: { href: 'https://x' } }] }] }, { type: 'paragraph', content: [text('second')] }] };
  assert.equal(adfText(d), 'a @Pat\nlink\nsecond');
  assert.equal(adfText('plain'), 'plain'); assert.equal(adfText(null), '');
});

test('one failing query is a partial error; the token never reaches the output', async () => {
  const f = fakeFetch();
  const impl = async (url, o) => (/resolved >= -14d/.test(decodeURIComponent(url)) ? { ok: false, status: 500, json: async () => ({ errorMessages: ['boom ' + TOKEN] }), text: async () => 'boom ' + TOKEN } : f.impl(url, o));
  const out = await fetchJira({ fetchImpl: impl, now: () => NOW, sleep: noSleep, readFile });
  assert.equal(out.status, 'connected'); assert.equal(out.errors.length, 1); assert.match(out.errors[0], /resolved/);
  assert.ok(!JSON.stringify(out).includes(TOKEN));
  assert.ok(!JSON.stringify(out).includes(Buffer.from('me@dialpad.com:' + TOKEN).toString('base64')));
  assert.ok(out.data.assigned.length);
});

test('a rejected token is status error with the reason', async () => {
  const { out } = await run({ status: { '/rest/api/3/myself': 401 } });
  assert.equal(out.status, 'error'); assert.deepEqual(out.data, {});
  assert.match(out.errors[0], /401|token|login/i);
  assert.ok(!JSON.stringify(out).includes(TOKEN));
});
