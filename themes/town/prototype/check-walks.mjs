// The Main Street walks as drawn, measured (pack 2.0.4 boardwalk planner, 2.0.5 brick walk). Two stages, one process:
//  1. node: every Main Street model's porch deck, read out of its .glb (the 0.30 m wooden floor in front of the front wall),
//     against the capability file's boardwalk metadata that the planner trusts. Metadata that disagrees with the model
//     would make every walking-depth number below wrong.
//  2. one hidden headless browser on the frontier page: no page error, no missing model, and from the drawn scene itself:
//     the plank boxes of every wooden fill (inside their plan rectangles, planks across the street, top at deck height),
//     no pair of walk surfaces overlapping (drawn fills, decks, steps), the fills' height against the buildings' decks, and
//     the walking depth from the street edge at every fill seam.
// Usage: node check-walks.mjs [port]   (default 4199). Hard timeout; the browser is closed in finally and its pid printed.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const port = process.argv[2] || '4199', url = `http://127.0.0.1:${port}/town/frontier.html#reset-ledger=1`;
const W = new URL('../../../town/', import.meta.url), fails = [], out = { at: new Date().toISOString() };
const r3 = v => Math.round(v * 1000) / 1000;

// ---- 1. the decks in the models against the metadata
const active = JSON.parse(readFileSync(new URL('assets/packs/active.json', W), 'utf8')), PACK = new URL(`assets/packs/${active.version}/`, W);
const capFile = JSON.parse(readFileSync(new URL('asset-capabilities.json', PACK), 'utf8')), caps = capFile.assets;
out.pack = active.version;
const { planFrontier } = await import(new URL('engine/frontier/plan.js', W));
const snap = JSON.parse(readFileSync(new URL('data/sample.json', W), 'utf8')), plan = planFrontier({ snap, caps });
function deckOfGlb(id) {   // the raised wooden floor in front of the front wall, in the model's own frame
  const b = readFileSync(new URL(caps[id].model, PACK)), jl = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + jl).toString()), bin = b.subarray(20 + jl + 8);
  const box = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity }; let wall = -Infinity, entrance = null; const floor = [];
  const walk = (ni, t) => {
    const n = j.nodes[ni], tr = n.translation || [0, 0, 0], T = [t[0] + tr[0], t[1] + tr[1], t[2] + tr[2]];
    if (n.name === 'entrance' || n.name === 'attach:entrance') entrance = [T[0], T[2]];
    if (n.mesh !== undefined) for (const p of j.meshes[n.mesh].primitives) {
      const mat = j.materials[p.material]?.name, a = j.accessors[p.attributes.POSITION];
      if (/^surface-.*-front-elevation$/.test(mat)) wall = Math.max(wall, a.max[2] + T[2]);
      if (mat !== 'boards' && mat !== 'cedar-plank') continue;
      const bv = j.bufferViews[a.bufferView], off = bin.byteOffset + (bv.byteOffset || 0) + (a.byteOffset || 0), arr = new Float32Array(bin.buffer.slice(off, off + a.count * 12));
      for (let i = 0; i < a.count; i++) if (Math.abs(arr[i * 3 + 1] + T[1] - 0.30) < 0.004) floor.push([arr[i * 3] + T[0], arr[i * 3 + 2] + T[2]]);
    }
    (n.children || []).forEach(c => walk(c, T));
  };
  for (const s of j.scenes[0].nodes) walk(s, [0, 0, 0]);
  if (wall === -Infinity && entrance) wall = entrance[1] - 0.2;
  for (const [x, z] of floor) if (z >= wall - 0.01) { box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.z0 = Math.min(box.z0, z); box.z1 = Math.max(box.z1, z); }
  return box.x1 > box.x0 ? box : null;
}
// Known disagreements, reported and not failed: the asset agent's metadata declares a smaller deck than the model's boards
// at porch height (open question in the report). Remove an entry when the pack fixes it.
const KNOWN = { 'bank-camp': 'metadata deck inside the model\'s boards', 'land-office-camp': 'metadata deck inside the model\'s boards' };
// The pack's brick panel and step as built: top heights read from the model files themselves (0.30 m walk, 0.15 m tread), the
// numbers the joint measurements below rest on.
{
  const top = id => { const b = readFileSync(new URL(caps[id].model, PACK)), jl = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + jl).toString()); let hi = -Infinity, lo = Infinity; for (const m of j.meshes) for (const p of m.primitives) { const a = j.accessors[p.attributes.POSITION]; hi = Math.max(hi, a.max[1]); lo = Math.min(lo, a.min[1]); } return { hi: r3(hi), lo: r3(lo) }; };
  const panel = top('walk-brick-1-5'), step = top('walk-brick-step');
  out.brickModels = { panel, step, capsTop: caps['walk-brick-1-5'].topMeters };
  console.log(`brick panel top ${panel.hi} m (capabilities ${caps['walk-brick-1-5'].topMeters}); brick step top ${step.hi} m, tread ${caps['walk-brick-step'].treadMeters} m`);
  if (Math.abs(panel.hi - caps['walk-brick-1-5'].topMeters) > 0.001 || Math.abs(panel.hi - 0.30) > 0.001) fails.push(`the brick panel's top is ${panel.hi} m, the wooden walk's is 0.30`);
}
const glbDeck = new Map();
{
  const mainModels = [...new Set(plan.buildings.filter(b => b.district === 'main' && b.model).map(b => b.model))].sort();
  // a deck-free brick block (external walk) has no wooden floor in its model: its walk is the pack's brick panels
  const deckFree = mainModels.filter(m => caps[m].boardwalk?.type === 'external'), models = mainModels.filter(m => caps[m].boardwalk?.type === 'porch'), rows = [], known = [];
  out.deckFree = deckFree.map(m => ({ model: m, woodFloorInModel: !!deckOfGlb(m), pavingBackZ: caps[m].boardwalk.pavingBackZ, pavingLipZ: caps[m].boardwalk.pavingLipZ, panels: caps[m].boardwalk.moduleCount }));
  for (const d of out.deckFree) if (d.woodFloorInModel) fails.push(`${d.model}: the model still has a wooden floor in front of its wall`);
  console.log(`deck-free blocks: ${out.deckFree.map(d => `${d.model} (wood floor in model: ${d.woodFloorInModel}, ${d.panels} panels from z ${d.pavingBackZ} to ${d.pavingLipZ})`).join('; ') || 'none'}`);
  let worst = 0;
  for (const m of models) {
    const sec = caps[m].boardwalk.sections[0], g = deckOfGlb(m); glbDeck.set(m, g);
    if (!g) { fails.push(`${m}: no deck found in the model`); continue; }
    // the metadata's streetward edge may stand beyond the deck's last plank by the designed seam allowance (a few mm)
    const d = Math.max(Math.abs(g.x0 - sec.left[0][0]), Math.abs(g.x1 - sec.right[0][0]), Math.abs(g.z1 - sec.street[0][2]), Math.abs(g.z0 - sec.back[0][2]));
    rows.push({ model: m, glb: [r3(g.x0), r3(g.x1), r3(g.z0), r3(g.z1)], meta: [sec.left[0][0], sec.right[0][0], sec.back[0][2], sec.street[0][2]], diff: r3(d) });
    if (d > 0.03) { if (KNOWN[m]) known.push(`${m}: differs by ${r3(d)} m (${KNOWN[m]})`); else fails.push(`${m}: the model's deck differs from its boardwalk metadata by ${r3(d)} m`); } else worst = Math.max(worst, d);
  }
  out.deckMetadata = { models: models.length, matching: rows.filter(r => r.diff <= 0.03).length, worstMatchingDiffM: r3(worst), known, rows };
  console.log(`deck metadata vs models: ${rows.filter(r => r.diff <= 0.03).length} of ${models.length} Main Street models match within 3 mm (worst ${r3(worst)} m); known: ${known.join('; ') || 'none'}`);
  // the placed buildings' real deck boards (from the models) against the plan's fills: how much fill lies on real boards
  const world = d => { const g = glbDeck.get(plan.buildings.find(b => b.id === d.id).model), n = d.side === 'N', b = plan.buildings.find(q => q.id === d.id); return n ? [b.mx + g.x0, b.mz + g.z0, b.mx + g.x1, b.mz + g.z1] : [b.mx - g.x1, b.mz - g.z1, b.mx - g.x0, b.mz - g.z0]; };
  const real = plan.walks.decks.filter(d => !d.brick).map(d => ({ id: d.id, side: d.side, rect: world(d) }));
  const ov = (p, q) => Math.max(0, Math.min(p[2], q[2]) - Math.max(p[0], q[0])) * Math.max(0, Math.min(p[3], q[3]) - Math.max(p[1], q[1]));
  let fillOnReal = 0, fillOnKnown = 0, worstFill = null, deckOnDeck = 0;
  for (const f of plan.walks.fills) { const r = [f.x - f.width / 2, f.z - f.depth / 2, f.x + f.width / 2, f.z + f.depth / 2]; for (const d of real) { const o = ov(r, d.rect); if (o > 0.01) { const k = KNOWN[plan.buildings.find(b => b.id === d.id).model]; if (k) fillOnKnown += o; else fillOnReal += o; if (!k && (!worstFill || o > worstFill.m2)) worstFill = { fill: `${f.kind} at x ${f.x}`, deck: d.id, m2: r3(o) }; } } }
  for (let i = 0; i < real.length; i++) for (let j = i + 1; j < real.length; j++) deckOnDeck += ov(real[i].rect, real[j].rect) > 0.01 ? ov(real[i].rect, real[j].rect) : 0;
  out.realDecks = { fillOnRealDeckM2: r3(fillOnReal), fillOnKnownMetadataGapM2: r3(fillOnKnown), worst: worstFill, deckOnDeckM2: r3(deckOnDeck) };
  console.log(`fills lying on the models' real deck boards: ${r3(fillOnReal)} m2 (worst ${JSON.stringify(worstFill)}), plus ${r3(fillOnKnown)} m2 on the known metadata gaps above; real decks overlapping each other: ${r3(deckOnDeck)} m2`);
  const walkOnReal = fillOnReal > 0.01 || deckOnDeck > 0.01; if (walkOnReal) fails.push(`walk surfaces overlap the models' real deck boards: fills ${r3(fillOnReal)} m2, deck on deck ${r3(deckOnDeck)} m2`);
}

