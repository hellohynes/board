// The Denver street plan on the real site: feeds denver.js the D3 plan's rails, reserved ground and the generator's water,
// then lays the chosen option (themes/denver.js: the seam, the turned grid, the square, the footbridge). Pure and
// browser-safe, so the page and a node check run the same code. It is the port of the site and layout code in
// themes/town/tools/town-denver.mjs (the drawing tool keeps its own copy for its scans; denver-site.test.mjs holds the two
// to the same slots).
import { CHANNELS } from '../terrain-gen.js';
import { buildTerminal } from './terminal.js';
import { shedWalls, releasePlan } from './release.js';
import { consistFrom } from './trunk-geom.js';
import { rectToWater } from './water-check.js';
import { accessCheck } from './streets.js';
import { D3, civicFor, goodsLane } from './layout-d3.js';
import { buildDenver, adjacency, RULE, lotsOf, vOf, footbridgeCandidates, footbridgeWay } from './denver.js';

export const SITE = { x0: -168, x1: 168, z0: -186, z1: 186 };

// ctx for buildDenver: the site, Main Street, the station's reserved ground, the rails and the water raster (1 m cells)
export function denverSite({ plan, terrain, capFile }) {
  const P = D3, X = P.X, ZB = P.zb, MAIN = ZB + 28, COL = X + 2.25;
  const hAt = (x, z, c) => {
    const a = Math.min(Math.max((x - terrain.x0) / terrain.cell, 0), terrain.W - 1.001), b = Math.min(Math.max((z - terrain.z0) / terrain.cell, 0), terrain.H - 1.001), i = Math.floor(a), j = Math.floor(b);
    const q = (jj, ii) => terrain.data[(jj * terrain.W + ii) * CHANNELS + c];
    return (1 - (b - j)) * ((1 - (a - i)) * q(j, i) + (a - i) * q(j, i + 1)) + (b - j) * ((1 - (a - i)) * q(j + 1, i) + (a - i) * q(j + 1, i + 1));
  };
  const riverLines = plan.lines.filter(l => l.kind === 'river'), river = riverLines.find(l => l.id === 'river:main').pts;
  const nearestRiver = (x, z) => { let best = null, bd = 1e9; for (const r of riverLines) for (const p of r.pts) { const d = (p[0] - x) ** 2 + (p[1] - z) ** 2; if (d < bd) { bd = d; best = r.id; } } return best; };
  const nx = SITE.x1 - SITE.x0 + 1, nz = SITE.z1 - SITE.z0 + 1, label = new Uint8Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const x = SITE.x0 + i, z = SITE.z0 + j; if (hAt(x, z, 1) > 0) label[j * nx + i] = nearestRiver(x, z) === 'river:main' ? 1 : 2; }
  const grid = { x0: SITE.x0, z0: SITE.z0, res: 1, nx, nz, label };
  const riverX = z => { let b = null, dd = 1e9; for (const p of river) { const d = Math.abs(p[1] - z); if (d < dd) { dd = d; b = p[0]; } } return b; };
  const wet = (x, z) => label[Math.round(z - SITE.z0) * nx + Math.round(x - SITE.x0)] > 0;
  const isWet = q => label[q] > 0, wetCells = [];
  for (let q = 0; q < label.length; q++) if (label[q]) wetCells.push([SITE.x0 + (q % nx), SITE.z0 + Math.floor(q / nx)]);
  let eastBank = -Infinity;
  for (let j = 0; j < nz; j++) { const z = SITE.z0 + j; if (z < -110 || z > 30) continue; for (let i = nx - 1; i >= 0; i--) if (label[j * nx + i] === 1 && SITE.x0 + i > 40) { eastBank = Math.max(eastBank, SITE.x0 + i + 0.5); break; } }

  // reserved ground: the station straight, the head, the goods shed, the sheds with their walls, the turntable
  const geo = buildTerminal(P), consist = consistFrom(capFile), cons = { train: consist, engine: consist.slice(0, 2), stock: consist.slice(2) }, release = releasePlan(geo, P, cons);
  const bbox = pts => [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])), Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))];
  const goods = [X + 16, ZB - 44, X + 24, ZB - 12], tt = release.turntable, ttR = tt.diameterM / 2;
  const shedBoxes = geo.sheds.map(s => bbox(shedWalls(s, 4, Math.min(26, s.len + 8)).outline));
  const reserve = [[X - 12, ZB - 50, X + 16, ZB], [X - 16, ZB, X + 20, ZB + 21], goods, ...shedBoxes, [tt.at[0] - ttR, tt.at[1] - ttR, tt.at[0] + ttR, tt.at[1] + ttR]];
  const forecourt = [X - 16, MAIN - RULE.mainHalf, X + 20, MAIN + RULE.mainHalf];
  const inMap = (x, z) => x >= SITE.x0 && x <= SITE.x1 && z >= SITE.z0 && z <= SITE.z1;
  const lines = plan.lines.filter(l => l.kind === 'rail').map(l => ({ id: l.id, pts: l.pts.filter((_, i) => i % 4 === 0 || i === l.pts.length - 1) }));
  const trackSegs = lines.flatMap(l => l.pts.slice(1).map((b, i) => [l.pts[i], b])).filter(([a, b]) => inMap(...a) || inMap(...b));
  const CIVIC = civicFor(P);
  const ctx = { site: SITE, main: MAIN, col: COL, forecourt, trackSegs, reserve, wet, wetCells, eastBank, riverX, center: CIVIC.center, civic: CIVIC.rect,
    waterNear: (x, z, h) => rectToWater([x, z, x, z], grid, isWet, h + 1) < h, rectToWater: (r, within) => rectToWater(r, grid, isWet, within) };
  return { ctx, P, X, ZB, MAIN, COL, goods, goodsDoor: [goods[2], (goods[1] + goods[3]) / 2], reserve, forecourt, wetCells, lines };
}

