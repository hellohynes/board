import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../lib/db.mjs';
import { register, release, reassign, resolve, holderOf, reportsTo, listAgents, addressesOf } from '../lib/agents.mjs';
import { seedAgents } from '../lib/agentschema.mjs';
import { routeFor } from '../lib/route.mjs';

const memDb = () => { const keep = [process.env.BOARD_CHIEF, process.env.BOARD_ADA_CHIEF]; delete process.env.BOARD_CHIEF; delete process.env.BOARD_ADA_CHIEF;
  try { return openDb(':memory:'); } finally { if (keep[0] !== undefined) process.env.BOARD_CHIEF = keep[0]; if (keep[1] !== undefined) process.env.BOARD_ADA_CHIEF = keep[1]; } };
const addStream = (db, id, lead) => db.prepare('INSERT INTO streams (id, name, lead_terminal) VALUES (?, ?, ?)').run(id, id, lead);
const active = db => db.prepare("SELECT role, address FROM agents WHERE status = 'active' ORDER BY role").all().map(r => ({ ...r }));
const T = n => new Date(`2026-12-10T10:00:0${n}.000Z`);

test('migration seeds the chiefs from the env defaults and a lead per stored lead terminal, and running it again changes nothing', () => {
  const db = memDb();
  assert.deepEqual(active(db), [{ role: 'chief:ada', address: 't19b' }, { role: 'chief:dialpad', address: 't1' }]);
  addStream(db, 'callout', 't5'); addStream(db, 'no-lead', null);
  migrate(db); migrate(db);
  assert.deepEqual(active(db).map(r => r.role), ['chief:ada', 'chief:dialpad', 'lead:callout']);
  // a role that stepped down is not seeded back
  release(db, { role: 'lead:callout' }); migrate(db);
  assert.equal(holderOf(db, 'lead:callout'), null);
  // env values seed a fresh registry
  process.env.BOARD_CHIEF = 'tX'; process.env.BOARD_ADA_CHIEF = 'tY';
  try { const e = openDb(':memory:'); assert.deepEqual(active(e), [{ role: 'chief:ada', address: 'tY' }, { role: 'chief:dialpad', address: 'tX' }]); } finally { delete process.env.BOARD_CHIEF; delete process.env.BOARD_ADA_CHIEF; }
});

test('a claim replaces the previous holder, logs an event naming both, and a second claim leaves exactly one active', () => {
  const db = memDb();
  const a = register(db, { role: 'chief:ada', address: 't30', name: 'Ada chief, new session', now: T(1) });
  assert.deepEqual([a.ok, a.previous, a.pending], [true, 't19b', 0]);
  const b = register(db, { role: 'chief:ada', address: 't31', now: T(2) });
  assert.equal(b.previous, 't30');
  assert.deepEqual(db.prepare("SELECT address FROM agents WHERE role = 'chief:ada' AND status = 'active'").all().map(r => ({ ...r })), [{ address: 't31' }]);
  const rows = db.prepare("SELECT address, status, replaced_by FROM agents WHERE role = 'chief:ada' ORDER BY id").all();
  assert.deepEqual(rows.map(r => [r.address, r.status]), [['t19b', 'replaced'], ['t30', 'replaced'], ['t31', 'active']]);
  assert.ok(rows[0].replaced_by && rows[1].replaced_by, 'each replaced row points at its successor');
  const ev = db.prepare("SELECT facts, refs FROM events WHERE kind = 'agent_registered' ORDER BY seq").all();
  assert.equal(ev.length, 2);
  assert.match(ev[0].facts, /chief:ada is now held by t30.*previous holder t19b/);
  assert.deepEqual(JSON.parse(ev[1].refs), { role: 'chief:ada', address: 't31', previous: 't30' });
  assert.throws(() => db.prepare("INSERT INTO agents (role, address, status) VALUES ('chief:ada', 'tz', 'active')").run(), /UNIQUE/, 'the index itself allows one active holder');
  assert.equal(register(db, { role: 'chief:ada', address: 't31' }).refreshed, true, 'the same address again only refreshes');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM agents WHERE role = 'chief:ada'").get().n, 3);
});

