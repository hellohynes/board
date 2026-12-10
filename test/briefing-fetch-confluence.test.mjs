import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchConfluence, storageText } from '../lib/briefing/fetch/confluence.mjs';
import { validateEnvelope } from '../lib/briefing/store.mjs';

const NOW = Date.parse('2026-12-10T15:00:00Z');
const TOKEN = 'ATATT3xFAKEconfluenceTOKEN000111222333';
const SERVER = 'https://dialpad.atlassian.net';
const noSleep = async () => {};
const day = n => new Date(NOW + n * 864e5).toISOString();
const readFile = p => { if (/api-token/.test(p)) return TOKEN + '\n'; if (/\.config\.yml/.test(p)) return 'login: me@dialpad.com\nserver: https://dialpad.atlassian.net\n'; throw new Error('ENOENT ' + p); };

const ME = { accountId: 'acc-me', displayName: 'Joshua Hynes', publicName: 'Joshua Hynes', accountType: 'atlassian' };
const who = (id, name, accountType = 'atlassian') => ({ accountId: id, displayName: name, publicName: name, accountType });
const page = { id: '100', type: 'page', title: 'Launch plan', _links: { webui: '/spaces/DES/pages/100/Launch+plan' } };
const commentHit = (id, by, createdDate, excerpt, container = page) => ({ title: 'Re: ' + container.title, excerpt, url: `${container._links.webui}?focusedCommentId=${id}`, lastModified: createdDate,
  content: { id, type: 'comment', title: 'Re: ' + container.title, history: { createdBy: by, createdDate }, version: { by, when: createdDate }, container } });
const pageHit = (id, title, by, when, excerpt) => ({ title, excerpt, url: `/spaces/DES/pages/${id}/x`, lastModified: when, content: { id, type: 'page', title, history: { createdBy: by, createdDate: when }, version: { by, when } } });
const mentionXml = id => `<ac:link><ri:user ri:account-id="${id}" /></ac:link>`;
const childComment = (id, by, createdDate, storage, ancestors = []) => ({ id, type: 'comment', title: 'Re: Launch plan', history: { createdBy: by, createdDate }, body: { storage: { value: storage } }, ancestors: ancestors.map(a => ({ id: a })), _links: { webui: `/spaces/DES/pages/100/Launch+plan?focusedCommentId=${id}` } });

function world() {
  return {
    mentionSearch: [
      pageHit('200', 'Welcome page', who('acc-nic', 'Nicole B'), day(-3), '@@@hl@@@Joshua@@@endhl@@@ Hynes owns this &amp; that'),
      pageHit('201', 'Edited by me', ME, day(-1), 'my own edit'),
      pageHit('202', 'Old page', who('acc-nic', 'Nicole B'), day(-30), 'too old'),
    ],
    commentSearch: [
      commentHit('301', who('acc-fran', 'Francis R'), day(-2), 'Joshua Hynes can you look at the plan'),
      commentHit('302', who('acc-bot', 'Jira Automation', 'app'), day(-1), 'automated note about Joshua'),
      commentHit('303', ME, day(-1), 'I mentioned myself'),
    ],
    myComments: [commentHit('310', ME, day(-5), 'my question about the plan')],
    editedPages: [{ title: 'Launch plan', url: '/x', content: { id: '100', type: 'page', title: 'Launch plan' } }],
    children: {
      '100': [
        childComment('310', ME, day(-5), '<p>my question</p>'),
        childComment('311', who('acc-sam', 'Sam L'), day(-4), '<p>Answer to your question &amp; more</p>', ['310']),                 // reply in my thread
        childComment('312', who('acc-ann', 'Ann K'), day(-3), `<p>${mentionXml('acc-me')} please review</p>`),                       // names me
        childComment('313', who('acc-ann', 'Ann K'), day(-3), '<p>unrelated chatter</p>'),                                           // neither
        childComment('314', who('acc-sam', 'Sam L'), day(-30), '<p>old reply</p>', ['310']),                                         // outside the window
        childComment('315', who('acc-ann', 'Ann K'), day(-2), '<p>reply deeper in my thread</p>', ['310', '311']),                   // deeper in the thread I started
        childComment('316', who('acc-ann', 'Ann K'), day(-2), '<p>reply in somebody else\'s thread</p>', ['313']),                    // root is not mine
      ],
    },
  };
}

