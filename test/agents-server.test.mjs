import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, existsSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startBoard } from '../server.mjs';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';

// The real server with a fake hc. Which terminals are live is a folder of files (live/<address>); `send` appends "<address>\t<text>" to sent.log;
// a file called nols makes `hc ls` fail, so the board cannot check that a terminal exists.
function fakeHc(root) {
  mkdirSync(join(root, 'live'), { recursive: true });
  const bin = join(root, 'hc');
  writeFileSync(bin, `#!/bin/sh
D='${root}'
case "$1" in
  get) if [ -e "$D/live/$2" ]; then echo '{"state":"live"}'; else echo "no terminal $2" >&2; exit 1; fi ;;
  ls) [ -e "$D/nols" ] && { echo 'hc down' >&2; exit 1; }
      printf '{"terminals":['; sep=''; for f in "$D"/live/*; do [ -e "$f" ] || continue; printf '%s{"address":"%s","state":"live"}' "$sep" "$(basename "$f")"; sep=','; done; printf ']}\\n' ;;
  send) printf '%s\\t%s\\n' "$3" "$5" >> "$D/sent.log" ;;
esac
`);
  chmodSync(bin, 0o755);
  return {
    bin,
    up: (...a) => a.forEach(x => writeFileSync(join(root, 'live', x), '')),
    down: (...a) => a.forEach(x => { try { unlinkSync(join(root, 'live', x)); } catch { /* already down */ } }),
    sent: () => (existsSync(join(root, 'sent.log')) ? readFileSync(join(root, 'sent.log'), 'utf8').trim().split('\n').filter(Boolean).map(l => l.split('\t')) : []),
    lsBroken: on => (on ? writeFileSync(join(root, 'nols'), '') : unlinkSync(join(root, 'nols'))),
  };
}

