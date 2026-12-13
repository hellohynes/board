// Drawing. Everything is drawn at 1 art pixel into an offscreen buffer, then copied to the screen
// at a whole-number scale with smoothing off, so pixels stay square. Gray boxes stand in for missing art;
// the foundry is the one real sprite.
import { toScreen, depthSort } from './iso.js';
import { INSTITUTIONS, BANDS, blockStartU, U0 } from './plat.js';
import { storeysFor, hasRail, crossStart, TRACK_V, countsClosed } from './sim.js';
import { townShapes, paintTerrain } from './terrain.js';

// Snapped terrain ramps, set once the palette is loaded (see main.js).
let terrain = null;
export const setTerrain = t => { terrain = t; };

export const C = {
  forest: '#1e4043', forest2: '#2e5754', lot: '#81a36a', lot2: '#a6b18a', street: '#ae936e', road: '#907443',
  boardwalk: '#96664e', boardwalk2: '#73514a', river: '#416582', river2: '#5b88a0', ballast: '#706e83', rail: '#3b384b', tie: '#634e40',
  platform: '#bb845d', civic: '#c7bc90', mine: '#84876a',
  top: '#c2c3bc', left: '#9293a0', right: '#706e83', edge: '#3b384b',
  instTop: '#e4e0cb', instLeft: '#9890a5', instRight: '#776b88',
  timber: '#d5a57c', timber2: '#bb845d', window: '#544044', door: '#2e5754',
  vermilion: '#fa4b15', amber: '#ffcf05', turquoise: '#12dcce', lamp: '#e2b77f',
  chief: '#30485e', lead: '#834552', worker: '#907443', runner: '#e4e0cb', porter: '#73514a', townsfolk: '#5b5072', brass: '#bd964f', ink: '#221e34',
  bunting: ['#cf7662', '#f8e5bc', '#5b88a0'], weeds: '#5a8b63', garden: '#42735d', flower: '#cf7662', fence: '#634e40', stake: '#e9c99a', string: '#f8e5bc',
  crate: '#bb845d', crateEdge: '#73514a', wagon: '#96664e', wheel: '#392e37', loco: '#3b384b', mail: '#834552', passenger: '#30485e', freight: '#634e40',
  smoke: '#bfbac0', dust: '#d5a57c', paper: '#f8e5bc',
};
const STOREY = 30;

// ---- pixel-exact primitives
function diamondRows(ctx, cx, top, w, h, color) { // a 2:1 diamond, w x h px, top vertex at (cx, top)
  ctx.fillStyle = color;
  const half = h / 2;
  for (let r = 0; r < h; r++) {
    const ww = (r < half ? r + 1 : h - r) * (w / half);
    ctx.fillRect(Math.round(cx - ww / 2), top + r, Math.round(ww), 1);
  }
}

