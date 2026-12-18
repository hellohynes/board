import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startBoard } from '../server.mjs';
import { effortTitle, effortCardId } from '../lib/effort.mjs';
import { appendReply } from '../lib/responding.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'board-effort-'));
const T = '2026-12-03T09:00:00.000Z';

test('the card title is the first line, trimmed, cut near 80 characters; the id is a slug and an Ada effort is routed to Ada by its id', () => {
  assert.equal(effortTitle('\n\n  ## Fix the  header\nsecond line'), 'Fix the header');
  const long = effortTitle('word '.repeat(40)); assert.ok(long.length <= 80 && long.endsWith('…'), long);
  assert.equal(effortTitle('   '), 'New effort');
  const now = new Date('2026-12-03T15:30:12.000Z');
  assert.equal(effortCardId({ title: 'Fix the header!', now }), 'effort-20261203-153012-fix-the-header');
  assert.equal(effortCardId({ title: 'Fix', ada: true, now, taken: id => id === 'ada-effort-20261203-153012-fix' }), 'ada-effort-20261203-153012-fix-2');
});

// the real server with a fake hc: `get` says the terminal is live, `send` records the message
test('a New effort send opens one card for the chosen chief and tells the chief which card to reply on; a normal chat opens none', async () => {
  const dir = tmp(), sess = tmp(), streams = tmp(), bin = tmp(), log = join(bin, 'sent.log');
  writeFileSync(join(bin, 'hc'), `#!/bin/sh\nif [ "$1" = get ]; then echo '{"state":"live"}'; else printf '%s\\n' "$@" >> '${log}'; fi\n`); chmodSync(join(bin, 'hc'), 0o755);
  const old = process.env.HC_BIN; process.env.HC_BIN = join(bin, 'hc');
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: T, streams: [{ id: 'other', group: 'Dialpad', name: 'Other' }], cards: [] }));
  const port = 4390 + Math.floor(Math.random() * 100), srv = await startBoard({ port, dir, sessions: sess, streamsDir: streams, chief: 'tchief', adaChief: 'tada', noDerive: true, noBuild: true, noScribe: true });
  const base = `http://127.0.0.1:${port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const post = body => fetch(base + '/api/chat', { method: 'POST', headers: H, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json()) }));
  const state = () => fetch(base + '/api/state').then(r => r.json());
  const files = () => readdirSync(join(dir, 'cards')).filter(f => f.endsWith('.json'));
  try {
    const plain = await post({ clientId: 'plain-chat-1', text: 'just a question', to: 'chief' });
    assert.equal(plain.ok, true); assert.deepEqual(files(), [], 'a normal chat opens no card');
    assert.match(readFileSync(log, 'utf8'), /BOARD CHAT to=Chief of staff just a question record=\S+ reply-on-board: node ~\/notes\/board\/bin\/reply\.mjs chat:chief "<your reply>"/);

    assert.equal((await post({ clientId: 'effort-no-chief', text: 'x', to: 'someone', effort: true })).status, 400, 'an effort goes to a chief only');
    const r = await post({ clientId: 'effort-ada-1', text: '  Plan the Byron cleanup  \nmore detail here', to: 'ada-chief', effort: true });
    assert.equal(r.ok, true);
    const id = r.record.cardId; assert.match(id, /^ada-effort-\d{8}-\d{6}-plan-the-byron-cleanup$/);
    assert.deepEqual(files(), [id + '.json'], 'one card for the effort');
    const sent = readFileSync(log, 'utf8');
    assert.ok(sent.includes(`new-effort card=${id}`) && sent.includes(` reply-on-board: node ~/notes/board/bin/reply.mjs ${id} "<your reply>"`), sent);
    assert.match(sent, /^tada$/m, 'sent to the Ada chief');

    const again = await post({ clientId: 'effort-ada-1', text: 'ignored', to: 'ada-chief', effort: true });
    assert.equal(again.ok, true); assert.deepEqual(files(), [id + '.json'], 'a retry of the same send does not open a second card');

    let card = (await state()).board.cards.find(c => c.id === id);
    assert.equal(card.title, 'Plan the Byron cleanup'); assert.equal(card.stream, 'other');
    assert.equal(card.comments[0].who, 'You'); assert.match(card.comments[0].text, /^Plan the Byron cleanup\s+more detail here$/);
    assert.equal(card.col, 'progress', 'waiting on the chief until it replies'); assert.equal(card.route.owner, 'ada', 'later comments on it go to the Ada chief');

    assert.equal(appendReply({ dir, sessions: sess, id, text: '**Done.**\n\nFirst steps.' }).where, 'replies.json');
    // replies.json is watched: poll the state until the reply shows
    for (let i = 0; i < 40 && !(card = (await state()).board.cards.find(c => c.id === id)).comments.some(m => m.who !== 'You'); i += 1) await new Promise(ok => setTimeout(ok, 150));
    assert.ok(card.comments.some(m => m.who === 'Chief of staff'), 'the chief reply shows on the new card'); assert.notEqual(card.activity, 'chief-replying');
  } finally { await srv.close(); if (old === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = old; }
});

test('a New effort whose delivery fails opens no card until Retry succeeds', async () => {
  const dir = tmp(), bin = tmp(), flag = join(bin, 'fail');
  writeFileSync(join(bin, 'hc'), `#!/bin/sh\nif [ -e '${flag}' ]; then echo 'boom' >&2; exit 1; fi\nif [ "$1" = get ]; then echo '{"state":"live"}'; fi\n`); chmodSync(join(bin, 'hc'), 0o755); writeFileSync(flag, '');
  const old = process.env.HC_BIN; process.env.HC_BIN = join(bin, 'hc');
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: T, streams: [], cards: [] }));
  const port = 4490 + Math.floor(Math.random() * 100), srv = await startBoard({ port, dir, sessions: tmp(), streamsDir: tmp(), chief: 'tchief', adaChief: 'tada', noDerive: true, noBuild: true, noScribe: true });
  const base = `http://127.0.0.1:${port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const post = () => fetch(base + '/api/chat', { method: 'POST', headers: H, body: JSON.stringify({ clientId: 'effort-fail-1', text: 'hello', to: 'chief', effort: true }) }).then(async r => ({ status: r.status, ...(await r.json()) }));
  try {
    const a = await post(); assert.equal(a.status, 502); assert.equal(readdirSync(join(dir, 'cards')).length, 0);
    await import('node:fs').then(fs => fs.unlinkSync(flag));
    const b = await post(); assert.equal(b.ok, true); assert.deepEqual(readdirSync(join(dir, 'cards')), [b.record.cardId + '.json']); assert.equal(b.record.cardId, a.record.cardId);
  } finally { await srv.close(); if (old === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = old; }
});
