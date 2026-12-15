// One trip per message. A board message starts one trip (a train or coach, then a runner) and is not started again
// by a later snapshot that happens to rebuild the town. `done` is kept per region for as long as the region stays
// open: it is cleared by an explicit replay or a switch to another region, and by nothing else.
export function createDeliveries() {
  const done = new Set();
  return { regionId: null, done, reset(regionId = null) { this.regionId = regionId; done.clear(); } };
}

// The messages that should start a trip now. `seen` is the movers' own set (what this build already started);
// `deliveries.done` is what any earlier build already delivered.
export function tripsToStart(messages, seen, deliveries) {
  const out = [];
  for (const msg of messages || []) {
    if (seen.has(msg.id) || deliveries?.done.has(msg.id)) continue;
    seen.add(msg.id); out.push(msg);
  }
  return out;
}

// Opening a region: a different region starts its messages afresh; the same one (a rebuild after its terrain changed) keeps what was delivered.
export function enterRegion(deliveries, id) { if (deliveries.regionId !== id) deliveries.reset(id); }