// A box of fu x fv tiles and h px, as its own canvas with the bottom vertex of its footprint as anchor.
const spriteCache = new Map();
function boxSprite(fu, fv, h, faces, opts = {}) {
  const key = JSON.stringify([fu, fv, h, faces, opts]);
  if (spriteCache.has(key)) return spriteCache.get(key);
  const W = Math.round(32 * (fu + fv)), H = Math.round(16 * (fu + fv) + h) + 1;
  const cv = new OffscreenCanvas(W, H), g = cv.getContext('2d');
  const bx = 32 * fu, by = H - 1, tx = 32 * fv, ty = by - 16 * (fu + fv);
  for (let x = 0; x < W; x++) {
    const xc = x + 0.5;
    const low = xc < bx ? by - (bx - xc) / 2 : by - (xc - bx) / 2;
    const up = xc < tx ? (by - 16 * fu) - xc / 2 : ty + (xc - tx) / 2;
    const L = Math.round(low), U = Math.round(up);
    g.fillStyle = faces.top; g.fillRect(x, U - h, 1, L - U);
    g.fillStyle = xc < bx ? faces.left : faces.right; g.fillRect(x, L - h, 1, h);
    g.fillStyle = faces.edge || C.edge; g.fillRect(x, U - h, 1, 1);
    if (opts.studs && x % 6 === 0) { g.fillStyle = opts.studs; g.fillRect(x, L - h, 1, h); }
    if (opts.windows && h >= 20) {
      const storeys = Math.floor(h / STOREY);
      for (let s = 0; s < storeys; s++) {
        const rel = xc < bx ? bx - xc : xc - bx;
        if (rel % 16 > 6 && rel % 16 < 10 && rel > 8 && rel < (xc < bx ? bx : W - bx) - 6) { g.fillStyle = C.window; g.fillRect(x, L - s * STOREY - 22, 1, 6); }
      }
    }
    if (opts.door && xc < bx && Math.abs(xc - bx / 2) < 3) { g.fillStyle = C.door; g.fillRect(x, L - 27, 1, 27); }
  }
  g.fillStyle = faces.edge || C.edge; g.fillRect(Math.round(bx), by - 16 * 0 - h - 1, 1, h + 1);
  const s = { cv, ax: Math.round(bx), ay: by };
  spriteCache.set(key, s);
  return s;
}

// ---- ground
const hashTile = (u, v) => { let h = Math.imul(Math.floor(u) * 73856093 ^ Math.floor(v) * 19349663, 0x9e3779b1); return (h ^ (h >>> 15)) >>> 0; };
function bandColor(u, v, T) {
  if (v < -4 || v >= 27 + 4) return C.forest;
  if (u < 0 || u >= T.layout.uEnd + 2) return hashTile(u, v) % 3 ? C.forest : C.forest2;
  if (v >= 24 && v < 27) return C.lot2; // the river itself is a terrain shape (terrain.js)
  if (v >= 23 && v < 24) return hasRail(T.layout.stage) ? C.ballast : C.lot2;
  if (v >= 22 && v < 23) return hasRail(T.layout.stage) && u >= U0 && u < U0 + 6 ? C.platform : C.lot2;
  if (u < U0 && v >= 2 && v < 10) return C.mine;
  const k = Math.floor((u - 6) / 10), s = crossStart(k);
  if (k >= 0 && u >= s && u < s + 2 && v >= 2 && v < 23) return C.street;
  if (v >= 11 && v < 13) return C.road;
  if ((v >= 10 && v < 11) || (v >= 13 && v < 14)) return (Math.floor(u * 2) % 2) ? C.boardwalk : C.boardwalk2;
  if (v >= 4 && v < 6) return C.street;
  if (v >= 18 && v < 20) return C.civic;
  if (v < 2) return hashTile(u, v) % 3 ? C.forest2 : C.forest;
  return C.lot;
}

export function worldBounds(T) {
  const uA = -6, uB = T.layout.uEnd + 6, vA = -4, vB = 31;
  return { x0: 32 * (uA - vB), x1: 32 * (uB - vA), y0: 16 * (uA + vA) - 140, y1: 16 * (uB + vB) };
}

function groundCache(T) {
  const key = `${T.layout.uEnd}|${T.layout.stage}`;
  if (T.ground && T.ground.key === key) return T.ground;
  const b = worldBounds(T);
  const cv = new OffscreenCanvas(b.x1 - b.x0, b.y1 - b.y0), g = cv.getContext('2d');
  g.fillStyle = C.forest; g.fillRect(0, 0, cv.width, cv.height);
  for (let v = -4; v < 31; v++) for (let u = -6; u < T.layout.uEnd + 6; u++) {
    const [x, y] = toScreen(u, v);
    diamondRows(g, x - b.x0, y - b.y0, 64, 32, bandColor(u + 0.5, v + 0.5, T));
  }
  if (terrain) {
    const img = g.getImageData(0, 0, cv.width, cv.height);
    T.terrainStats = paintTerrain(img, b.x0, b.y0, townShapes(T.layout, T.id), terrain.ramps);
    g.putImageData(img, 0, 0);
  }
  if (hasRail(T.layout.stage)) { // two rails and ties along the track
    for (let u = -6; u < T.layout.uEnd + 6; u += 0.5) {
      const [x, y] = toScreen(u, TRACK_V); g.fillStyle = C.tie; g.fillRect(x - b.x0 - 3, y - b.y0 - 1, 6, 2);
    }
    for (let u = -6; u < T.layout.uEnd + 6; u += 1 / 32) for (const dv of [-0.18, 0.18]) {
      const [x, y] = toScreen(u, TRACK_V + dv); g.fillStyle = C.rail; g.fillRect(x - b.x0, y - b.y0, 1, 1);
    }
  }
  T.ground = { key, cv, b };
  return T.ground;
}

