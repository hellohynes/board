// Pure parts of check-frontier.mjs: the part selection, the boardwalk assertions and the rail gauge measurement. No
// browser, no terrain, so each can be unit tested against a small mutated fixture (town/checks/frontier-checks.test.mjs).
import { RAIL_OFFSETS, railHeadXZ } from '../../../town/scene/rail-gauge.js';

export const FRONTIER_PARTS = ['determinism', 'stage', 'rail', 'train', 'network', 'bridges', 'grading', 'lots'];

// arg: the command line's part list, or undefined for all of them. An unknown or empty selection is an error, not a
// silent pass with nothing run.
export function selectParts(arg, known = FRONTIER_PARTS) {
  if (arg === undefined) return { parts: [...known] };
  const parts = String(arg).split(',').map(p => p.trim()), unknown = parts.filter(p => p && !known.includes(p));
  if (parts.some(p => !p)) return { parts: [], error: `empty part in "${arg}"; parts: ${known.join(', ')}` };
  if (unknown.length) return { parts: [], error: `unknown part ${unknown.join(', ')}; parts: ${known.join(', ')}` };
  return { parts };
}

const MODULE = 1.5, EPS = 0.011, MIN_DEPTH = 1.78, MAX_DEPTH = 2.0, THIN = 0.1;   // 1.78: the pack's planner (2.0.6) keeps an inherited 1.78 m porch as it is
const area = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

