// The path a camera-followed train takes on layout D3 (the f11 frame run): in from past the east edge along rail:east,
// across the crossover in the throat, then south down P2 to its buffer stop. Pure, so the check proves it in node.
// There is no through route from the east line to P2 (the east line serves P3 and the goods road; P2 is reached from
// its own trunk or by the crossover from P3), so the camera path takes the crossover and turns back: it is a camera
// path, not a movement the release plan makes.
import { SITE } from './plan.js';

export const STOP_SHORT = 3;                    // the train stops this far short of the buffer stop
export function trainPathD3(lines) {
  const L = id => { const l = lines.find(q => q.id === id); if (!l) throw new Error(`no line ${id}`); return l.pts; };
  const east = L('rail:east'), cross = L('rail:crossover'), north = L('rail:north'), station = L('station:frontier');
  const pts = [];
  const add = (line, k, p) => pts.push({ x: p[0], z: p[1], line, k });
  for (let k = east.length - 1; k >= 0; k--) add('rail:east', k, east[k]);                      // from past the east edge to the throat
  for (let k = 1; k < cross.length; k++) add('rail:crossover', k, cross[k]);                    // the crossover, P3's points to P2's line
  const end = cross.at(-1), landed = north.reduce((b, p, k) => (Math.hypot(p[0] - end[0], p[1] - end[1]) < b.d ? { k, d: Math.hypot(p[0] - end[0], p[1] - end[1]) } : b), { k: 0, d: Infinity }).k;
  for (let k = landed; k >= 1; k--) add('rail:north', k, north[k]);                             // south along the trunk to the platform's end, from the point the crossover lands on
  for (let k = station.length - 1; k >= 0; k--) add('station:frontier', k, station[k]);         // down P2 to its buffer stop
  const sAt = [0]; for (let k = 1; k < pts.length; k++) sAt.push(sAt[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z));
  const first = pts.findIndex(p => p.x <= SITE.x1 + 12);                                          // the head starts 12 m past the east edge, as today's run does
  return { pts, sAt, s0: sAt[first], s1: sAt.at(-1) - STOP_SHORT };
}