test('register refuses a bad role, a bad address and a terminal hc positively does not list; an unreadable hc list is accepted unverified', () => {
  const db = memDb();
  assert.equal(register(db, { role: 'boss', address: 't1' }).ok, false);
  assert.equal(register(db, { role: 'chief:ada', address: 'not an address' }).ok, false);
  const no = register(db, { role: 'chief:ada', address: 'tghost', known: ['t1', 't2'] });
  assert.equal(no.ok, false); assert.match(no.error, /tghost/); assert.equal(holderOf(db, 'chief:ada').address, 't19b');
  const unverified = register(db, { role: 'chief:ada', address: 'tghost', known: null });
  assert.deepEqual([unverified.ok, unverified.verified], [true, false]);
  assert.equal(register(db, { role: 'chief:ada', address: 't2', known: ['t2'] }).verified, true);
});

test('resolve walks a lead to its chief when the lead has no holder or its terminal is not live, and gives up when nobody is live', async () => {
  const db = memDb();
  addStream(db, 'ada-config', 't40'); addStream(db, 'callout', 't41'); seedAgents(db);
  assert.equal(reportsTo(db, 'lead:ada-config'), 'chief:ada'); assert.equal(reportsTo(db, 'lead:callout'), 'chief:dialpad'); assert.equal(reportsTo(db, 'chief:ada'), null);
  const liveSet = new Set(['t40', 't41', 't1', 't19b']), live = async a => liveSet.has(a);
  assert.deepEqual(await resolve(db, 'lead:ada-config', { live }), { address: 't40', role: 'lead:ada-config', requested: 'lead:ada-config', via: 'self' });
  liveSet.delete('t40');
  assert.deepEqual(await resolve(db, 'lead:ada-config', { live }), { address: 't19b', role: 'chief:ada', requested: 'lead:ada-config', via: 'reports_to' });
  assert.equal((await resolve(db, 'lead:callout', { live })).address, 't41', 'another stream is unaffected');
  release(db, { role: 'lead:callout' });
  assert.deepEqual((await resolve(db, 'lead:callout', { live })).via, 'reports_to');
  liveSet.delete('t19b');
  assert.equal(await resolve(db, 'lead:ada-config', { live }), null);
  assert.equal((await resolve(db, 'lead:no-such-stream', { live: async a => a === 't1' })).role, 'chief:dialpad', 'a lead nobody registered goes to its chief');
});

test('reassign moves one role, or every role an address holds, to another address', () => {
  const db = memDb();
  addStream(db, 'callout', 't5'); seedAgents(db); register(db, { role: 'lead:callout', address: 't1' });
  const one = reassign(db, { from: 'chief:ada', to: 't50', now: T(3) });
  assert.deepEqual(one.moved, [{ role: 'chief:ada', from: 't19b', to: 't50' }]);
  assert.equal(holderOf(db, 'chief:ada').address, 't50');
  const all = reassign(db, { from: 't1', to: 't60' });
  assert.deepEqual(all.roles.sort(), ['chief:dialpad', 'lead:callout']);
  assert.deepEqual(active(db).map(r => r.address).sort(), ['t50', 't60', 't60']);
  assert.deepEqual(addressesOf(db, 'chief:ada').sort(), ['t19b', 't50'], 'an earlier holder stays known');
  assert.equal(reassign(db, { from: 'tnobody', to: 't9' }).ok, false);
  assert.equal(listAgents(db).find(a => a.role === 'lead:callout').reportsTo, 'chief:dialpad');
});

test('a held message counts as pending for the role it waits on and for the chief above its lead', () => {
  const db = memDb();
  addStream(db, 'ada-config', null); seedAgents(db);
  const r = register(db, { role: 'chief:ada', address: 't70', held: ['chief:ada', 'lead:ada-config', 'chief:dialpad', 'lead:callout'] });
  assert.equal(r.pending, 2);
});

test('routeFor names the role a card points at and counts every earlier Ada chief terminal as under the Ada chief', () => {
  const streams = [{ id: 'ada-x' }, { id: 'callout' }, { id: 'other' }];
  const ctx = { streams, parents: { t5: 't19b', t6: 't19c' }, chief: 't1', adaChief: 't30', adaChiefs: ['t19b', 't30'] };
  assert.equal(routeFor({ id: 'a', stream: 'ada-x' }, ctx).role, 'chief:ada');
  assert.equal(routeFor({ id: 'b', stream: 'callout' }, ctx).role, 'chief:dialpad');
  assert.equal(routeFor({ id: 'c', stream: 'other' }, ctx).role, 'chief:dialpad');
  assert.equal(routeFor({ id: 'd', stream: 'callout', terminal: 't5' }, ctx).role, 'chief:ada', 'a terminal under the old Ada chief still routes to the Ada chief');
  assert.equal(routeFor({ id: 'e', stream: 'callout', terminal: 't6' }, ctx).role, 'chief:dialpad');
});