// ---- foundry art
export async function loadFoundry(base = './assets/foundry/') {
  const placement = await fetch(base + 'placement.json').then(r => r.json());
  const want = ['packed-earth.png', 'ground-shadow.png', 'foundry.png', 'window-lights.png'];
  const [earth, shadow, body, lights] = await Promise.all(want.map(n => fetch(base + n).then(r => r.blob()).then(b => createImageBitmap(b))));
  const compose = lit => {
    const cv = new OffscreenCanvas(placement.canvasPx[0], placement.canvasPx[1]), g = cv.getContext('2d');
    g.drawImage(earth, 0, 0); g.drawImage(shadow, 0, 0); g.drawImage(body, 0, 0);
    if (lit) g.drawImage(lights, 0, 0);
    else { // idle: the furnace core and every amber cue go dark (amber means work is happening)
      const d = g.getImageData(0, 0, cv.width, cv.height), px = d.data;
      for (let i = 0; i < px.length; i += 4) if (px[i + 3] && px[i] === 0xff && px[i + 1] === 0xcf && px[i + 2] === 0x05) { px[i] = 0x54; px[i + 1] = 0x40; px[i + 2] = 0x44; }
      g.putImageData(d, 0, 0);
    }
    return cv;
  };
  return { placement, active: compose(true), idle: compose(false) };
}

// ---- figures (23 px tall, feet at the anchor)
function drawFigure(g, x, y, m, t) {
  const role = m.role;
  const coat = C[role] || C.townsfolk;
  const sit = m.anim === 'stuck';
  const bob = m.path && !sit ? (Math.floor(t * 8) % 2) : 0;
  const hgt = sit ? 16 : 23;
  const top = y - hgt + bob;
  g.fillStyle = 'rgba(34,30,52,0.35)'; g.fillRect(x - 4, y - 1, 9, 2); // ground shadow
  if (m.slumped) g.globalAlpha = 0.75;
  // legs
  g.fillStyle = C.ink; if (!sit) { const s = m.path ? (Math.floor(t * 8) % 2) : 0; g.fillRect(x - 2 - s, y - 7, 2, 7); g.fillRect(x + 1 + s, y - 7, 2, 7); }
  else { g.fillStyle = C.crate; g.fillRect(x - 4, y - 5, 9, 5); g.fillStyle = C.ink; }
  // body
  g.fillStyle = coat; g.fillRect(x - 3, top + 6, 7, sit ? 8 : 11);
  // head: brass faceplate, one turquoise eye on the facing side (agents only)
  g.fillStyle = C.brass; g.fillRect(x - 2, top, 5, 6);
  const agent = role === 'chief' || role === 'lead' || role === 'worker';
  if (agent) { g.fillStyle = C.turquoise; const ex = m.dir === 'u-' || m.dir === 'v-' ? x - 1 : x + 1; g.fillRect(ex, top + 2, 1, 1); }
  if (role === 'chief') { g.fillStyle = C.ink; g.fillRect(x - 3, top - 2, 7, 2); } // hat
  if (role === 'porter' || m.carry) { g.fillStyle = C.crate; g.fillRect(x - 4, top + 4, 8, 5); g.fillStyle = C.crateEdge; g.fillRect(x - 4, top + 4, 8, 1); }
  if (m.anim === 'waiting') { // a waiting lead holds a telegram with a vermilion seal
    g.fillStyle = C.paper; g.fillRect(x + 4, top + 9, 5, 4); g.fillStyle = C.vermilion; g.fillRect(x + 6, top + 11, 2, 2);
  }
  if (sit && Math.floor(t) % 2 === 0) { g.fillStyle = coat; g.fillRect(x + 4, top - 3, 2, 8); } // raised hand, every other second
  if (m.anim === 'working' && Math.floor(t * 3) % 2 === 0) { g.fillStyle = C.ink; g.fillRect(x + 4, top + 5, 3, 2); } // hammer swing
  g.globalAlpha = 1;
}

