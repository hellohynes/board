// What a new snapshot should do to the open region, decided from keys so the same message or run is never handled twice.
//   region    the terrain's shape changed (new lots or roads): rebuild the region
//   pieces    buildings, cues or smoke read something that changed: rebuild the pieces; movers survive if theirs did not
//   in-place  only question counts (or messages) changed: update the markers, rebuild nothing
// An explicit replay is never in-place: it clears the delivery ledger and rebuilds the pieces.

const noCounts = (k, v) => (k === 'questions' ? 0 : v); // a count change alone does not move a building
const openIds = snap => snap.efforts.filter(e => (e.questions || 0) > 0).map(e => e.id).sort();

// Everything the built pieces read: the layout, the runs and agents, the board's side lists, which efforts have
// questions (a telegram appears or goes), but not how many.
export function pieceKey(layout, snap) {
  return JSON.stringify({ layout, runs: snap.runs, agents: snap.agents, deadLetters: snap.deadLetters, branches: snap.branches, open: openIds(snap), proposed: snap.efforts.filter(e => e.state === 'proposed').length }, noCounts);
}

// Everything the movers read from the built pieces: where people stand and work, the boardwalks, doors and depots.
// Same key means the live movers (and their trips in flight) carry on through a pieces rebuild.
export function moverKey(layout, out) {
  return JSON.stringify({
    layout, standers: out.standers, stations: out.stations, walks: out.walks, steps: out.steps,
    depots: (out.rail?.depots || []).map(d => [d.id, d.town, d.x, d.z, d.ghost, d.door]),
    picks: (out.picks || []).map(p => [p.id, p.town, p.box, p.info?.deckY]),
  }, noCounts);
}

export const describeSnapshot = (layout, snap, terrainKey) => ({ terrainKey, pieceKey: pieceKey(layout, snap) });

// prev, next: describeSnapshot results (prev may be null before the first build).
export function planUpdate(prev, next, { reset = false } = {}) {
  if (!prev || prev.terrainKey !== next.terrainKey) return { kind: 'region', resetDeliveries: reset };
  if (reset || prev.pieceKey !== next.pieceKey) return { kind: 'pieces', resetDeliveries: reset };
  return { kind: 'in-place', resetDeliveries: false };
}

// The live movers carry on while `sig` (moverKey) is unchanged; otherwise the old ones go and new ones are made.
export function reuseLive(live, sig, create, dispose) {
  if (live?.sig === sig) return live;
  if (live) dispose(live);
  return create(sig);
}

// Applies one snapshot through the effects the page supplies (rebuild the region, rebuild the pieces, update markers
// in place, drop the live movers, start whatever messages are new). An explicit replay clears the delivery ledger and
// drops the movers; nothing else does.
export async function applyUpdate({ prev, next, step, deliveries, regionId }, fx) {
  const plan = planUpdate(prev, next, { reset: !!step?.reset });
  if (plan.resetDeliveries) { deliveries.reset(regionId); fx.resetLive(); }
  if (plan.kind === 'region') await fx.openRegion();
  else if (plan.kind === 'pieces') await fx.rebuildPieces();
  else fx.updateMarkers();
  fx.sync();
  return plan;
}
