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

const near = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;
const MODULE = 1.5, STEP_OUT = 0.75;

// Boardwalks (walksOf in the frontier plan): per run, two full rows of 1.5 m modules end to end across the run, and a
// step at each end on the street edge (the inner row's line), the west one turned -90 degrees and the east one +90.
// Returns one message per broken thing; none means the walks are whole.
export function walkFailures(walks) {
  const fails = [], { runs = [], modules = [] } = walks || {};
  if (!runs.length) return ['no walk runs'];
  const straight = modules.filter(m => !m.end), steps = modules.filter(m => m.end);
  let counted = 0, countedSteps = 0;
  runs.forEach((r, k) => {
    const tag = `walk run ${k} (${r.side})`;
    if (!(r.n > 0) || !near(r.x1 - r.x0, r.n * MODULE)) { fails.push(`${tag}: ${r.n} modules do not span x ${r.x0} to ${r.x1}`); return; }
    const mine = straight.filter(m => m.side === r.side && m.x > r.x0 - 0.01 && m.x < r.x1 + 0.01);
    const zs = [...new Set(mine.map(m => Math.round(m.z * 100) / 100))].sort((a, b) => a - b);
    if (zs.length !== 2) { fails.push(`${tag}: ${zs.length} rows of walk, not 2`); return; }
    if (!near(zs[1] - zs[0], MODULE)) fails.push(`${tag}: rows ${zs[1] - zs[0]} m apart, not ${MODULE}`);
    for (const z of zs) {
      const xs = mine.filter(m => near(m.z, z)).map(m => m.x).sort((a, b) => a - b);
      if (xs.length !== r.n) fails.push(`${tag}: row at z ${z} has ${xs.length} modules, not ${r.n}`);
      for (let i = 0; i < r.n; i++) if (!near(xs[i] ?? NaN, r.x0 + STEP_OUT + i * MODULE)) { fails.push(`${tag}: row at z ${z} breaks at module ${i}`); break; }
    }
    counted += mine.length;
    // the step lines up with the row nearer the street: north walks sit at the larger z, south walks at the smaller
    const zIn = r.side === 'N' ? zs[1] : zs[0];
    for (const [name, x, rot] of [['west', r.x0 - STEP_OUT, -Math.PI / 2], ['east', r.x1 + STEP_OUT, Math.PI / 2]]) {
      const hit = steps.filter(m => m.side === r.side && near(m.x, x) && near(m.z, zIn));
      if (hit.length !== 1) fails.push(`${tag}: ${hit.length} ${name} end steps at x ${x}, z ${zIn}, not 1`);
      else if (!near(hit[0].rot, rot, 1e-6)) fails.push(`${tag}: ${name} step turned ${hit[0].rot}, not ${rot}`);
      else countedSteps++;
    }
  });
  if (counted !== straight.length) fails.push(`${straight.length - counted} walk modules belong to no run`);
  if (steps.length !== countedSteps && !fails.length) fails.push(`${steps.length - countedSteps} steps belong to no run end`);
  return fails;
}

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