// Main Street's boardwalk (walksOf in the frontier plan, built on the pack's planWalkRun): each building's own porch deck is
// the walk, cut-to-length fills cover only the gaps between neighboring decks and the apron where a deck is shallower than
// the minimum walking depth, and a pack step ends each run. Measured on the plan itself: continuity (no gap along a run, and
// the walkable depth from the street edge at every point), every entrance on a deck that reaches the street edge, no
// overlapping surfaces, 12 m of clear roadway between the finished edges, frontage that must stay open (surveyed lots, the
// depot street, alley mouths) free of walk, fills only where a deck leaves a gap, planks across the street, steps descending
// along the street away from the walk, and wood never against a brick deck. Returns { fails, measured }.
export function walkChecks(plan) {
  const fails = [], { runs = [], modules = [], fills = [], decks = [], joints = [], edge } = plan.walks || {};
  if (!runs.length) return { fails: ['no walk runs'], measured: {} };
  const dr = d => [d.x[0], Math.min(...d.z), d.x[1], Math.max(...d.z)];
  const fr = f => [f.x - f.width / 2, f.z - f.depth / 2, f.x + f.width / 2, f.z + f.depth / 2];
  const mr = m => [m.x - MODULE / 2, m.z - (m.depth ?? MODULE) / 2, m.x + MODULE / 2, m.z + (m.depth ?? MODULE) / 2];   // a brick step is as wide as its walk is deep
  const surfaces = [...decks.map(d => ({ id: d.id, side: d.side, rect: dr(d), kind: 'deck' })), ...fills.map((f, k) => ({ id: `${f.kind}:${k}`, side: f.side, rect: fr(f), kind: f.kind })), ...modules.map((m, k) => ({ id: `step:${k}`, side: m.side, rect: mr(m), kind: 'step' }))];
  const sgn = side => (side === 'N' ? 1 : -1), walkable = surfaces.filter(s => s.kind !== 'step');
  // 12 m clear between the finished edges: the street-side edge of everything walkable
  const near = side => { const r = surfaces.filter(s => s.side === side).map(s => s.rect); return side === 'N' ? Math.max(...r.map(q => q[3])) : Math.min(...r.map(q => q[1])); };
  const clear = near('S') - near('N'); if (clear < plan.numbers.street.clear - EPS) fails.push(`roadway ${clear.toFixed(3)} m clear between finished edges, needs ${plan.numbers.street.clear}`);
  if (Math.abs(near('N') - edge.N) > EPS || Math.abs(near('S') - edge.S) > EPS) fails.push(`the walk's street edge is not on the street edge ${edge.N}, ${edge.S}`);
  // no overlapping surfaces
  let worst = 0;
  for (let i = 0; i < surfaces.length; i++) for (let j = i + 1; j < surfaces.length; j++) { const o = area(surfaces[i].rect, surfaces[j].rect); worst = Math.max(worst, o); if (o > 0.01) fails.push(`${surfaces[i].id} overlaps ${surfaces[j].id} by ${o.toFixed(2)} m2`); }
  // every joint beside a brick walk (the pack's brick panels or a brick fill) meets its neighbor with no gap along the street, and decks that
  // meet have one top. A neighbor is the nearest other walkable surface across each end within half a meter; an end with none is a run end.
  const brickSide = [...decks.filter(d => d.brick).map(d => ({ id: d.id, side: d.side, rect: dr(d), top: d.top })), ...fills.filter(f => f.brick).map((f, k) => ({ id: `brick ${f.kind}:${k}`, side: f.side, rect: fr(f) }))];
  let joinsFound = 0, joinGap = 0, joinDy = 0;
  for (const b of brickSide) for (const end of [0, 2]) {
    const near = walkable.filter(w => w.side === b.side && w.id !== b.id && Math.min(w.rect[3], b.rect[3]) - Math.max(w.rect[1], b.rect[1]) > 0.1 && (end === 0 ? w.rect[2] <= b.rect[0] + EPS : w.rect[0] >= b.rect[2] - EPS))
      .map(w => ({ w, gap: end === 0 ? b.rect[0] - w.rect[2] : w.rect[0] - b.rect[2] })).filter(c => c.gap < 0.5).sort((p, q) => p.gap - q.gap)[0];
    if (!near) continue; joinsFound++; joinGap = Math.max(joinGap, Math.abs(near.gap));
    if (Math.abs(near.gap) > EPS) fails.push(`${b.id} and ${near.w.id}: ${near.gap.toFixed(3)} m gap at the brick joint`);
    const wd = decks.find(d => d.id === near.w.id); if (wd && b.top !== undefined) { joinDy = Math.max(joinDy, Math.abs(wd.top - b.top)); if (Math.abs(wd.top - b.top) > 0.001) fails.push(`${b.id} and ${wd.id}: tops differ by ${Math.abs(wd.top - b.top).toFixed(3)} m`); }
  }
  // the walkable depth from the street edge at x: how far from the edge the surfaces run unbroken (decks, aprons and fills)
  const depthAt = (side, x) => {
    let d = 0, moved = true; const e = edge[side], s = sgn(side);
    while (moved) { moved = false; for (const w of walkable) if (w.side === side && x >= w.rect[0] - 1e-6 && x <= w.rect[2] + 1e-6) { const a = s === 1 ? e - w.rect[3] : w.rect[1] - e, bk = s === 1 ? e - w.rect[1] : w.rect[3] - e; if (a <= d + 1e-6 && bk > d + 1e-6) { d = bk; moved = true; } } }
    return d;
  };
  // continuity and walking depth: sampled along every run every 5 cm (a half-step inside each surface's edges), no sample short of MIN_DEPTH
  let gaps = 0, minD = Infinity, maxD = -Infinity, samples = 0;
  for (const r of runs) {
    for (let x = r.x0 + 0.025; x < r.x1; x += 0.05) { const d = depthAt(r.side, x); samples++; minD = Math.min(minD, d); maxD = Math.max(maxD, d); if (d < MIN_DEPTH - EPS) { gaps++; if (gaps < 6) fails.push(`run ${r.side} ${r.x0}..${r.x1}: only ${d.toFixed(2)} m of walk at x ${x.toFixed(2)}, needs ${MIN_DEPTH}`); } }
    const ends = modules.filter(m => m.end && m.side === r.side).map(m => m.x);
    for (const x of [r.x0 - MODULE / 2, r.x1 + MODULE / 2]) if (!ends.some(e => Math.abs(e - x) < EPS) && !(r.openEnds || []).some(e => Math.abs(e - x) < EPS)) fails.push(`run ${r.side} ${r.x0}..${r.x1}: no end step at x ${x}`);
  }
  // where a fill meets a deck the walking depth stays within MIN_DEPTH..MAX_DEPTH on both sides of the seam; a brick walk is as
  // deep as the pack's panel (brickFrontage: 1.8 or 2 m), so on its side of a seam the ceiling is that walk's own depth
  const maxAt = (side, x) => Math.max(MAX_DEPTH, ...decks.filter(d => d.brick && d.side === side && x >= d.x[0] - 1e-6 && x <= d.x[1] + 1e-6).map(d => d.depth));
  let seams = 0, seamMin = Infinity, seamMax = -Infinity;
  for (const f of fills) { const r = fr(f); for (const x of [r[0] - 0.01, r[0] + 0.01, r[2] - 0.01, r[2] + 0.01]) { if (!runs.some(q => q.side === f.side && x >= q.x0 && x <= q.x1)) continue; const d = depthAt(f.side, x); seams++; seamMin = Math.min(seamMin, d); seamMax = Math.max(seamMax, d); if (d < MIN_DEPTH - EPS || d > maxAt(f.side, x) + EPS) fails.push(`${f.kind} fill at x ${f.x}: ${d.toFixed(2)} m of walking depth at its seam, outside ${MIN_DEPTH}..${maxAt(f.side, x)}`); } }
  // entrance access: the door stands on its own deck, and the walk is unbroken from the door to the street edge
  let doors = 0;
  for (const d of decks) {
    if (!d.door) continue; doors++; const [x, z] = d.door;
    if (!(x >= d.x[0] - EPS && x <= d.x[1] + EPS && z >= Math.min(...d.z) - 0.06 && z <= Math.max(...d.z) + EPS)) { fails.push(`${d.id}: door at ${x}, ${z} is off its deck`); continue; }
    if (depthAt(d.side, x) < Math.abs(z - edge[d.side]) - EPS) fails.push(`${d.id}: the walk is broken between its door and the street edge`);
  }
  // fills only where a deck leaves a gap: a join sits exactly between two decks (the planner's joints), an apron exactly in front of one
  for (const f of fills) { const r = fr(f);
    if (f.kind === 'join') { if (!joints.some(j => j.side === f.side && Math.abs(j.from - r[0]) < EPS && Math.abs(j.to - r[2]) < EPS)) fails.push(`join fill at x ${f.x} does not match a joint between two decks`); if (!decks.some(d => d.side === f.side && Math.abs(d.x[1] - r[0]) < EPS) || !decks.some(d => d.side === f.side && Math.abs(d.x[0] - r[2]) < EPS)) fails.push(`join fill at x ${f.x} does not touch a deck on both sides`); }
    else if (!decks.some(d => d.side === f.side && Math.abs(d.x[0] - r[0]) < EPS && Math.abs(d.x[1] - r[2]) < EPS)) fails.push(`apron at x ${f.x} is not in front of a deck`); }
  // planks run across the street: a fill's boards are cut across its depth (a sliver thinner than THIN has no visible plank); steps descend along the street away from their run
  for (const f of fills) if (f.depth >= THIN && !(f.width > 0 && f.depth > 0 && f.rot === (f.side === 'N' ? 0 : Math.PI))) fails.push(`${f.kind} fill at x ${f.x} is turned ${f.rot}: planks must run across the street`);
  for (const m of modules) { const r = runs.find(q => q.side === m.side && (Math.abs(m.x - (q.x0 - MODULE / 2)) < EPS || Math.abs(m.x - (q.x1 + MODULE / 2)) < EPS)); if (!r) { fails.push(`${m.model} at ${m.x} is not at a run end`); continue; }
    const west = Math.abs(m.x - (r.x0 - MODULE / 2)) < EPS; if (Math.abs(m.rot - (west ? -Math.PI / 2 : Math.PI / 2)) > 1e-6) fails.push(`${m.model} at ${m.x} descends the wrong way: it must descend away from its run`); }
  // materials: a wooden piece never touches a brick building's deck (no wooden walk around a brick building)
  for (const w of [...fills.filter(f => !f.brick).map(f => ({ id: f.kind, side: f.side, rect: fr(f) })), ...modules.filter(m => !/brick/.test(m.model)).map(m => ({ id: m.model, side: m.side, rect: mr(m) }))])
    for (const d of decks) if (d.brick && d.side === w.side && area([w.rect[0] - 0.02, w.rect[1] - 0.02, w.rect[2] + 0.02, w.rect[3] + 0.02], dr(d)) > 0.01) fails.push(`${w.id} at ${((w.rect[0] + w.rect[2]) / 2).toFixed(2)} touches the brick deck of ${d.id}`);
  // open frontage stays open: surveyed lots, the depot street between its curbs, the rear alley's mouths on the street edge
  const open = [...plan.empty.map(e => ({ id: e.id, rect: e.rect })), ...plan.lines.filter(l => l.id === 'street:depot').map(l => ({ id: l.id, rect: [l.pts[0][0] - l.half, Math.min(...l.pts.map(p => p[1])), l.pts[0][0] + l.half, Math.max(...l.pts.map(p => p[1]))] })),
    ...plan.lines.filter(l => l.id.startsWith('track:alley')).flatMap(l => l.pts.filter(p => Math.abs(Math.abs(p[1] - plan.numbers.street.z) - plan.numbers.street.clear / 2) < 1e-6).map(p => ({ id: `${l.id} mouth at ${p[0]}`, rect: [p[0] - l.half, p[1] - 3, p[0] + l.half, p[1]] })))];
  for (const s of surfaces) for (const o of open) if (area(s.rect, o.rect) > 0.01) fails.push(`${s.id} lies on ${o.id}, which must stay open`);
  const sum = list => list.reduce((t, s) => t + (s.rect[2] - s.rect[0]) * (s.rect[3] - s.rect[1]), 0), fillArea = sum(surfaces.filter(s => s.kind === 'join' || s.kind === 'apron')), allArea = sum(walkable);
  return { fails, measured: { clearRoadwayM: +clear.toFixed(3), runs: runs.length, decks: decks.length, joinFills: fills.filter(f => f.kind === 'join').length, apronFills: fills.filter(f => f.kind === 'apron').length, steps: modules.filter(m => m.end).length, maxOverlapM2: +worst.toFixed(4), runGaps: gaps, doorsOnDecks: doors,
    walkingDepthM: { min: +minD.toFixed(3), max: +maxD.toFixed(3), samples }, seams: { count: seams, min: +seamMin.toFixed(3), max: +seamMax.toFixed(3) }, brickJoints: { count: joinsFound, maxGapM: +joinGap.toFixed(4), maxTopDiffM: +joinDy.toFixed(4) }, fillAreaM2: +fillArea.toFixed(2), deckAreaM2: +(allArea - fillArea).toFixed(2) } };
}
export const walkFailures = plan => walkChecks(plan).fails;