// the turned grid's offset is a/N of a pitch along u and b/N along v
const N = 6, pu = RULE.block[0] + RULE.street, pv = RULE.block[1] + RULE.street;
export const originFor = (angle, a, b) => { const t = angle * Math.PI / 180, u = [Math.cos(t), Math.sin(t)], v = vOf(u); return [u[0] * a * pu / N + v[0] * b * pv / N, u[1] * a * pu / N + v[1] * b * pv / N]; };
// the square straddles the boulevard or stands against its north or south side, 46 x 36 m; the boulevard's center is 2 m north of the cross street's
export function squareAt(seamZ, cx, where) { const bz = seamZ - (RULE.boulevardHalf - RULE.streetHalf), cz = where === 'on' ? bz : where === 'north' ? bz - RULE.boulevardHalf - 18 : bz + RULE.boulevardHalf + 18; return [cx - 23, cz - 18, cx + 23, cz + 18]; }

// The laid-out town for a theme's layout choice: streets, lanes, walks, the footbridge, the blocks that pass the access rule, wedge parks.
export function denverLayout(site, choice) {
  const { ctx, P, MAIN, COL, forecourt, goodsDoor } = site, civic = squareAt(choice.seamZ, choice.squareX, choice.squareOn);
  const opts = { seamZ: choice.seamZ, angle: choice.angle, origin: originFor(choice.angle, ...choice.offset), footbridgeZ: choice.footbridgeZ };
  const b = buildDenver(ctx, { ...opts, square: civic }), c = [(civic[0] + civic[2]) / 2, (civic[1] + civic[3]) / 2], extra = [];
  const gl = goodsLane(P, forecourt, RULE.mainHalf); if (gl) extra.push(gl);
  const anchor = COL - RULE.block[0] / 2, pitchA = RULE.block[0] + RULE.street;
  extra.push({ id: 'freight road', kind: 'freight', half: 3, pts: [goodsDoor, [anchor + pitchA - RULE.street / 2, goodsDoor[1]]] });
  if (b.seam && civic[1] < b.seam.z && civic[3] > b.seam.z) extra.push({ id: 'square walks', kind: 'walk', pts: [[civic[0] - RULE.boulevardHalf - 1, c[1]], c, [civic[2] + RULE.boulevardHalf + 1, c[1]]] });
  else extra.push({ id: 'square walks', kind: 'walk', pts: [c, [c[0], b.seam.z]] });
  const foot = footbridgeCandidates(ctx, b.ways), bridge = opts.footbridgeZ === undefined ? null : foot.find(f => f.z === opts.footbridgeZ && f.ok) || null;
  if (opts.footbridgeZ !== undefined && !bridge) throw new Error(`no footbridge fits on z ${opts.footbridgeZ}`);
  if (bridge) extra.push(footbridgeWay(bridge));
  const ways = [...b.ways.filter(w => w.kind !== 'lane'), ...extra, ...b.ways.filter(w => w.kind === 'lane')];
  // a block stands only when every one of its twelve lots has a street in front that walks to the square and takes a delivery
  const pre = accessCheck(ways, { entrances: b.slots.flatMap(s => lotsOf(s).map(l => ({ id: `${s.key}#${l.i}`, at: l.front }))), square: c, freight: goodsDoor });
  for (const s of [...b.slots]) { const bad = pre.rows.filter(r => r.id.startsWith(`${s.key}#`) && !r.ok); if (bad.length) { s.why = `access: ${bad[0].why}`; b.slots.splice(b.slots.indexOf(s), 1); b.rejected.push(s); } }
  adjacency(b.slots);
  return { ...b, ways, civic, center: c, access: pre, foot, bridge, main: MAIN };
}
