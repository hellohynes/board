// One delivery per message: a later snapshot that changes something else (a question count, a finished run, a refresh)
// must not cancel and restart a trip; a region switch or an explicit replay must start everything afresh.
// node --test town/checks/messages.test.mjs   (the real sample source, layout, update plan and trip rule; fake movers)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSource } from '../data/source.js';
import { layoutBoard } from '../engine/region.js';
import { terrainKey } from '../engine/terrain-gen.js';
import { createDeliveries, tripsToStart, enterRegion } from '../scene/deliveries.js';
import { describeSnapshot, applyUpdate, reuseLive, moverKey, planUpdate } from '../scene/snapshot-update.js';

const sampleText = readFileSync(new URL('../data/sample.json', import.meta.url), 'utf8');

// The page's flow, with the three.js parts replaced by counters: movers that start a trip per message through the
// real tripsToStart, rebuilds that keep or replace them through the real reuseLive and moverKey.
async function startApp({ region = 'dialpad' } = {}) {
  const timers = [];
  const source = createSource('sample', { fetchJson: async () => JSON.parse(sampleText), setTimer: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length - 1; }, clearTimer: i => { if (timers[i]) timers[i].live = false; } });
  const app = { source, timers, region, deliveries: createDeliveries(), live: null, update: null, starts: [], arrivals: [], kinds: [], rebuilds: 0, lives: 0, pending: Promise.resolve() };
  const layoutOf = snap => layoutBoard(snap).regions.find(r => r.region === app.region);
  // what the movers read from the built pieces: the courthouse standers follow which efforts have questions
  const outOf = snap => ({ standers: snap.efforts.filter(e => (e.questions || 0) > 0).map(e => e.id), stations: [], walks: [], steps: [], picks: [] });
  const newLive = sig => ({ sig, seen: new Set(), trips: [], gone: false, n: ++app.lives });
  const build = snap => {
    const layout = layoutOf(snap); app.rebuilds++;
    app.live = reuseLive(app.live, moverKey(layout, outOf(snap)), newLive, l => { l.gone = true; });
    app.update = describeSnapshot(layout, snap, terrainKey(layout));
  };
  const sync = snap => { for (const msg of tripsToStart(snap.messages, app.live.seen, app.deliveries)) { app.starts.push(msg.id); app.live.trips.push(msg.id); } };
  app.land = () => { for (const id of app.live.trips.splice(0)) { app.deliveries.done.add(id); app.arrivals.push(id); } }; // every trip in flight arrives
  const apply = (snap, step) => {
    const layout = layoutOf(snap);
    return applyUpdate({ prev: app.update, next: describeSnapshot(layout, snap, terrainKey(layout)), step, deliveries: app.deliveries, regionId: app.region }, {
      resetLive: () => { if (app.live) app.live.gone = true; app.live = null; },
      openRegion: () => { if (app.live) app.live.gone = true; app.live = null; build(snap); },
      rebuildPieces: () => build(snap),
      updateMarkers: () => {},
      sync: () => sync(snap),
    }).then(plan => { app.kinds.push(plan.kind); return plan; });
  };
  let snap = await source.load(); enterRegion(app.deliveries, region); build(snap); sync(snap);
  source.subscribe((s, step) => { app.pending = app.pending.then(() => apply(s, step)); });
  // run the script's timers in order, up to and including the step at `sec`
  app.play = async upTo => { for (const t of timers.filter(t => t.live && t.ms <= upTo * 1000).sort((a, b) => a.ms - b.ms)) { t.live = false; t.fn(); await app.pending; } };
  app.replay = async () => { source.replay(); await app.pending; };
  app.startsOf = id => app.starts.filter(x => x === id).length;
  return app;
}

