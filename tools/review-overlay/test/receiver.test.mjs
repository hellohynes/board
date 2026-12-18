import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReceiver, MAX_BODY } from '../receiver.mjs';

const blob = () => ({
  version: 1, page: 'http://test.localhost:7023/chat/coa', viewport: { w: 1440, h: 900, dpr: 2 }, at: new Date().toISOString(),
  items: [{ selector: '[data-testid="coa-input"]', tag: 'div', text: 'Message', rect: { w: 320, h: 64 }, changes: [{ property: 'padding-top', before: '8px', after: '16px' }], comment: 'more air' }]
});

async function start() {
  const calls = [];
  const run = async (cmd, args, stdin) => { calls.push({ cmd, args, stdin }); return args.includes('put') ? 'document 4242\n' : ''; };
  const server = createReceiver({ card: 'C-B23K', run, docScript: '/stub/doc.mjs' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { calls, server, url: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise(r => server.close(r)) };
}
const post = (url, body) => fetch(url + '/send', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('a valid blob is stored as a note on the card and the chief is told', async () => {
  const r = await start();
  try {
    const res = await post(r.url, blob());
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, id: '4242', notified: true });
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    const put = r.calls[0].args;
    assert.deepEqual(put.slice(1, 9), ['put', '--kind', 'note', '--title', 'Review: /chat/coa', '--stream', 'board', '--card']);
    assert.equal(put[9], 'C-B23K');
    assert.equal(JSON.parse(r.calls[0].stdin).items[0].comment, 'more air');
    assert.deepEqual(r.calls[1], { cmd: 'hc', args: ['send', 't1', 'review: document 4242'], stdin: undefined });
  } finally { await r.stop(); }
});

test('a bad shape or an oversized body is refused with a 4xx and stores nothing', async () => {
  const r = await start();
  try {
    assert.equal((await post(r.url, { ...blob(), version: 2 })).status, 400);
    assert.equal((await post(r.url, '{nope')).status, 400);
    const noRect = blob(); delete noRect.items[0].rect;
    assert.equal((await post(r.url, noRect)).status, 400);
    assert.equal((await post(r.url, 'x'.repeat(MAX_BODY + 10))).status, 413);
    assert.equal((await fetch(r.url + '/other', { method: 'POST', body: '{}' })).status, 404);
    assert.equal(r.calls.length, 0);
  } finally { await r.stop(); }
});