async function withBoard(fn) {
  const root = mkdtempSync(join(tmpdir(), 'board-agents-')), dir = join(root, 'board'), hc = fakeHc(join(root, 'hc'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T09:00:00.000Z',
    streams: [{ id: 'ada-x', group: 'Dialpad', name: 'Ada x', lead: { name: 'Ada x lead' } }, { id: 'callout', group: 'Dialpad', name: 'Callout' }, { id: 'other', group: 'Dialpad', name: 'Other' }],
    cards: [
      { id: 'ada-card', stream: 'ada-x', col: 'waiting', status: 'Awaiting you', title: 'An Ada card', updatedAt: '2026-12-10T08:00:00.000Z', drawer: { changed: 'x' } },
      { id: 'dp-card', stream: 'callout', col: 'waiting', status: 'Awaiting you', title: 'A Dialpad card', updatedAt: '2026-12-10T08:00:00.000Z', drawer: { changed: 'x' } },
    ] }));
  const old = process.env.HC_BIN; process.env.HC_BIN = hc.bin;
  const board = await startBoard({ port: 0, dir, sessions: join(root, 's'), streamsDir: join(root, 'st'), chief: 'tchief', adaChief: 'tada', noDerive: true, noBuild: true, noScribe: true });
  const base = `http://127.0.0.1:${board.port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const post = (path, body, headers = H) => fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json()) }));
  const api = { dir, base, hc, post, get: path => fetch(base + path).then(r => r.json()), port: board.port };
  let n = 0; api.comment = (cardId, text) => post('/api/comment', { clientId: `c-${++n}-${Math.random().toString(36).slice(2, 8)}`, cardId, text });
  try { return await fn(api); } finally { await board.close(); if (old === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = old; }
}

const rpc = (port, message) => new Promise((ok, no) => {
  const req = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } },
    res => { let body = ''; res.setEncoding('utf8'); res.on('data', c => { body += c; }); res.on('end', () => { const line = body.split('\n').filter(l => l.startsWith('data: ')).pop(); ok(JSON.parse(line ? line.slice(6) : body)); }); });
  req.on('error', no); req.end(JSON.stringify(message));
});

test('a card for an Ada stream goes to whoever holds chief:ada, and a new holder gets the next send with no card edit', () => withBoard(async api => {
  api.hc.up('tchief', 'tada', 'tnew');
  const boardFile = readFileSync(join(api.dir, 'board.json'), 'utf8');
  const first = await api.comment('ada-card', 'first');
  assert.equal(first.ok, true); assert.equal(first.delivery.role, 'chief:ada');
  assert.deepEqual(api.hc.sent().map(x => x[0]), ['tada']);
  assert.equal((await api.comment('dp-card', 'other chief')).delivery.role, 'chief:dialpad');
  assert.deepEqual(api.hc.sent().map(x => x[0]), ['tada', 'tchief']);

  const handoff = await api.post('/api/agents/register', { role: 'chief:ada', address: 'tnew', name: 'Ada chief, new session' });
  assert.deepEqual([handoff.ok, handoff.previous, handoff.verified, handoff.pending], [true, 'tada', true, 0]);
  const second = await api.comment('ada-card', 'second');
  assert.equal(second.ok, true); assert.equal(second.delivery.target, 'tnew');
  assert.deepEqual(api.hc.sent().map(x => x[0]), ['tada', 'tchief', 'tnew']);
  assert.equal(readFileSync(join(api.dir, 'board.json'), 'utf8'), boardFile, 'no card was edited');

  const st = await api.get('/api/state');
  assert.equal(st.board.cards.find(c => c.id === 'ada-card').route.role, 'chief:ada');
  const rec = st.live.inbox.find(r => r.text === 'first');
  assert.equal(rec.delivery.target, 'tada', 'the first send keeps the address that got it');
  const agents = await api.get('/api/agents');
  assert.deepEqual(agents.agents.filter(a => a.role === 'chief:ada').map(a => [a.address, a.live]), [['tnew', true]]);
}));

test('with no live holder a send is held, not failed, and goes out in order when a holder registers', () => withBoard(async api => {
  // nobody is live
  const a = await api.comment('ada-card', 'one'), b = await api.comment('ada-card', 'two');
  for (const r of [a, b]) { assert.equal(r.ok, false); assert.equal(r.saved, true); assert.equal(r.delivery.status, 'held'); assert.equal(r.delivery.role, 'chief:ada'); }
  assert.deepEqual(api.hc.sent(), []);
  assert.deepEqual((await api.get('/api/state')).live.inbox.map(r => r.delivery.status), ['held', 'held']);
  const listed = (await api.get('/api/agents')).agents.find(x => x.role === 'chief:ada');
  assert.deepEqual([listed.held, listed.live], [2, false]);

  api.hc.up('tnew');
  const r = await api.post('/api/agents/register', { role: 'chief:ada', address: 'tnew' });
  assert.deepEqual([r.ok, r.pending, r.released], [true, 2, 2]);
  assert.deepEqual(api.hc.sent().map(x => x[0]), ['tnew', 'tnew']);
  assert.match(api.hc.sent()[0][1], /text=one/); assert.match(api.hc.sent()[1][1], /text=two/);
  const inbox = (await api.get('/api/state')).live.inbox;
  assert.deepEqual(inbox.map(x => [x.delivery.status, x.delivery.target]), [['sent', 'tnew'], ['sent', 'tnew']]);
  assert.equal((await api.get('/api/agents')).agents.find(x => x.role === 'chief:ada').held, 0);
}));

test('a retry of a held send delivers it once a holder is live; a lead nobody registered goes to its chief', () => withBoard(async api => {
  const post = (to, text, clientId) => api.post('/api/chat', { clientId, to, text });
  const held = await post('ada-x', 'ping the lead', 'chat-lead-1');
  assert.equal(held.delivery.status, 'held'); assert.equal(held.delivery.role, 'lead:ada-x');
  api.hc.up('tada');
  const viaChief = await post('ada-x', 'ping again', 'chat-lead-1'); // same clientId: the retry
  assert.equal(viaChief.ok, true); assert.deepEqual([viaChief.delivery.target, viaChief.delivery.via, viaChief.delivery.resolvedRole], ['tada', 'reports_to', 'chief:ada']);
  assert.match(viaChief.delivery.label, /^the Ada chief of staff \(for Ada x lead\)$/);
  assert.equal(api.hc.sent().length, 1, 'once');
  api.hc.up('tlead');
  assert.equal((await api.post('/api/agents/register', { role: 'lead:ada-x', address: 'tlead' })).ok, true);
  const direct = await post('ada-x', 'to the lead', 'chat-lead-2');
  assert.deepEqual([direct.delivery.target, direct.delivery.via], ['tlead', undefined]);
  api.hc.down('tlead');
  assert.equal((await post('ada-x', 'lead died', 'chat-lead-3')).delivery.target, 'tada', 'a dead lead terminal falls back to its chief');
}));

test('registering a terminal hc does not list is refused; with hc unreachable it is accepted unverified; the routes need the board headers', () => withBoard(async api => {
  api.hc.up('t1');
  const ghost = await api.post('/api/agents/register', { role: 'chief:dialpad', address: 'tghost' });
  assert.equal(ghost.status, 400); assert.match(ghost.error, /tghost/);
  assert.equal((await api.post('/api/agents/register', { role: 'boss', address: 't1' })).status, 400);
  api.hc.lsBroken(true);
  const blind = await api.post('/api/agents/register', { role: 'chief:dialpad', address: 'tghost' });
  assert.deepEqual([blind.ok, blind.verified], [true, false]);
  const noHeader = await fetch(api.base + '/api/agents/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'chief:ada', address: 't1' }) });
  assert.equal(noHeader.status, 403);
  const moved = await api.post('/api/agents/reassign', { from: 'tghost', to: 't1' });
  assert.deepEqual([moved.ok, moved.roles], [true, ['chief:dialpad']]);
  const gone = await api.post('/api/agents/release', { role: 'chief:dialpad' });
  assert.deepEqual(gone.released, [{ role: 'chief:dialpad', address: 't1' }]);
  assert.equal((await api.get('/api/agents')).agents.some(a => a.role === 'chief:dialpad'), false);
}));

test('the board_register and board_agents MCP tools register a holder and list it', () => withBoard(async api => {
  api.hc.up('tmcp');
  const init = await rpc(api.port, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
  assert.equal(init.result.serverInfo.name, 'board');
  const names = (await rpc(api.port, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).result.tools.map(t => t.name);
  assert.ok(names.includes('board_register') && names.includes('board_agents'));
  const call = (name, args) => rpc(api.port, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } }).then(r => r.result);
  const reg = await call('board_register', { role: 'chief:dialpad', address: 'tmcp', name: 'a chief' });
  assert.equal(reg.isError, undefined); assert.match(reg.content[0].text, /chief:dialpad is held by tmcp \(replaced tchief\)/);
  assert.equal((await call('board_register', { role: 'nope', address: 'tmcp' })).isError, true);
  assert.match((await call('board_agents', {})).content[0].text, /chief:dialpad · tmcp · active · live · a chief/);
  assert.equal((await api.get('/api/agents')).agents.find(a => a.role === 'chief:dialpad').address, 'tmcp');
}));

test('store mode: a lead stored in a stream is seeded as its holder, the inbox row keeps the role and the address that got it, and a held send goes out when the terminal is live again', async () => {
  const root = mkdtempSync(join(tmpdir(), 'board-agents-store-')), dir = join(root, 'board'), streams = join(root, 'st'), sessions = join(root, 's'), hc = fakeHc(join(root, 'hc'));
  for (const d of [dir, streams, sessions]) mkdirSync(d, { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T09:00:00.000Z', streams: [{ id: 'callout', group: 'Dialpad', name: 'Callout', lead: { name: 'Callout lead', terminal: 'tlead' } }], cards: [] }));
  const dbFile = join(dir, 'board.db'), seed = openDb(dbFile); importBoard(seed, { dir, streamsDir: streams, sessionsDir: sessions }); seed.close();
  const keep = [process.env.HC_BIN, process.env.BOARD_HELD_SWEEP_MS]; process.env.HC_BIN = hc.bin; process.env.BOARD_HELD_SWEEP_MS = '100';
  hc.up('tchief', 'tlead');
  const board = await startBoard({ port: 0, dir, sessions, streamsDir: streams, chief: 'tchief', store: 'sqlite', db: dbFile, noDerive: true, noBuild: true, noScribe: true });
  const base = `http://127.0.0.1:${board.port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const chat = (clientId, text) => fetch(base + '/api/chat', { method: 'POST', headers: H, body: JSON.stringify({ clientId, to: 'callout', text }) }).then(r => r.json());
  const rows = () => { const d = openDb(dbFile); try { return d.prepare('SELECT text, status, role, delivered_to FROM inbox ORDER BY at, id').all().map(r => ({ ...r })); } finally { d.close(); } };
  try {
    const agents = (await fetch(base + '/api/agents').then(r => r.json())).agents;
    assert.deepEqual(agents.filter(a => a.role === 'lead:callout').map(a => [a.address, a.live, a.reportsTo]), [['tlead', true, 'chief:dialpad']]);
    assert.equal((await chat('store-chat-1', 'hello lead')).ok, true);
    assert.deepEqual(rows(), [{ text: 'hello lead', status: 'sent', role: 'lead:callout', delivered_to: 'tlead' }]);
    hc.down('tlead', 'tchief');
    assert.equal((await chat('store-chat-2', 'anyone?')).delivery.status, 'held');
    assert.deepEqual(rows()[1], { text: 'anyone?', status: 'held', role: 'lead:callout', delivered_to: null });
    hc.up('tlead'); // no register: the sweep notices the terminal is live again
    for (let i = 0; i < 40 && rows()[1].status !== 'sent'; i += 1) await new Promise(ok => setTimeout(ok, 100));
    assert.deepEqual(rows()[1], { text: 'anyone?', status: 'sent', role: 'lead:callout', delivered_to: 'tlead' });
    assert.deepEqual(hc.sent().map(x => x[0]), ['tlead', 'tlead']);
  } finally { await board.close(); for (const [k, v] of [['HC_BIN', keep[0]], ['BOARD_HELD_SWEEP_MS', keep[1]]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});