function fakeFetch({ w = world(), status = {}, noContent = false } = {}) {
  const seen = [];
  const impl = async (url, opts = {}) => {
    const u = new URL(url); seen.push({ url, headers: opts.headers || {}, method: opts.method || 'GET' });
    const reply = (s, body) => ({ ok: s >= 200 && s < 300, status: s, json: async () => body, text: async () => JSON.stringify(body) });
    if (status[u.pathname]) return reply(status[u.pathname], { message: 'nope ' + TOKEN });
    if (u.pathname === '/wiki/rest/api/user/current') return reply(200, ME);
    if (u.pathname === '/wiki/rest/api/search') {
      const cql = u.searchParams.get('cql');
      if (/^mention = currentUser/.test(cql)) return reply(200, { results: w.mentionSearch });
      if (/^type = comment AND mention/.test(cql)) return reply(200, { results: w.commentSearch });
      if (/^type = comment AND creator/.test(cql)) return reply(200, { results: w.myComments });
      if (/^type = page AND contributor/.test(cql)) return reply(200, { results: w.editedPages });
    }
    const m = /^\/wiki\/rest\/api\/content\/([^/]+)\/child\/comment$/.exec(u.pathname);
    if (m) return reply(200, { results: w.children[m[1]] || [] });
    return reply(404, { message: 'unknown ' + url });
  };
  return { impl, seen };
}
const run = async (extra = {}) => { const f = fakeFetch(extra); const out = await fetchConfluence({ fetchImpl: f.impl, now: () => NOW, sleep: noSleep, readFile }); return { out, seen: f.seen }; };

test('no token file is not_connected and nothing is fetched', async () => {
  const f = fakeFetch();
  const out = await fetchConfluence({ fetchImpl: f.impl, now: () => NOW, sleep: noSleep, readFile: () => { throw new Error('ENOENT'); } });
  assert.equal(out.status, 'not_connected'); assert.deepEqual(out.data, {}); assert.equal(f.seen.length, 0);
});

test('a rejected login is not_connected (so the connector run can take over), a server error is an error', async () => {
  const bad = (await run({ status: { '/wiki/rest/api/user/current': 401 } })).out;
  assert.equal(bad.status, 'not_connected'); assert.match(bad.errors[0], /rejected/); assert.ok(!JSON.stringify(bad).includes(TOKEN));
  const down = (await run({ status: { '/wiki/rest/api/user/current': 503 } })).out;
  assert.equal(down.status, 'error');
});

test('mentions: pages and comments that name me, replies in my threads and comments that mention me on my pages; no bots, no me, 14 days; newest first', async () => {
  const { out, seen } = await run();
  assert.equal(out.status, 'connected'); assert.deepEqual(out.errors, []); assert.deepEqual(validateEnvelope(out), []);
  // Newest first; the same instant keeps source order.
  assert.deepEqual(out.data.mentions.map(m => `${m.by}: ${m.text}`), [
    'Francis R: Joshua Hynes can you look at the plan',
    'Ann K: reply deeper in my thread',
    'Nicole B: Joshua Hynes owns this & that',
    'Ann K: @Joshua Hynes please review',
    'Sam L: Answer to your question & more',
  ]);
  const byWho = Object.fromEntries(out.data.mentions.map(m => [m.by, m]));
  assert.deepEqual(byWho['Sam L'], { org: 'dialpad', system: 'confluence', title: 'Launch plan', by: 'Sam L', byAvatar: null, text: 'Answer to your question & more', createdAt: day(-4), url: SERVER + '/wiki/spaces/DES/pages/100/Launch+plan?focusedCommentId=311' });
  assert.equal(byWho['Nicole B'].url, SERVER + '/wiki/spaces/DES/pages/200/x');
  assert.ok(out.data.mentions.every((m, i, a) => !i || a[i - 1].createdAt >= m.createdAt));
  const want = 'Basic ' + Buffer.from('me@dialpad.com:' + TOKEN).toString('base64');
  for (const s of seen) { assert.equal(s.headers.authorization, want); assert.equal(s.method, 'GET'); assert.ok(s.url.startsWith(SERVER + '/wiki/rest/api/')); }
});

test('a search that finds nothing is a real, empty answer; one failing search is a partial error; all failing is an error; the token never leaks', async () => {
  const empty = (await run({ w: { mentionSearch: [], commentSearch: [], myComments: [], editedPages: [], children: {} } })).out;
  assert.equal(empty.status, 'connected'); assert.deepEqual(empty.data.mentions, []);
  const f = fakeFetch();
  const flaky = async (url, o) => (/cql=type%20%3D%20comment%20AND%20mention/.test(url) ? { ok: false, status: 500, json: async () => ({}), text: async () => 'boom ' + TOKEN } : f.impl(url, o));
  const part = await fetchConfluence({ fetchImpl: flaky, now: () => NOW, sleep: noSleep, readFile });
  assert.equal(part.status, 'connected'); assert.equal(part.errors.length, 1); assert.match(part.errors[0], /comment mentions/); assert.ok(part.data.mentions.length);
  const dead = async (url, o) => (/\/search\?/.test(url) ? { ok: false, status: 500, json: async () => ({}), text: async () => '' } : f.impl(url, o));
  const all = await fetchConfluence({ fetchImpl: dead, now: () => NOW, sleep: noSleep, readFile });
  assert.equal(all.status, 'error');
  for (const e of [part, all]) assert.ok(!JSON.stringify(e).includes(TOKEN));
});

test('storageText turns user links into @names and drops tags', () => {
  assert.equal(storageText(`<p>${mentionXml('me')} and ${mentionXml('x')}<br/>done</p>`, 'me', 'Joshua Hynes'), '@Joshua Hynes and @someone\ndone');
});