// ---- lots
function lotScreen(u0, u1, v0, v1) {
  const B = toScreen(u1, v1), L = toScreen(u0, v1), R = toScreen(u1, v0), Tp = toScreen(u0, v0);
  return { B, L, R, Tp, sx0: L[0], sx1: R[0], sy1: B[1], sy0: Tp[1] };
}

function buildingLook(e, T, world) {
  if (e.state === 'proposed') return 'staked';
  if (e.state === 'closed' && !e.everShipped) return 'garden';
  if (e.state === 'shipped' || e.state === 'closed') return 'finished';
  return 'construction';
}

export function drawTown(g, T, world, cam, foundry, opts = {}) {
  const t = world.t;
  const gr = groundCache(T);
  g.imageSmoothingEnabled = false;
  g.drawImage(gr.cv, gr.b.x0 - cam.x, gr.b.y0 - cam.y);
  const ox = -cam.x, oy = -cam.y;
  const items = [];
  const stage = T.layout.stage;
  const runningRuns = world.snap.runs.filter(r => r.status === 'running');
  const townRunning = runningRuns.some(r => T.layout.byId.has(r.effortId));

  // institutions that exist at this stage
  const order = ['camp', 'railroad-town', 'city'];
  for (const inst of INSTITUTIONS) {
    if (order.indexOf(inst.stage) > order.indexOf(stage)) continue;
    const [u0, u1] = inst.u, [v0, v1] = inst.v;
    const s = lotScreen(u0, u1, v0, v1);
    if (inst.id === 'foundry' && foundry) {
      const img = townRunning ? foundry.active : foundry.idle;
      const ax = s.B[0] - foundry.placement.anchorPx[0], ay = s.B[1] - foundry.placement.anchorPx[1];
      items.push({ id: inst.id, u0, u1, v0, v1, sx0: ax, sy0: ay, sx1: ax + img.width, sy1: ay + img.height, draw: () => {
        g.drawImage(img, ax + ox, ay + oy);
        if (townRunning) smoke(g, ax + ox + foundry.placement.smokeEmitterPx[0], ay + oy + foundry.placement.smokeEmitterPx[1], t);
      } });
      continue;
    }
    if (inst.id === 'mine-head') { items.push(boxItem(`inst:${inst.id}`, u0 + 1, u1 - 1, v0 + 1, v1 - 1, 40, { top: C.instTop, left: C.timber2, right: C.boardwalk2 }, { studs: C.boardwalk2 }, g, ox, oy)); continue; }
    if (inst.id === 'bandstand') {
      const play = T.fx.some(f => f.kind === 'band');
      items.push(boxItem(`inst:${inst.id}`, u0 + 0.2, u1 - 0.2, v0 + 0.2, v1 - 0.2, 14, { top: '#cf7662', left: C.instLeft, right: C.instRight }, {}, g, ox, oy, () => {
        if (!play) return;
        const [x, y] = toScreen((u0 + u1) / 2, (v0 + v1) / 2);
        for (let i = 0; i < 3; i++) { const p = (t * 1.5 + i / 3) % 1; g.fillStyle = C.ink; g.fillRect(x + ox - 6 + i * 6, y + oy - 30 - p * 14, 2, 3); }
      }));
      continue;
    }
    const h = { 'town-hall': 52, courthouse: 46, 'land-office': 30, 'telegraph-office': 30, depot: 34, 'water-tower': 64, 'freight-shed': 32 }[inst.id] || 30;
    items.push(boxItem(`inst:${inst.id}`, u0 + 0.1, u1 - 0.1, v0 + 0.1, v1 - 0.5, h, { top: C.instTop, left: C.instLeft, right: C.instRight }, { windows: true, door: true }, g, ox, oy, () => {
      if (inst.id === 'telegraph-office' || (inst.id === 'courthouse' && !hasRail(stage))) {
        if (T.fx.some(f => f.kind === 'telegraph')) { const [x, y] = toScreen(u1, v0); if (Math.floor(t * 10) % 2) { g.fillStyle = C.amber; g.fillRect(x + ox - 4, y + oy - h - 6, 3, 3); } }
      }
    }));
  }

  // effort lots
  for (const e of T.layout.efforts) {
    const lot = T.layout.lots.get(e.id); if (!lot) continue;
    const look = buildingLook(e, T, world);
    const [u0, u1] = lot.u, [v0, v1] = lot.v;
    const bu0 = u0 + 0.15, bu1 = u1 - 0.15, bv0 = v0 + 0.15, bv1 = v1 - 0.75; // a yard on the viewer side for figures and crates
    const delivered = world.delivered(T, e);
    const storeys = storeysFor(delivered, stage);
    const flash = T.fx.find(f => f.kind === 'state' && f.effortId === e.id);
    const after = () => {
      lotDecor(g, e, lot, T, world, ox, oy, t, look);
      if (flash && Math.floor((t - flash.t0) * 6) % 2 === 0) { const [x, y] = toScreen((u0 + u1) / 2, v1 - 0.4); g.fillStyle = C.lamp; g.fillRect(x + ox - 1, y + oy - 4, 3, 3); }
      if (opts.hover === e.id) outlineLot(g, lot, ox, oy);
    };
    if (look === 'staked' || look === 'garden') {
      const s = lotScreen(u0, u1, v0, v1);
      items.push({ id: e.id, u0, u1, v0, v1, sx0: s.sx0, sy0: s.sy0 - 12, sx1: s.sx1, sy1: s.sy1, draw: after });
      continue;
    }
    const faces = look === 'finished' ? { top: C.top, left: C.left, right: C.right }
      : e.state === 'stale' ? { top: C.lot2, left: C.timber2, right: C.boardwalk2 }
      : { top: C.timber, left: C.timber, right: C.timber2 };
    const h = look === 'finished' ? storeys * STOREY : Math.max(10, storeys * STOREY - 6);
    const door = lot.side === 'far';
    items.push(boxItem(e.id, bu0, bu1, bv0, bv1, h, faces, look === 'finished' ? { windows: true, door } : { studs: C.boardwalk2 }, g, ox, oy, after));
  }

  // movers
  for (const m of T.movers.values()) {
    if (m.hidden) continue;
    const [x, y] = toScreen(m.u, m.v);
    if (m.kind === 'wagon') {
      const w = 0.45;
      items.push({ id: m.id, u0: m.u - w, u1: m.u + w, v0: m.v - 0.25, v1: m.v + 0.25, sx0: x - 22, sy0: y - 22, sx1: x + 22, sy1: y + 4, draw: () => drawWagon(g, x + ox, y + oy, m) });
    } else {
      items.push({ id: m.id, u0: m.u - 0.125, u1: m.u + 0.125, v0: m.v - 0.125, v1: m.v + 0.125, sx0: x - 6, sy0: y - 24, sx1: x + 10, sy1: y + 1, draw: () => drawFigure(g, x + ox, y + oy, m, t) });
    }
  }
  // train
  if (T.train) for (const car of T.train.cars) {
    const uHead = T.train.head - car.front, uTail = uHead - car.len;
    if (uHead < -7 || uTail > T.layout.uEnd + 7) continue;
    const hh = car.kind === 'loco' ? 26 : 20;
    const faces = { top: C.ballast, left: C[car.kind] || C.loco, right: C.rail };
    const it = boxItem(`${T.train.id}:${car.front}`, uTail, uHead, TRACK_V - 0.3, TRACK_V + 0.3, hh, faces, {}, g, ox, oy, car.kind === 'loco' ? () => { const [x, y] = toScreen(uHead - 0.6, TRACK_V - 0.3); smoke(g, x + ox, y + oy - hh - 4, t); } : null);
    items.push(it);
  }
  for (const it of depthSort(items)) it.draw();

  // fx on top
  for (const f of T.fx) {
    if (f.kind === 'dust') { const [x, y] = toScreen(f.u, f.v); const p = (t - f.t0) / f.life; g.fillStyle = C.dust; for (let i = 0; i < 5; i++) g.fillRect(Math.round(x + ox + Math.cos(i * 1.3) * p * 14), Math.round(y + oy - 2 - p * 6 + Math.sin(i) * 3), 2, 2); }
  }
}