test('one message, one trip start and one arrival, through the 10 s question-count change', async () => {
  const app = await startApp(); await app.replay();
  await app.play(8); assert.equal(app.startsOf('m-3'), 1, 'the message starts a trip');
  const lives = app.lives; // the trip is in flight here
  await app.play(10);
  assert.equal(app.kinds.at(-1), 'in-place', 'only a question count changed: markers update, nothing rebuilds');
  assert.equal(app.lives, lives, 'the movers carry on');
  assert.equal(app.startsOf('m-3'), 1, 'the later snapshot did not start it again');
  app.land(); assert.equal(app.arrivals.filter(x => x === 'm-3').length, 1);
});

test('a finished run, an effort in another region and a refresh do not restart a trip in flight', async () => {
  const app = await startApp(); await app.replay();
  await app.play(8); const lives = app.lives;
  await app.play(14); // 10: question count; 12: an effort in another region; 14: a run finishes (pieces rebuild, movers keep)
  assert.equal(app.lives, lives, 'the movers survived a rebuild of the pieces that did not change what they read');
  assert.ok(app.rebuilds > 1, 'the run change did rebuild the pieces');
  assert.equal(app.startsOf('m-3'), 1);
  await app.play(26); // refresh at the end
  assert.equal(app.kinds.at(-1), 'in-place');
});

test('a delivered message is not started again when the pieces and movers are rebuilt later', async () => {
  const app = await startApp(); await app.replay();
  await app.play(10); app.land(); // m-2, m-3 delivered
  const lives = app.lives;
  await app.play(16); // a town goes stale: the layout changes, so the movers are replaced
  assert.ok(app.lives > lives, 'the movers were replaced');
  assert.equal(app.startsOf('m-3'), 1); assert.equal(app.startsOf('m-2'), 1);
});

test('a trip in flight when the movers are replaced starts again once, and arrives once', async () => {
  const app = await startApp(); await app.replay();
  await app.play(8); // m-3 in flight
  await app.play(16); // movers replaced under it
  assert.equal(app.startsOf('m-3'), 2, 'its trip was cancelled with the old movers, so the new ones run it');
  app.land(); assert.equal(app.arrivals.filter(x => x === 'm-3').length, 1);
});

test('an explicit replay clears the ledger and starts every message afresh, once each', async () => {
  const app = await startApp(); await app.replay();
  await app.play(10); app.land();
  const first = { m2: app.startsOf('m-2'), m3: app.startsOf('m-3') }; assert.deepEqual(first, { m2: 1, m3: 1 });
  await app.replay(); assert.equal(app.deliveries.done.size, 0, 'replay cleared what was delivered');
  await app.play(10);
  assert.equal(app.startsOf('m-2'), 2); assert.equal(app.startsOf('m-3'), 2); // one more each, not more
});

test('a region switch clears the ledger; reopening the same region keeps it', () => {
  const d = createDeliveries(); enterRegion(d, 'dialpad'); d.done.add('m-3');
  enterRegion(d, 'dialpad'); assert.ok(d.done.has('m-3'), 'the same region keeps its delivered messages');
  enterRegion(d, 'ada'); assert.equal(d.done.size, 0, 'another region starts afresh');
  assert.equal(d.regionId, 'ada');
});

test('the update plan: a question count is in place; a new question, a run, a state or new lots are not', () => {
  const snap = JSON.parse(sampleText), region = 'dialpad', key = s => { const L = layoutBoard(s).regions.find(r => r.region === region); return describeSnapshot(L, s, terrainKey(L)); };
  const base = key(snap), kind = mut => { const s = structuredClone(snap); mut(s); return planUpdate(base, key(s)).kind; };
  assert.equal(kind(s => { s.efforts.find(e => e.id === 'dp-combobox').questions = 3; }), 'in-place');
  assert.equal(kind(s => { s.efforts.find(e => e.id === 'dp-tooltip').questions = 1; }), 'pieces'); // a telegram appears
  assert.equal(kind(s => { s.runs[0].status = 'finished'; }), 'pieces');
  assert.equal(kind(s => { s.efforts.find(e => e.id === 'dp-messaging').state = 'stale'; }), 'pieces');
  assert.equal(kind(s => { s.messages.push({ id: 'x', from: 'seat', to: 'dp-lint' }); }), 'in-place');
});
