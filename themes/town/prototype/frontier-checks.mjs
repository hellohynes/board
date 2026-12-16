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

const MODULE = 1.5, EPS = 0.011;
const area = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

// Main Street's boardwalk (walksOf in the frontier plan): each building's own porch deck is the walk, 1.5 m modules join
// only the gaps between neighboring decks, and a step ends each run. Measured on the plan itself, per the asset agent's
// verify points: pedestrian continuity (no gap along a run's front strip), entrance access (every door on its own deck, which
// reaches the street edge), no overlapping deck surfaces, 12 m of clear roadway between the finished edges, and the
// frontage that must stay open (surveyed lots, the depot street) clear of walk. Returns { fails, measured }.
export function walkChecks(plan) {
  const fails = [], { runs = [], modules = [], decks = [], edge } = plan.walks || {};
  if (!runs.length) return { fails: ['no walk runs'], measured: {} };
  const dr = d => [d.x[0], Math.min(...d.z), d.x[1], Math.max(...d.z)];
  const mr = m => [m.x - MODULE / 2, m.z - MODULE / 2, m.x + MODULE / 2, m.z + MODULE / 2];
  const surfaces = [...decks.map(d => ({ id: d.id, rect: dr(d) })), ...modules.map((m, k) => ({ id: `${m.end ? 'step' : 'gap'}:${k}`, rect: mr(m) }))];
  // planks run front to back: every straight module and step is turned a quarter turn
  for (const m of modules) if (Math.abs(Math.abs(m.rot) - Math.PI / 2) > 1e-6) fails.push(`${m.model} at ${m.x}, ${m.z} turned ${m.rot}: planks must run across the walk`);
  // 12 m clear between the finished edges: the street-side edge of everything walkable
  const nearN = Math.max(...surfaces.filter((_, k) => (k < decks.length ? decks[k].side : modules[k - decks.length].side) === 'N').map(s => s.rect[3]));
  const nearS = Math.min(...surfaces.filter((_, k) => (k < decks.length ? decks[k].side : modules[k - decks.length].side) === 'S').map(s => s.rect[1]));
  const clear = nearS - nearN; if (clear < plan.numbers.street.clear - EPS) fails.push(`roadway ${clear.toFixed(3)} m clear between finished edges, needs ${plan.numbers.street.clear}`);
  for (const d of decks) if (Math.abs((d.side === 'N' ? Math.max(...d.z) : Math.min(...d.z)) - edge[d.side]) > EPS) fails.push(`${d.id}: deck front edge is not on the street edge ${edge[d.side]}`);
  // no overlapping deck surfaces
  let worst = 0;
  for (let i = 0; i < surfaces.length; i++) for (let j = i + 1; j < surfaces.length; j++) { const o = area(surfaces[i].rect, surfaces[j].rect); worst = Math.max(worst, o); if (o > 0.01) fails.push(`${surfaces[i].id} overlaps ${surfaces[j].id} by ${o.toFixed(2)} m2`); }
  // continuity: along each run, the decks and joining modules leave no gap and end where the run's steps begin
  let gaps = 0;
  for (const r of runs) {
    const cover = surfaces.filter((s, k) => (k < decks.length ? decks[k].side : modules[k - decks.length].side) === r.side && !s.id.startsWith('step') && s.rect[0] > r.x0 - EPS && s.rect[2] < r.x1 + EPS && s.rect[1] < edge[r.side] + MODULE && s.rect[3] > edge[r.side] - MODULE).map(s => s.rect).sort((a, b) => a[0] - b[0]);
    let at = r.x0;
    for (const c of cover) { if (c[0] > at + EPS) { gaps++; fails.push(`run ${r.side} ${r.x0}..${r.x1}: no walk from x ${at.toFixed(2)} to ${c[0].toFixed(2)}`); } at = Math.max(at, c[2]); }
    if (at < r.x1 - EPS) { gaps++; fails.push(`run ${r.side} ${r.x0}..${r.x1}: walk stops at ${at.toFixed(2)}`); }
    const ends = modules.filter(m => m.end && m.side === r.side).map(m => m.x);
    for (const x of [r.x0 - MODULE / 2, r.x1 + MODULE / 2]) if (!ends.some(e => Math.abs(e - x) < EPS) && !(r.openEnds || []).some(e => Math.abs(e - x) < EPS)) fails.push(`run ${r.side} ${r.x0}..${r.x1}: no end step at x ${x}`);
  }
  // entrance access: the door stands on its own deck, and that deck reaches the street edge (checked above)
  let doors = 0;
  for (const d of decks) { if (!d.door) continue; doors++; const [x, z] = d.door; if (!(x >= d.x[0] - EPS && x <= d.x[1] + EPS && z >= Math.min(...d.z) - 0.06 && z <= Math.max(...d.z) + EPS)) fails.push(`${d.id}: door at ${x}, ${z} is off its deck`); }
  // materials: a piece that touches a brick building's deck is brick (no wooden walk around a brick building)
  for (const m of modules) for (const d of decks) if (d.brick && d.side === m.side && area([m.x - MODULE / 2 - 0.02, m.z - MODULE / 2, m.x + MODULE / 2 + 0.02, m.z + MODULE / 2], dr(d)) > 0.01 && !m.model.startsWith('brick-')) fails.push(`${m.model} at ${m.x} touches the brick deck of ${d.id}`);
  // open frontage stays open: surveyed lots, and the depot street between its curbs
  const open = [...plan.empty.map(e => ({ id: e.id, rect: e.rect })), ...plan.lines.filter(l => l.id === 'street:depot').map(l => ({ id: l.id, rect: [l.pts[0][0] - l.half, Math.min(...l.pts.map(p => p[1])), l.pts[0][0] + l.half, Math.max(...l.pts.map(p => p[1]))] }))];
  for (const s of surfaces) for (const o of open) if (area(s.rect, o.rect) > 0.01) fails.push(`${s.id} lies on ${o.id}, which must stay open`);
  return { fails, measured: { clearRoadwayM: +clear.toFixed(3), runs: runs.length, decks: decks.length, joiningModules: modules.filter(m => !m.end).length, steps: modules.filter(m => m.end).length, maxOverlapM2: +worst.toFixed(4), runGaps: gaps, doorsOnDecks: doors } };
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