function boxItem(id, u0, u1, v0, v1, h, faces, opts, g, ox, oy, after) {
  const s = lotScreen(u0, u1, v0, v1);
  const spr = boxSprite(+(u1 - u0).toFixed(3), +(v1 - v0).toFixed(3), h, faces, opts);
  return { id, u0, u1, v0, v1, sx0: s.sx0, sy0: s.sy0 - h, sx1: s.sx1, sy1: s.sy1, draw: () => { g.drawImage(spr.cv, s.B[0] - spr.ax + ox, s.B[1] - spr.ay + oy); if (after) after(); } };
}

function smoke(g, x, y, t) {
  g.fillStyle = C.smoke;
  for (let i = 0; i < 4; i++) { const p = (t * 0.6 + i / 4) % 1; g.globalAlpha = 1 - p; g.fillRect(Math.round(x + p * 10), Math.round(y - p * 22), 3 + Math.round(p * 3), 3); }
  g.globalAlpha = 1;
}

function drawWagon(g, x, y, m) {
  g.fillStyle = 'rgba(34,30,52,0.35)'; g.fillRect(x - 14, y - 2, 28, 4);
  g.fillStyle = C.wagon; g.fillRect(x - 14, y - 14, 28, 9);
  g.fillStyle = C.wheel; g.fillRect(x - 11, y - 6, 5, 5); g.fillRect(x + 6, y - 6, 5, 5);
  if (!m.dropped) { g.fillStyle = C.crate; g.fillRect(x - 6, y - 21, 10, 8); g.fillStyle = C.crateEdge; g.fillRect(x - 6, y - 21, 10, 1); }
}

