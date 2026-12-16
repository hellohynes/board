// The path a camera-followed train takes on layout D3 (the f11 frame run): in from past the east edge along rail:east and
// on along P3, the platform on the east line, to its buffer stop. One run with no reversal (round 8: the run ends on P3).
// Pure, so the check proves it in node.
import { SITE } from './plan.js';

export const STOP_SHORT = 3;                    // the train stops this far short of the buffer stop
export function trainPathD3(lines) {
  const L = id => { const l = lines.find(q => q.id === id); if (!l) throw new Error(`no line ${id}`); return l.pts; };
  const east = L('rail:east'), p3 = L('station:p3');
  const pts = [];
  const add = (line, k, p) => pts.push({ x: p[0], z: p[1], line, k });
  for (let k = east.length - 1; k >= 0; k--) add('rail:east', k, east[k]);                      // from past the east edge to the throat, where P3 begins
  for (let k = p3.length - 1; k >= 0; k--) { const q = p3[k], l = pts.at(-1); if (Math.hypot(q[0] - l.x, q[1] - l.z) > 1e-6) add('station:p3', k, q); }   // down P3 to its buffer stop
  const sAt = [0]; for (let k = 1; k < pts.length; k++) sAt.push(sAt[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].z - pts[k - 1].z));
  const first = pts.findIndex(p => p.x <= SITE.x1 + 12);                                          // the head starts 12 m past the east edge, as today's run does
  return { pts, sAt, s0: sAt[first], s1: sAt.at(-1) - STOP_SHORT };
}
