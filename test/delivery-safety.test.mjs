import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, existsSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startBoard } from '../server.mjs';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { createInboxRecord, holdStalePending } from '../lib/storewrites.mjs';
import { register, holderOf, expireStale } from '../lib/agents.mjs';

const memDb = () => openDb(':memory:');
const chat = (db, text, { at, status = 'pending', role = 'chief:dialpad', kind = 'chat' } = {}) =>
  createInboxRecord(db, { inboxDir: '/nonexistent', now: new Date(at), rec: { kind, clientId: 'c-' + text, text, to: { id: 'chief', label: 'Chief of staff' }, delivery: { status, role } } }).record.id;
const status = (db, id) => { const r = db.prepare('SELECT status, data FROM inbox WHERE id = ?').get(id); return [r.status, JSON.parse(r.data).delivery.status]; };

test('a send a restart cut off (pending for over 30 s) becomes held; a fresh one, a sent one, one being sent and an agent message are left alone', () => {
  const db = memDb(), now = new Date('2026-12-17T20:00:00.000Z');
  const old = chat(db, 'old', { at: '2026-12-17T19:59:00.000Z' }), fresh = chat(db, 'fresh', { at: '2026-12-17T19:59:45.000Z' });
  const sent = chat(db, 'sent', { at: '2026-12-17T19:50:00.000Z', status: 'sent' }), busy = chat(db, 'busy', { at: '2026-12-17T19:50:00.000Z' });
  const msg = chat(db, 'msg', { at: '2026-12-17T19:50:00.000Z', kind: 'message' });
  assert.deepEqual(holdStalePending(db, { now, skip: new Set([busy]) }), [old]);
  assert.deepEqual(status(db, old), ['held', 'held']);
  assert.equal(JSON.parse(db.prepare('SELECT data FROM inbox WHERE id = ?').get(old).data).delivery.role, 'chief:dialpad', 'the role stays, so the retry knows where to send');
  for (const id of [fresh, sent, busy, msg]) assert.notEqual(status(db, id)[0], 'held');
  assert.deepEqual(holdStalePending(db, { now }), [busy, msg].filter(id => id === busy), 'a second pass changes only what became stale');
});

test('a holder is expired when hc no longer lists its terminal or lists it finished; a terminal that is only busy, an unreachable hc and other addresses keep theirs', () => {
  const db = memDb(), now = new Date('2026-12-17T20:00:00.000Z');
  db.prepare("UPDATE agents SET status = 'gone'").run(); // start from an empty registry
  const claim = (role, address) => register(db, { role, address, now });
  claim('chief:dialpad', 't1'); claim('chief:ada', 't1'); claim('lead:gone', 't9a'); claim('lead:done', 't9b'); claim('lead:busy', 't9c'); claim('lead:named', 'worker-x');
  assert.deepEqual(expireStale(db, { terminals: [], now }), [], 'hc answered with nothing: not evidence');
  assert.deepEqual(expireStale(db, { terminals: null, now }), []);
  const gone = expireStale(db, { terminals: [{ address: 't1', state: 'live' }, { address: 't9b', state: 'finished' }, { address: 't9c', state: 'live', status: 'working' }], now });
  assert.deepEqual(gone.map(g => [g.role, g.address, g.why]).sort(), [['lead:done', 't9b', 'terminal has finished'], ['lead:gone', 't9a', 'terminal no longer exists']]);
  assert.equal(holderOf(db, 'lead:gone'), null); assert.equal(holderOf(db, 'lead:done'), null);
  assert.equal(holderOf(db, 'chief:ada').address, 't1', 'one chief holding both chief roles is intended');
  assert.equal(holderOf(db, 'lead:busy').address, 't9c'); assert.equal(holderOf(db, 'lead:named').address, 'worker-x');
  assert.match(db.prepare("SELECT facts FROM events WHERE kind = 'agent_released' AND facts LIKE '%t9b%'").get().facts, /no longer held by t9b: terminal has finished/);
  assert.deepEqual(expireStale(db, { terminals: [{ address: 't1', state: 'live' }], now }).map(g => g.role), ['lead:busy'], 'only what is still active is judged; a replaced row is never a holder');
});

// A real server over a store, with a fake hc (live terminals are files).
function fakeHc(root) {
  mkdirSync(join(root, 'live'), { recursive: true });
  const bin = join(root, 'hc');
  writeFileSync(bin, `#!/bin/sh
D='${root}'
case "$1" in
  get) if [ -e "$D/live/$2" ]; then echo '{"state":"live"}'; else echo "no terminal $2" >&2; exit 1; fi ;;
  ls) printf '{"terminals":['; sep=''; for f in "$D"/live/*; do [ -e "$f" ] || continue; printf '%s{"address":"%s","state":"live"}' "$sep" "$(basename "$f")"; sep=','; done; printf ']}\\n' ;;
  send) printf '%s\\t%s\\n' "$3" "$5" >> "$D/sent.log" ;;
esac
`);
  chmodSync(bin, 0o755);
  return { bin, up: (...a) => a.forEach(x => writeFileSync(join(root, 'live', x), '')), sent: () => (existsSync(join(root, 'sent.log')) ? readFileSync(join(root, 'sent.log'), 'utf8').trim().split('\n').filter(Boolean).map(l => l.split('\t')) : []) };
}

test('after a restart, a send left pending is retried and delivered, and a lead whose terminal is gone no longer counts as held', async () => {
  const root = mkdtempSync(join(tmpdir(), 'board-delivery-')), dir = join(root, 'board'), streams = join(root, 'st'), sessions = join(root, 's'), hc = fakeHc(join(root, 'hc'));
  for (const d of [dir, streams, sessions]) mkdirSync(d, { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T09:00:00.000Z', streams: [{ id: 'callout', group: 'Dialpad', name: 'Callout', lead: { name: 'Callout lead', terminal: 't77' } }], cards: [] }));
  const dbFile = join(dir, 'board.db'), seed = openDb(dbFile); importBoard(seed, { dir, streamsDir: streams, sessionsDir: sessions });
  const pendingId = chat(seed, 'stuck answer', { at: new Date(Date.now() - 120000).toISOString() }); seed.close();
  const keep = [process.env.HC_BIN, process.env.BOARD_HELD_SWEEP_MS]; process.env.HC_BIN = hc.bin; process.env.BOARD_HELD_SWEEP_MS = '100';
  hc.up('tchief');
  const board = await startBoard({ port: 0, dir, sessions, streamsDir: streams, chief: 'tchief', store: 'sqlite', db: dbFile, noDerive: true, noBuild: true, noScribe: true });
  const row = () => { const d = openDb(dbFile); try { return { ...d.prepare('SELECT status, delivered_to FROM inbox WHERE id = ?').get(pendingId) }; } finally { d.close(); } };
  try {
    for (let i = 0; i < 40 && row().status !== 'sent'; i += 1) await new Promise(ok => setTimeout(ok, 100));
    assert.deepEqual(row(), { status: 'sent', delivered_to: 'tchief' });
    assert.deepEqual(hc.sent().map(x => x[0]), ['tchief'], 'sent once');
    const agents = (await fetch(`http://127.0.0.1:${board.port}/api/agents`).then(r => r.json())).agents;
    assert.deepEqual(agents.filter(a => a.role === 'lead:callout'), [], 'the lead on the dead terminal was expired');
  } finally { await board.close(); for (const [k, v] of [['HC_BIN', keep[0]], ['BOARD_HELD_SWEEP_MS', keep[1]]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
});