function outlineLot(g, lot, ox, oy) {
  const [u0, u1] = lot.u, [v0, v1] = lot.v;
  g.fillStyle = C.lamp;
  for (let s = 0; s <= 1; s += 1 / 64) for (const [a, b] of [[[u0, v0], [u1, v0]], [[u1, v0], [u1, v1]], [[u1, v1], [u0, v1]], [[u0, v1], [u0, v0]]]) {
    const [x, y] = toScreen(a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s); g.fillRect(x + ox, y + oy, 1, 1);
  }
}

// Overlays that carry state: stakes, garden, weeds, gate, bunting, needs-you flag, site lamp, crates.
function lotDecor(g, e, lot, T, world, ox, oy, t, look) {
  const [u0, u1] = lot.u, [v0, v1] = lot.v;
  const P = (u, v) => { const [x, y] = toScreen(u, v); return [x + ox, y + oy]; };
  if (look === 'staked') {
    for (const [u, v] of [[u0 + 0.3, v0 + 0.3], [u1 - 0.3, v0 + 0.3], [u1 - 0.3, v1 - 0.3], [u0 + 0.3, v1 - 0.3]]) { const [x, y] = P(u, v); g.fillStyle = C.stake; g.fillRect(x, y - 7, 1, 7); }
    for (let s = 0; s <= 1; s += 1 / 48) for (const [a, b] of [[[u0 + 0.3, v0 + 0.3], [u1 - 0.3, v0 + 0.3]], [[u1 - 0.3, v0 + 0.3], [u1 - 0.3, v1 - 0.3]], [[u1 - 0.3, v1 - 0.3], [u0 + 0.3, v1 - 0.3]], [[u0 + 0.3, v1 - 0.3], [u0 + 0.3, v0 + 0.3]]]) {
      const [x, y] = P(a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s); g.fillStyle = C.string; g.fillRect(x, y - 5, 1, 1);
    }
    return;
  }
  if (look === 'garden') {
    for (let i = 0; i < 10; i++) { const [x, y] = P(u0 + 0.4 + ((i * 0.37) % 1) * (u1 - u0 - 0.8), v0 + 0.4 + ((i * 0.61) % 1) * 1.2); g.fillStyle = C.garden; g.fillRect(x - 2, y - 4, 5, 4); g.fillStyle = C.flower; g.fillRect(x, y - 5, 1, 1); }
    for (let s = 0; s <= 1; s += 1 / 24) { const [x, y] = P(u0 + 0.1 + (u1 - u0 - 0.2) * s, v1 - 0.1); g.fillStyle = C.fence; g.fillRect(x, y - 5, 1, 5); }
    return;
  }
  if (e.state === 'stale') for (let i = 0; i < 6; i++) { const [x, y] = P(u0 + 0.3 + i * (u1 - u0 - 0.6) / 5, v1 - 0.25); g.fillStyle = C.weeds; g.fillRect(x - 1, y - 4, 1, 4); g.fillRect(x + 1, y - 3, 1, 3); }
  if (e.state === 'paused') { // a shut gate across the yard
    const [x0, y0] = P(u0 + 0.2, v1 - 0.1), [x1, y1] = P(u1 - 0.2, v1 - 0.1);
    g.fillStyle = C.fence; for (let x = x0; x <= x1; x++) { const y = Math.round(y0 + (y1 - y0) * (x - x0) / Math.max(1, x1 - x0)); g.fillRect(x, y - 8, 1, 1); g.fillRect(x, y - 4, 1, 1); if ((x - x0) % 6 === 0) g.fillRect(x, y - 9, 1, 9); }
  }
  if (look === 'finished' && (e.state === 'shipped')) { // bunting along the front eave, in paint colors
    const storeys = storeysFor(world.delivered(T, e), T.layout.stage);
    for (let s = 0; s <= 1; s += 1 / 20) { const [x, y] = P(u0 + 0.15 + (u1 - u0 - 0.3) * s, v1 - 0.75); g.fillStyle = C.bunting[Math.floor(s * 20) % 3]; g.fillRect(x, y - storeys * STOREY + 2 + (Math.floor(s * 20) % 2), 2, 2); }
  }
  if (e.state === 'needs-you') { // attention flag with a vermilion tip
    const [x, y] = P(u1 - 0.3, v1 - 0.3); g.fillStyle = C.ink; g.fillRect(x, y - 22, 1, 22); g.fillStyle = C.paper; g.fillRect(x + 1, y - 22, 6, 4); g.fillStyle = C.vermilion; g.fillRect(x + 7, y - 22, 2, 4);
  }
  const working = world.snap.runs.some(r => r.effortId === e.id && r.status === 'running');
  if (look === 'construction' && working) { const [x, y] = P(u0 + 0.25, v1 - 0.2); g.fillStyle = C.ink; g.fillRect(x, y - 12, 1, 12); g.fillStyle = C.amber; g.fillRect(x - 1, y - 14, 3, 2); }
  const crates = world.cratesShown(T, e);
  for (let i = 0; i < crates; i++) { const [x, y] = P(u1 - 0.35 - i * 0.28, v1 - 0.2); g.fillStyle = C.crate; g.fillRect(x - 3, y - 6, 6, 6); g.fillStyle = C.crateEdge; g.fillRect(x - 3, y - 6, 6, 1); }
}