// The distance between the two rail heads along a drawn line, from the renderer's own offsets and head placement
// (town/scene/rail-gauge.js). Tangents come from the neighbors, as the renderer takes them. pts: [[x, z], ...].
export function railSeparation(pts, offsets = RAIL_OFFSETS) {
  const n = pts.length, tan = i => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  let min = Infinity, max = -Infinity;
  pts.forEach(([x, z], i) => {
    const [tx, tz] = tan(i), a = railHeadXZ(x, z, tx, tz, offsets[0]), b = railHeadXZ(x, z, tx, tz, offsets[1]), d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    min = Math.min(min, d); max = Math.max(max, d);
  });
  return { min, max };
}

// Failures for every rail line against the plan's stated gauge.
export function gaugeFailures(lines, gauge, offsets = RAIL_OFFSETS, tol = 0.005) {
  const fails = [], rails = lines.filter(l => l.kind === 'rail');
  if (!rails.length) return ['no rail lines to measure'];
  for (const l of rails) { const s = railSeparation(l.pts, offsets); if (Math.abs(s.min - gauge) > tol || Math.abs(s.max - gauge) > tol) fails.push(`${l.id}: heads ${s.min.toFixed(3)} to ${s.max.toFixed(3)} m apart, not ${gauge}`); }
  return fails;
}