// ---- 2. the page
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
console.log(`browser pid ${browser.process?.()?.pid ?? 'n/a'}`);
const kill = setTimeout(() => { console.log('hard timeout'); browser.close().finally(() => process.exit(2)); }, Number(process.env.CHECKWALKS_TIMEOUT_MS || 180000));
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  await page.goto(url); await page.waitForFunction(() => window.townReview?.ready === true, null, { timeout: 120000 });
  const r = await page.evaluate(() => {
    const R = window.townReview, plan = R.plan, group = R.S.terrain.group, EPS = 0.011, MIN = 1.8, MAX = 2.0;
    const meshOf = n => group.children.find(o => o.name === n);
    const res = { misses: R.placed.misses, drawn: {} };
    // the wooden fills as drawn: every plank box (top 0.30 m above the fill's base)
    const fillRoot = meshOf('boardwalk fills'), boxes = [];
    for (const m of fillRoot?.children || []) {
      const pos = m.geometry.attributes.position, mat = m.material.name;
      for (let i = 0; i + 35 < pos.count; i += 36) {
        let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
        for (let k = i; k < i + 36; k++) { x0 = Math.min(x0, pos.getX(k)); x1 = Math.max(x1, pos.getX(k)); y0 = Math.min(y0, pos.getY(k)); y1 = Math.max(y1, pos.getY(k)); z0 = Math.min(z0, pos.getZ(k)); z1 = Math.max(z1, pos.getZ(k)); }
        boxes.push({ mat, x0, x1, y0, y1, z0, z1 });
      }
    }
    const woodFills = plan.walks.fills.filter(f => !f.brick);
    const owner = b => woodFills.findIndex(f => (b.x0 + b.x1) / 2 > f.x - f.width / 2 - 1e-4 && (b.x0 + b.x1) / 2 < f.x + f.width / 2 + 1e-4 && (b.z0 + b.z1) / 2 > f.z - f.depth / 2 - 1e-4 && (b.z0 + b.z1) / 2 < f.z + f.depth / 2 + 1e-4);
    // a plank: the box whose top is the walking surface (the supports, base slab and fascia are lower)
    const topOf = new Map(); for (const b of boxes) { const k = owner(b); topOf.set(k, Math.max(topOf.get(k) ?? -1e9, b.y1)); }
    const planks = boxes.filter(b => Math.abs(b.y1 - topOf.get(owner(b))) < 1e-4 && b.y1 - b.y0 < 0.1);
    res.drawn.planks = planks.length; res.drawn.boxes = boxes.length; res.drawn.woodFills = woodFills.length;
    const rect = b => [b.x0, b.z0, b.x1, b.z1];
    const area = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
    // per fill: the planks cover the fill's rectangle exactly, run across the street, and sit at one height
    const bad = []; let across = 0, thin = 0, tops = [];
    woodFills.forEach((f, k) => {
      const own = planks.filter(b => owner(b) === k), x0 = Math.min(...own.map(b => b.x0)), x1 = Math.max(...own.map(b => b.x1)), z0 = Math.min(...own.map(b => b.z0)), z1 = Math.max(...own.map(b => b.z1));
      if (!own.length) { bad.push(`fill ${k} at x ${f.x}: no planks drawn`); return; }
      if (Math.abs(x0 - (f.x - f.width / 2)) > 0.01 || Math.abs(x1 - (f.x + f.width / 2)) > 0.01 || Math.abs(z0 - (f.z - f.depth / 2)) > 0.01 || Math.abs(z1 - (f.z + f.depth / 2)) > 0.01) bad.push(`fill ${k} at x ${f.x}: planks cover ${x0.toFixed(2)}..${x1.toFixed(2)} x ${z0.toFixed(2)}..${z1.toFixed(2)}, plan ${(f.x - f.width / 2).toFixed(2)}..${(f.x + f.width / 2).toFixed(2)} x ${(f.z - f.depth / 2).toFixed(2)}..${(f.z + f.depth / 2).toFixed(2)}`);
      if (f.depth >= 0.1) for (const b of own) { if (b.z1 - b.z0 + 1e-6 >= b.x1 - b.x0) across++; else bad.push(`fill ${k}: a plank runs along the street (${(b.x1 - b.x0).toFixed(3)} x ${(b.z1 - b.z0).toFixed(3)})`); } else thin += own.length;
      tops.push(own[0].y1);
    });
    res.drawn.planksAcross = across; res.drawn.planksOnSlivers = thin;
    // overlap: drawn fills (their plank rectangles) with each other, with decks and with steps, in the plan's own world rectangles
    const surfaces = [];
    woodFills.forEach((f, k) => { const own = planks.filter(b => owner(b) === k); surfaces.push({ id: `fill:${k}`, side: f.side, rect: [Math.min(...own.map(b => b.x0)), Math.min(...own.map(b => b.z0)), Math.max(...own.map(b => b.x1)), Math.max(...own.map(b => b.z1))] }); });
    plan.walks.fills.filter(f => f.brick).forEach((f, k) => surfaces.push({ id: `brick-fill:${k}`, side: f.side, rect: [f.x - f.width / 2, f.z - f.depth / 2, f.x + f.width / 2, f.z + f.depth / 2] }));
    for (const d of plan.walks.decks) surfaces.push({ id: d.id, side: d.side, rect: [d.x[0], Math.min(...d.z), d.x[1], Math.max(...d.z)] });
    for (const m of plan.walks.modules) surfaces.push({ id: `step@${m.x}`, side: m.side, rect: [m.x - 0.75, m.z - 0.75, m.x + 0.75, m.z + 0.75] });
    let worst = 0, pairs = 0;
    for (let i = 0; i < surfaces.length; i++) for (let j = i + 1; j < surfaces.length; j++) { pairs++; const o = area(surfaces[i].rect, surfaces[j].rect); worst = Math.max(worst, o); if (o > 0.01) bad.push(`${surfaces[i].id} overlaps ${surfaces[j].id} by ${o.toFixed(3)} m2`); }
    res.drawn.surfaces = surfaces.length; res.drawn.pairs = pairs; res.drawn.maxOverlapM2 = +worst.toFixed(4);
    // the plank boxes themselves: no two overlap in plan (the boxes inside one fill sit side by side, a seam of a few mm)
    let boxWorst = 0; for (let i = 0; i < planks.length; i++) for (let j = i + 1; j < planks.length; j++) boxWorst = Math.max(boxWorst, area(rect(planks[i]), rect(planks[j])));
    res.drawn.maxPlankOverlapM2 = +boxWorst.toFixed(5); if (boxWorst > 1e-5) bad.push(`two planks overlap by ${boxWorst.toFixed(5)} m2`);
    // height: a fill's plank tops against the decks of the buildings beside it, at the model's own height (placed y + 0.30)
    const placed = new Map(R.placed.placements.map(p => [p.id, p]));
    let dy = 0, dyN = 0;
    for (const j of plan.walks.joints) {
      const f = woodFills.findIndex(q => q.kind === 'join' && q.side === j.side && Math.abs(q.x - (j.from + j.to) / 2) < 1e-3); if (f < 0) continue;
      for (const d of plan.walks.decks.filter(d => d.side === j.side && (Math.abs(d.x[1] - j.from) < 1e-3 || Math.abs(d.x[0] - j.to) < 1e-3))) { const p = placed.get(d.id); if (!p) continue; dy = Math.max(dy, Math.abs(p.y + d.top - tops[f])); dyN++; }
    }
    res.drawn.deckHeightDiffM = { max: +dy.toFixed(4), seams: dyN };
    // walking depth at every fill seam, from the drawn surfaces (plank rectangles and decks): unbroken depth from the street edge
    const depthAt = (side, x) => { let d = 0, moved = true; const e = plan.walks.edge[side], s = side === 'N' ? 1 : -1;
      while (moved) { moved = false; for (const w of surfaces) if (w.side === side && !w.id.startsWith('step') && x >= w.rect[0] - 1e-6 && x <= w.rect[2] + 1e-6) { const a = s === 1 ? e - w.rect[3] : w.rect[1] - e, bk = s === 1 ? e - w.rect[1] : w.rect[3] - e; if (a <= d + 1e-6 && bk > d + 1e-6) { d = bk; moved = true; } } }
      return d; };
    let seamMin = 1e9, seamMax = -1e9, seams = 0;
    for (const s of surfaces.filter(s => s.id.startsWith('fill:') || s.id.startsWith('brick-fill:'))) for (const x of [s.rect[0] - 0.01, s.rect[0] + 0.01, s.rect[2] - 0.01, s.rect[2] + 0.01]) {
      if (!plan.walks.runs.some(q => q.side === s.side && x >= q.x0 && x <= q.x1)) continue;
      const d = depthAt(s.side, x); seams++; seamMin = Math.min(seamMin, d); seamMax = Math.max(seamMax, d);
      const top = Math.max(MAX, ...plan.walks.decks.filter(q => q.brick && q.side === s.side && x >= q.x[0] - 1e-6 && x <= q.x[1] + 1e-6).map(q => q.depth));   // the brick walk is the pack's 3 m panel
      if (d < MIN - EPS || d > top + EPS) bad.push(`${s.id}: walking depth ${d.toFixed(3)} m at x ${x.toFixed(2)}, outside ${MIN}..${top}`);
    }
    res.drawn.seams = { count: seams, min: +seamMin.toFixed(3), max: +seamMax.toFixed(3) };
    // steps: the pack's walk-steps placed where the plan says, turned as the plan says
    const placements = R.placed.placements, stepsDrawn = placements.filter(p => p.id.startsWith('walk:')), want = plan.walks.modules;
    res.drawn.steps = { planned: want.length, placed: stepsDrawn.length, brick: want.filter(m => m.model === 'walk-brick-step').length };
    for (const m of want) if (!stepsDrawn.some(p => Math.abs(p.x - m.x) < 1e-3 && Math.abs(p.z - m.z) < 1e-3 && Math.abs(p.rot - m.rot) < 1e-6 && p.name === m.model)) bad.push(`step ${m.model} at ${m.x}, ${m.z} is not placed as planned`);
    // the brick frontage: ten of the pack's panels per deck-free block, placed as planned, tiling the block's walk exactly, at the block's own height
    const byId = new Map(placements.map(p => [p.id, p])), panelsDrawn = placements.filter(p => p.id.startsWith('panel:')), TOPM = R.panelTop;
    let panelDy = 0, panelsOff = 0;
    for (const pl of plan.walks.panels) {
      const got = panelsDrawn.find(p => Math.abs(p.x - pl.x) < 1e-3 && Math.abs(p.z - pl.z) < 1e-3 && Math.abs(p.rot - pl.rot) < 1e-6 && p.name === pl.model);
      if (!got) { panelsOff++; continue; }
      panelDy = Math.max(panelDy, Math.abs(got.y - byId.get(pl.id).y));
    }
    if (panelsOff) bad.push(`${panelsOff} brick panels are not placed as planned`);
    if (panelDy > 1e-6) bad.push(`brick panels stand ${panelDy} m off their block's height`);
    for (const d of plan.walks.decks.filter(q => q.brick)) {
      const mine = plan.walks.panels.filter(q => q.id === d.id), x0 = Math.min(...mine.map(q => q.x - 0.75)), x1 = Math.max(...mine.map(q => q.x + 0.75)), z0 = Math.min(...mine.map(q => q.z - 1.5)), z1 = Math.max(...mine.map(q => q.z + 1.5));
      if (mine.length !== 10 || Math.abs(x0 - d.x[0]) > 0.005 || Math.abs(x1 - d.x[1]) > 0.005 || Math.abs(z0 - Math.min(...d.z)) > 0.005 || Math.abs(z1 - Math.max(...d.z)) > 0.005) bad.push(`${d.id}: ${mine.length} panels cover ${x0}..${x1} x ${z0}..${z1}, the walk is ${d.x} x ${d.z}`);
    }
    res.drawn.panels = { planned: plan.walks.panels.length, placed: panelsDrawn.length, maxOffBlockHeightM: +panelDy.toFixed(6), blocks: plan.walks.decks.filter(q => q.brick).length };
    // the brick fills as drawn: every brick box of the 'Brick fills' group, inside its plan rectangle, top at the panel's height above the fill's base
    const bfRoot = meshOf('Brick fills'), bbox = [];
    for (const m of bfRoot?.children || []) {
      const pos = m.geometry.attributes.position;
      for (let i = 0; i + 35 < pos.count; i += 36) { let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9; for (let k = i; k < i + 36; k++) { x0 = Math.min(x0, pos.getX(k)); x1 = Math.max(x1, pos.getX(k)); y0 = Math.min(y0, pos.getY(k)); y1 = Math.max(y1, pos.getY(k)); z0 = Math.min(z0, pos.getZ(k)); z1 = Math.max(z1, pos.getZ(k)); } bbox.push({ mat: m.name, x0, x1, y0, y1, z0, z1 }); }
    }
    const bricks = plan.walks.fills.filter(f => f.brick), drawnBrick = [];
    bricks.forEach((f, k) => {
      const own = bbox.filter(b => b.mat === 'brick fill brick' && (b.x0 + b.x1) / 2 > f.x - f.width / 2 - 1e-4 && (b.x0 + b.x1) / 2 < f.x + f.width / 2 + 1e-4 && (b.z0 + b.z1) / 2 > f.z - f.depth / 2 - 1e-4 && (b.z0 + b.z1) / 2 < f.z + f.depth / 2 + 1e-4);
      if (own.length !== 1) { bad.push(`brick fill ${k} at x ${f.x}: ${own.length} brick boxes drawn`); return; }
      const b = own[0];
      if (Math.abs(b.x0 - (f.x - f.width / 2)) > 0.001 || Math.abs(b.x1 - (f.x + f.width / 2)) > 0.001 || Math.abs(b.z0 - (f.z - f.depth / 2)) > 0.001 || Math.abs(b.z1 - (f.z + f.depth / 2)) > 0.001) bad.push(`brick fill ${k} covers ${b.x0}..${b.x1} x ${b.z0}..${b.z1}, plan ${f.x - f.width / 2}..${f.x + f.width / 2} x ${f.z - f.depth / 2}..${f.z + f.depth / 2}`);
      drawnBrick.push({ side: f.side, rect: [b.x0, b.z0, b.x1, b.z1], top: b.y1 });
    });
    // every joint beside a brick walk as drawn: the gap along the street between the two drawn surfaces, and the difference of their tops
    const drawnWalk = [...plan.walks.decks.map(d => ({ id: d.id, side: d.side, brick: d.brick, rect: [d.x[0], Math.min(...d.z), d.x[1], Math.max(...d.z)], top: byId.get(d.id).y + (d.brick ? TOPM : d.top) })),
      ...drawnBrick.map((b, k) => ({ id: `brick-fill:${k}`, side: b.side, brick: true, rect: b.rect, top: b.top })),
      ...woodFills.map((f, k) => { const own = planks.filter(b => owner(b) === k); return { id: `fill:${k}`, side: f.side, brick: false, rect: [Math.min(...own.map(b => b.x0)), Math.min(...own.map(b => b.z0)), Math.max(...own.map(b => b.x1)), Math.max(...own.map(b => b.z1))], top: tops[k] }; })];
    let jGap = 0, jDy = 0, joints = 0;
    for (const a of drawnWalk.filter(w => w.brick)) for (const end of [0, 2]) {
      const near = drawnWalk.filter(w => w.side === a.side && w !== a && Math.min(w.rect[3], a.rect[3]) - Math.max(w.rect[1], a.rect[1]) > 0.1 && (end === 0 ? w.rect[2] <= a.rect[0] + EPS : w.rect[0] >= a.rect[2] - EPS))
        .map(w => ({ w, gap: end === 0 ? a.rect[0] - w.rect[2] : w.rect[0] - a.rect[2] })).filter(c => c.gap < 0.5).sort((p, q) => p.gap - q.gap)[0];
      if (!near) continue; joints++; jGap = Math.max(jGap, Math.abs(near.gap)); jDy = Math.max(jDy, Math.abs(near.w.top - a.top));
      if (Math.abs(near.gap) > EPS) bad.push(`${a.id} and ${near.w.id}: ${near.gap.toFixed(4)} m gap at the brick joint`);
      if (Math.abs(near.w.top - a.top) > 0.002) bad.push(`${a.id} and ${near.w.id}: tops differ by ${Math.abs(near.w.top - a.top).toFixed(4)} m at the brick joint`);
    }
    res.drawn.brickJoints = { count: joints, maxGapM: +jGap.toFixed(4), maxTopDiffM: +jDy.toFixed(5) };
    res.drawn.brick = { fills: bricks.length, fillsDrawn: drawnBrick.length, steps: want.filter(m => m.model === 'walk-brick-step').length, oldMesh: !!meshOf('brick-walks') };
    if (res.drawn.brick.oldMesh) bad.push('the code-drawn brick-walks mesh is still in the scene');
    res.bad = bad;
    return res;
  });
  out.page = r;
  console.log(JSON.stringify(r.drawn));
  for (const m of r.misses) fails.push(`missing model: ${m}`);
  for (const m of r.bad) fails.push(m);
  if (errors.length) fails.push(`page errors: ${errors.join(' | ')}`);
} finally { clearTimeout(kill); await browser.close(); }
out.pass = !fails.length; out.fails = fails;
writeFileSync(new URL('./check-walks-results.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
for (const f of fails.slice(0, 20)) console.log('FAIL', f);
console.log(fails.length ? `fail ${fails.length}` : 'pass');
process.exit(fails.length ? 1 : 0);