// Pick: which lot, institution or figure is under a world pixel.
export function pick(T, world, wx, wy) {
  let best = null;
  for (const m of T.movers.values()) { if (m.hidden) continue; const [x, y] = toScreen(m.u, m.v); if (wx >= x - 5 && wx <= x + 5 && wy >= y - 24 && wy <= y) best = { kind: 'figure', m }; }
  if (best) return best;
  const a = wx / 32;
  // the point is on the ground plane, or up a wall: walk down the column to the first lot whose box covers it
  for (let lift = 0; lift <= 130; lift += 4) {
    const bb = (wy + lift) / 16, u = (a + bb) / 2, v = (bb - a) / 2;
    for (const e of T.layout.efforts) { const l = T.layout.lots.get(e.id); if (l && u >= l.u[0] && u < l.u[1] && v >= l.v[0] && v < l.v[1]) return { kind: 'effort', e, lot: l }; }
    for (const i of INSTITUTIONS) if (u >= i.u[0] && u < i.u[1] && v >= i.v[0] && v < i.v[1]) return { kind: 'institution', i };
  }
  return null;
}

// ---- world map: three towns on a frontier map, each pin a button in the page
export function drawWorldMap(g, w, h, towns, t) {
  g.fillStyle = C.lot2; g.fillRect(0, 0, w, h);
  g.fillStyle = C.lot; for (let y = 0; y < h; y += 8) for (let x = (y / 8) % 2 ? 0 : 8; x < w; x += 16) g.fillRect(x, y, 2, 1);
  // river and mountains
  g.fillStyle = C.river; for (let x = 0; x < w; x++) { const y = Math.round(h * 0.72 + Math.sin(x / 40) * 10); g.fillRect(x, y, 1, 6); }
  g.fillStyle = C.instRight; for (let i = 0; i < 9; i++) { const x = Math.round(w * 0.08 + i * w * 0.1), y = Math.round(h * 0.18); for (let r = 0; r < 18; r++) g.fillRect(x - r, y + r, r * 2 + 1, 1); }
  g.fillStyle = C.instTop; for (let i = 0; i < 9; i++) { const x = Math.round(w * 0.08 + i * w * 0.1), y = Math.round(h * 0.18); for (let r = 0; r < 5; r++) g.fillRect(x - r, y + r, r * 2 + 1, 1); }
  // trails between the towns
  g.fillStyle = C.boardwalk2;
  for (let i = 0; i + 1 < towns.length; i++) { const a = towns[i].pin, b = towns[i + 1].pin; for (let s = 0; s <= 1; s += 1 / 200) if (Math.floor(s * 200) % 3) g.fillRect(Math.round(a[0] + (b[0] - a[0]) * s), Math.round(a[1] + (b[1] - a[1]) * s), 2, 1); }
  for (const tw of towns) {
    const [x, y] = tw.pin; const n = tw.stage === 'city' ? 7 : tw.stage === 'railroad-town' ? 5 : 3;
    for (let i = 0; i < n; i++) { const bx = x - n * 3 + i * 6, bh = 6 + ((i * 7) % 5) * 2; g.fillStyle = C.left; g.fillRect(bx, y - bh, 5, bh); g.fillStyle = C.top; g.fillRect(bx, y - bh, 5, 1); }
    if (tw.needsYou) { g.fillStyle = C.ink; g.fillRect(x + n * 3 + 2, y - 18, 1, 18); g.fillStyle = C.vermilion; g.fillRect(x + n * 3 + 3, y - 18, 5, 4); }
    if (tw.running && Math.floor(t * 2) % 2) { g.fillStyle = C.amber; g.fillRect(x - n * 3 - 4, y - 3, 2, 2); }
  }
}
export { countsClosed, blockStartU, BANDS };
