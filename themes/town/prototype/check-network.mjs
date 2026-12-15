// Network geometry checks, no browser: for every region of the sample data,
// - no road, trail or track follows a grid axis (heading within 2 degrees of x or z) for more than 3 tiles (9 m);
// - no route enters another town's drawn ground (beyond its own street ends);
// - a road running beside a rail keeps its bed clear of the rail's (centerlines at least 3.25 m apart where the
//   two run within 30 degrees of each other; a level crossing is allowed);
// - each line crosses each river at most once, and lists which crossing each line uses.
// Exit status is non-zero when a condition fails that is not in the known list (check-verdict.mjs); the known ones
// (the sample's regions fail them today) are printed as known failures. --strict makes every false condition fail.
// Usage: node check-network.mjs [out.json] [--strict]
import { readFileSync, writeFileSync } from 'node:fs';
import { layoutBoard, streetEnds, TILE_M } from '../../../town/engine/region.js';
import { regionNetwork, platRect } from '../../../town/engine/terrain-gen.js';
import { judge, reportJudgement, networkPass, KNOWN_NETWORK } from './check-verdict.mjs';
const args = process.argv.slice(2), strict = args.includes('--strict'), outFile = args.find(a => !a.startsWith('--'));
const root = new URL('../../../town/', import.meta.url);
const snap = JSON.parse(readFileSync(new URL('data/sample.json', root), 'utf8'));
const board = layoutBoard(snap), out = { regions: {}, pass: true };
const DEG = Math.PI / 180;
for (const L of board.regions) {
  const net = regionNetwork(L), roads = net.lines.filter(l => ['trail', 'road', 'track'].includes(l.kind)), rails = net.lines.filter(l => l.kind === 'rail');
  const r = { maxAxisRunM: 0, worst: null, streetMaxAxisRunM: 0, platIntrusions: 0, intruders: {}, railRoadMinM: Infinity, multiCross: [], crossings: [] };
  const ends = L.all.flatMap(t => streetEnds(t)).map(([u, v]) => [u * TILE_M, v * TILE_M]), rects = L.all.map(t => platRect(t).map(v => v * TILE_M));
  // A road through a town runs as its street there: points on a street are the street's, not the road's.
  const streetPts = net.lines.filter(l => l.kind === 'street').flatMap(l => l.pts), onStreet = (x, z) => streetPts.some(q => Math.hypot(x - q[0], z - q[1]) < 3);
  const axisRun = (l, skip = () => false) => { let run = 0, best = 0; for (let i = 1; i < l.pts.length; i++) { const [a, b] = [l.pts[i - 1], l.pts[i]], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 1e-6) continue; if (skip(...b)) { run = 0; continue; } const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), off = Math.abs(((ang % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)), dev = Math.min(off, Math.PI / 2 - off); run = dev < 2 * DEG ? run + len : 0; if (run > best) { best = run; axisRun.at = b.map(v => +v.toFixed(1)); } } return best; };
  for (const l of roads) { const m = axisRun(l, onStreet); if (m > r.maxAxisRunM) { r.maxAxisRunM = +m.toFixed(2); r.worst = l.id + ' at ' + axisRun.at; } }
  for (const l of net.lines.filter(l => l.kind === 'street')) r.streetMaxAxisRunM = Math.max(r.streetMaxAxisRunM, +axisRun(l).toFixed(2));
  for (const l of [...roads, ...rails.filter(l => !l.id.startsWith('siding'))]) for (const [x, z] of l.pts) {
    if (ends.some(e => Math.hypot(x - e[0], z - e[1]) < 20) || onStreet(x, z)) continue;
    if (rects.some(q => x > q[0] && x < q[2] && z > q[1] && z < q[3])) { r.platIntrusions++; r.intruders[l.id] = (r.intruders[l.id] || 0) + 1; }
  }
  const head = (l, i) => { const a = l.pts[Math.max(0, i - 2)], b = l.pts[Math.min(l.pts.length - 1, i + 2)]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };
  const railPts = rails.flatMap(l => l.pts.map((p, i) => [p[0], p[1], head(l, i)]));
  for (const l of roads) l.pts.forEach(([x, z], i) => {
    if (ends.some(e => Math.hypot(x - e[0], z - e[1]) < 12)) return;
    const h = head(l, i);
    for (const q of railPts) { const d = Math.hypot(x - q[0], z - q[1]); if (d >= r.railRoadMinM) continue; const dh = Math.abs(((h - q[2]) % Math.PI + Math.PI) % Math.PI); if (Math.min(dh, Math.PI - dh) < 30 * DEG) { r.railRoadMinM = d; r.railRoadAt = [l.id, x.toFixed(1), z.toFixed(1)]; } }
  });
  r.railRoadMinM = +r.railRoadMinM.toFixed(2);
  for (const c of net.crossings) r.crossings.push({ id: c.id, kind: c.kind, river: c.river, on: c.on, at: c.at.map(v => +v.toFixed(1)) });
  const count = new Map(); for (const c of net.crossings) for (const id of c.on) { const k = id + '|' + c.river; count.set(k, (count.get(k) || 0) + 1); }
  r.multiCross = [...count].filter(([, n]) => n > 1).map(([k]) => k);
  r.pass = networkPass(r); // one flag per condition: out.regions.<region>.pass.<condition>
  out.regions[L.region] = r;
}
const judged = judge(out, KNOWN_NETWORK, { strict });
out.pass = judged.ok; out.failed = judged.fresh; out.knownFailures = judged.known;
for (const [k, r] of Object.entries(out.regions)) console.log(k, JSON.stringify({ pass: Object.values(r.pass).every(Boolean), failedConditions: Object.entries(r.pass).filter(([, ok]) => !ok).map(([c]) => c), maxAxisRunM: r.maxAxisRunM, worst: r.worst, streetMaxAxisRunM: r.streetMaxAxisRunM, platIntrusions: r.platIntrusions, intruders: r.intruders, railRoadMinM: r.railRoadMinM, railRoadAt: r.railRoadAt, crossings: r.crossings.map(c => `${c.kind}:${c.on.join('+')}@${c.river}`) }));
console.log(reportJudgement('network', judged));
if (outFile) writeFileSync(outFile, JSON.stringify(out, null, 1));
process.exitCode = judged.ok ? 0 : 1;
