import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { sendMessage, markOffered, messageRows } from '../lib/contract.mjs';
import { STUCK_AFTER_MS, stuckMessages, raiseStuckCards } from '../lib/stuckmail.mjs';
import { world, cleanup, restoreEnv } from './spawn-helpers.mjs';

after(() => { cleanup(); restoreEnv(); });

const T0 = new Date('2026-12-12T10:00:00.000Z');
const at = ms => new Date(T0.getTime() + ms);
const MIN = 60000;
function setup() {
  const w = world();
  w.effort('eff1'); w.hold('lead:eff1', 'tdead');
  w.send = (to, text, when = T0, from = 'chief:dialpad') => sendMessage(w.db, { to, text, from, effort: 'eff1', dir: w.dir, now: when });
  w.live = new Set();
  w.liveFn = async a => w.live.has(a);
  w.sweep = (now, o = {}) => raiseStuckCards(w.db, { now, live: w.liveFn, sessions: w.sessions, dir: w.dir, ...o });
  w.cards = () => w.db.prepare("SELECT task_id FROM decision_docs WHERE task_id LIKE '%/stuck-%'").all().map(r => r.task_id);
  return w;
}

test('a message unread for longer than the threshold behind a holder whose terminal is not live is reported once, with who it is for and why', async () => {
  const w = setup();
  w.send('lead:eff1', 'plan v2 is ready');
  assert.deepEqual(await stuckMessages(w.db, { now: at(10 * MIN), live: w.liveFn }), [], 'too young');
  const found = await stuckMessages(w.db, { now: at(STUCK_AFTER_MS + MIN), live: w.liveFn });
  assert.equal(found.length, 1);
  assert.equal(found[0].role, 'lead:eff1'); assert.match(found[0].why, /held by tdead, which is not live/);
  assert.equal(found[0].messages.length, 1); assert.equal(found[0].messages[0].from, 'chief:dialpad');
  const r = await w.sweep(at(STUCK_AFTER_MS + MIN));
  assert.equal(r.raised.length, 1);
  assert.equal(w.cards().length, 1);
  const card = w.db.prepare('SELECT t.effort_id, t.title FROM tasks t WHERE t.id = ?').get(r.raised[0]);
  assert.equal(card.effort_id, 'eff1'); assert.match(card.title, /lead:eff1/);
  assert.deepEqual((await w.sweep(at(STUCK_AFTER_MS + 5 * MIN))).raised, [], 'the same stuck batch never raises a second card');
  assert.equal(w.cards().length, 1);
  assert.equal(messageRows(w.db, ['lead:eff1']).length, 1, 'the message itself is untouched: still unread');
});

test('a live holder, a role nobody holds that has no old mail, a read message and a recently offered message are not stuck', async () => {
  const w = setup();
  const later = at(STUCK_AFTER_MS + MIN);
  w.send('lead:eff1', 'holder is alive'); w.live.add('tdead');
  assert.deepEqual(await stuckMessages(w.db, { now: later, live: w.liveFn }), [], 'a live holder: not a dead-holder case');
  w.live.delete('tdead');
  const rows = messageRows(w.db, ['lead:eff1']);
  markOffered(w.db, rows, { to: 'tdead', now: at(STUCK_AFTER_MS - MIN) });
  assert.deepEqual(await stuckMessages(w.db, { now: later, live: w.liveFn }), [], 'offered by the hook a minute ago: the holder is reachable');
  const w2 = setup();
  w2.send('lead:eff1', 'already read');
  w2.db.prepare("UPDATE inbox SET read_at = ? WHERE kind = 'message'").run(T0.toISOString());
  assert.deepEqual(await stuckMessages(w2.db, { now: later, live: w2.liveFn }), []);
});

test('a role nobody holds, a message to a dead terminal address and a message for a run that is not running are each stuck, each with its own reason', async () => {
  const w = setup();
  w.send('lead:ghost', 'nobody leads');
  w.send('tgone', 'to a closed terminal');
  w.db.prepare("INSERT INTO agent_runs (id, effort_id, profile, cwd, session_id, status, started_at, run_dir) VALUES ('r-0000abcd', 'eff1', 'worker', '/x', 's1', 'finished', ?, '/x')").run(T0.toISOString());
  w.send('run:r-0000abcd', 'for a finished run');
  const found = await stuckMessages(w.db, { now: at(STUCK_AFTER_MS + MIN), live: w.liveFn });
  const by = Object.fromEntries(found.map(f => [f.role, f.why]));
  assert.match(by['lead:ghost'], /nobody holds lead:ghost/);
  assert.match(by['address:tgone'], /terminal tgone is not live/);
  assert.match(by['run:r-0000abcd'], /run r-0000abcd is not running/);
  assert.equal((await w.sweep(at(STUCK_AFTER_MS + MIN))).raised.length, 3);
});

test('the card is plain: a bold lead, labelled bullets, the senders and a short look at each message', async () => {
  const w = setup();
  w.send('lead:eff1', 'please look at the sidebar width');
  w.send('lead:eff1', 'and the header too', at(MIN), 'lead:other');
  const r = await w.sweep(at(STUCK_AFTER_MS + MIN));
  assert.equal(r.raised.length, 1, r.error);
  const doc = w.db.prepare('SELECT doc FROM decision_docs WHERE task_id = ?').get(r.raised[0]);
  const text = JSON.stringify(JSON.parse(doc.doc));
  assert.match(text, /\*\*2 messages for lead:eff1 have gone unread/);
  assert.match(text, /please look at the sidebar width/);
  assert.match(text, /and the header too/); assert.match(text, /From:\*\* chief:dialpad, lead:other/);
});

test('a stuck message that names no effort still gets its card, unassigned', async () => {
  const w = setup();
  sendMessage(w.db, { to: 'chief:ada', text: 'ada chief is gone', from: 'lead:eff1', dir: w.dir, now: T0 });
  const r = await w.sweep(at(STUCK_AFTER_MS + MIN));
  assert.equal(r.raised.length, 1, r.error);
  assert.equal(w.db.prepare('SELECT effort_id FROM tasks WHERE id = ?').get(r.raised[0]).effort_id, null);
});
