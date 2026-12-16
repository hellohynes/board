// Checks for the frontier sample's layout (slice 1), run on the plan and its terrain in node; no browser.
// Usage: node check-frontier.mjs [part,...]  parts: determinism, stage, rail, train, network, bridges, grading, lots
// An unknown or empty selection exits non-zero before anything runs. Writes check-frontier-results.json beside this
// file and prints one line per part; exits non-zero when any part fails.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { selectParts, walkChecks, gaugeFailures, railSeparation } from './frontier-checks.mjs';
const W = new URL('../../../town/', import.meta.url);
const { planFrontier, frontierLayout, RAIL, STATION, SITE, isBrick } = await import(new URL('engine/frontier/plan.js', W));
const TG = await import(new URL('engine/terrain-gen.js', W));
const snap = JSON.parse(readFileSync(new URL('data/sample.json', W), 'utf8'));
const active = JSON.parse(readFileSync(new URL('assets/packs/active.json', W), 'utf8'));
const capFile = JSON.parse(readFileSync(new URL(`assets/packs/${active.version}/asset-capabilities.json`, W), 'utf8')), caps = capFile.assets;
const picked = selectParts(process.argv[2]);
if (picked.error) { console.error(`check-frontier: ${picked.error}`); process.exit(2); }
const parts = picked.parts;
const out = { pack: active.version, at: new Date().toISOString() }, fails = [];
const fail = (part, msg) => { fails.push(`${part}: ${msg}`); (out[part].failures ||= []).push(msg); };

const plan = planFrontier({ snap, caps }), layout = frontierLayout(plan);
const json = p => JSON.stringify(p, (k, v) => (typeof v === 'function' ? undefined : v));
const hashT = t => { const h = createHash('sha256'); for (const k of ['data', 'fields', 'flow', 'landA', 'landB', 'landC']) h.update(Buffer.from(t[k].buffer, t[k].byteOffset, t[k].byteLength)); h.update(JSON.stringify([t.routes, t.levels])); return h.digest('hex').slice(0, 16); };
const terrain = TG.generateTerrain(layout);
const at = (x, z, ch) => { const i = Math.max(0, Math.min(terrain.W - 1, Math.round((x - terrain.x0) / terrain.cell))), j = Math.max(0, Math.min(terrain.H - 1, Math.round((z - terrain.z0) / terrain.cell))); return terrain.data[(j * terrain.W + i) * TG.CHANNELS + ch]; };
const hAt = (x, z) => at(x, z, 0), dryAt = (x, z) => -at(x, z, 1); // the terrain's d is positive in water
const tracks = plan.rail.tracks, mainIds = ['rail:west', 'station:frontier', 'rail:east'];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const segDist = (p, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz); };
const lineDist = (p, pts) => { let d = Infinity; for (let k = 1; k < pts.length; k++) d = Math.min(d, segDist(p, pts[k - 1], pts[k])); return d; };
const rectDist = ([x0, z0, x1, z1], p) => Math.hypot(Math.max(x0 - p[0], 0, p[0] - x1), Math.max(z0 - p[1], 0, p[1] - z1));
const overlap = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const r2 = v => Math.round(v * 100) / 100;

// determinism: two plans and two terrains from the same seed give the same bytes
if (parts.includes('determinism')) {
  out.determinism = {};
  const p2 = planFrontier({ snap, caps }), t2 = TG.generateTerrain(frontierLayout(p2));
  const a = createHash('sha256').update(json(plan)).digest('hex').slice(0, 16), b = createHash('sha256').update(json(p2)).digest('hex').slice(0, 16);
  Object.assign(out.determinism, { plan: [a, b], terrain: [hashT(terrain), hashT(t2)], key: TG.terrainKey(layout), size: [terrain.W, terrain.H] });
  if (a !== b) fail('determinism', 'plan differs between runs');
  if (out.determinism.terrain[0] !== out.determinism.terrain[1]) fail('determinism', 'terrain differs between runs');
}

// f9: a recorded stage wins over the one the dates give, and recording the plan's own stages changes nothing
if (parts.includes('stage')) {
  out.stage = {};
  const own = Object.fromEntries(plan.buildings.filter(b => b.effort).map(b => [b.effort, b.stageAtBuild]));
  const same = planFrontier({ snap, caps, recorded: own });
  if (json(same) !== json(plan)) fail('stage', 'recording the plan\'s own stages changed the plan');
  const e = plan.buildings.find(b => b.effort && b.stageAtBuild === 'camp'), forced = planFrontier({ snap, caps, recorded: { [e.effort]: 'city' } });
  const fb = forced.buildings.find(b => b.effort === e.effort);
  if (fb.stageAtBuild !== 'city') fail('stage', `${e.effort}: a recorded city stage was not kept (got ${fb.stageAtBuild})`);
  // a later snapshot (more merged PRs, later dates) must not change a stage the ledger holds
  const later = structuredClone(snap); for (const x of later.efforts) x.mergedPrs = (x.mergedPrs || 0) + 40;
  const lp = planFrontier({ snap: later, caps, recorded: own }), moved = lp.buildings.filter(b => b.effort && b.stageAtBuild !== own[b.effort]).map(b => b.effort);
  if (moved.length) fail('stage', `stages changed with the ledger held: ${moved.join(', ')}`);
  out.stage = { ...out.stage, efforts: Object.keys(own).length, byStage: Object.entries(own).reduce((m, [, s]) => ((m[s] = (m[s] || 0) + 1), m), {}), forced: [e.effort, fb.model], laterChanged: moved.length };
}

// rail: radius, easements, reverse curves, grade, the station straight, switch positions, gauge, track past the edges
if (parts.includes('rail')) {
  out.rail = { tracks: {} };
  const routeF = id => terrain.routes.find(r => r.id === id)?.f;
  for (const [id, tr] of Object.entries(tracks)) {
    const R = tr.map(p => (Math.abs(p.k) > 1e-9 ? 1 / Math.abs(p.k) : Infinity)), minR = Math.min(...R);
    let dk = 0, rev = Infinity, lastSign = 0, lastEnd = null;
    for (let k = 1; k < tr.length; k++) {
      dk = Math.max(dk, Math.abs(tr[k].k - tr[k - 1].k) / (tr[k].s - tr[k - 1].s));
      const sg = Math.sign(Math.round(tr[k].k * 1e6));
      if (sg && lastSign && sg !== lastSign) rev = Math.min(rev, tr[k].s - lastEnd);
      if (sg) { lastSign = sg; lastEnd = tr[k].s; }
    }
    const f = routeF(id); let grade = 0; if (f) for (let k = 1; k < f.length; k++) grade = Math.max(grade, Math.abs(f[k] - f[k - 1]) / (tr[k].s - tr[k - 1].s));
    out.rail.tracks[id] = { length: r2(tr.at(-1).s), minRadius: minR === Infinity ? 'straight' : r2(minR), curvatureRate: +dk.toExponential(2), reverseTangent: rev === Infinity ? null : r2(rev), grade: Math.round(grade * 1e4) / 100 + '%' };
    if (minR < RAIL.rMin - 0.01) fail('rail', `${id}: radius ${r2(minR)} m under ${RAIL.rMin} m`);
    if (grade >= RAIL.grade) fail('rail', `${id}: grade ${r2(grade * 100)}%, not under ${RAIL.grade * 100}%`);
    if (rev < RAIL.train / 5) fail('rail', `${id}: reverse curves ${r2(rev)} m apart`);
    // main line curves ease in: curvature changes at most 1 / (R x easement) per meter
    if (mainIds.includes(id) && dk > 1 / (plan.rail.curve.R * RAIL.easement) * 1.05) fail('rail', `${id}: curvature changes ${dk.toExponential(2)} per m without easement`);
  }
  // the station straight: 153 m of straight, level track; switches and curves outside it
  const st = tracks['station:frontier'], sf = routeF('station:frontier');
  const len = st.at(-1).s, straight = st.every(p => Math.abs(p.k) < 1e-9 && Math.abs(p.z - st[0].z) < 1e-6), level = sf && Math.max(...sf) - Math.min(...sf);
  out.rail.station = { length: r2(len), straight, levelSpread: r2(level), corridor: STATION.corridor, approaches: [r2(STATION.corridor[0] - STATION.x0), r2(STATION.x1 - STATION.corridor[1])] };
  if (len < RAIL.straight - 0.01 || !straight) fail('rail', `station straight ${r2(len)} m, straight ${straight}`);
  if (level > 0.01) fail('rail', `station track not level (${r2(level)} m)`);
  for (const [k, a] of out.rail.station.approaches.entries()) if (a < RAIL.approach - 0.01) fail('rail', `approach ${k}: ${a} m under ${RAIL.approach} m`);
  for (const w of plan.rail.switches) if (w.x > STATION.x0 && w.x < STATION.x1) fail('rail', `switch at ${w.x} inside the station straight`);
  for (const id of mainIds) for (const p of tracks[id]) if (Math.abs(p.k) > 1e-9 && p.x > STATION.x0 - 1e-6 && p.x < STATION.x1 + 1e-6) { fail('rail', `${id}: curve at x ${r2(p.x)} inside the station straight`); break; }
  out.rail.switches = plan.rail.switches.map(w => [w.x, w.z]);
  // gauge: the separation of the two rail heads as the renderer places them (town/scene/rail-gauge.js), per rail line
  const railLines = layout.net.lines.filter(l => l.kind === 'rail'), seps = railLines.map(l => railSeparation(l.pts));
  out.rail.gauge = { stated: RAIL.gauge, measured: { min: +Math.min(...seps.map(s => s.min)).toFixed(4), max: +Math.max(...seps.map(s => s.max)).toFixed(4) }, lines: railLines.length };
  for (const m of gaugeFailures(layout.net.lines, RAIL.gauge)) fail('rail', `gauge ${m}`);
  // track beyond the site edges: a whole train (and its 6 m of slack) stays on track out of view
  const past = { west: SITE.x0 - tracks['rail:west'][0].x, east: tracks['rail:east'].filter(p => p.x > SITE.x1).reduce((s, p, k, a) => (k ? s + dist([p.x, p.z], [a[k - 1].x, a[k - 1].z]) : 0), 0) };
  out.rail.pastEdge = { west: r2(past.west), east: r2(past.east) };
  for (const [k, v] of Object.entries(past)) if (v < RAIL.train + 6) fail('rail', `${k}: track runs ${r2(v)} m past the edge, under a train and slack`);
}

// train: the whole 39 m consist swept along every track (bodies on their trucks, overhangs and couplers): no body
// within 0.3 m of a building, platform-side clear, and coupler faces of neighbors no more than 0.15 m out of line
if (parts.includes('train')) {
  const consist = (capFile.consist || ['road-engine', 'coal-tender', 'freight-car', 'passenger-coach', 'freight-car', 'passenger-coach']).map(id => { // the package's own example consist
    // body length and truck pivots from the capability file; the engine has one truck, its drivers mirror it
    const c = caps[id], len = c.lengthMeters, pv = (c.pivots || []).map(p => p.offset);
    return { id, len, half: c.sizeMeters[1] / 2, pivots: pv.length >= 2 ? [Math.max(...pv), Math.min(...pv)] : [pv[0], -pv[0]] };
  });
  const total = consist.reduce((s, c) => s + c.len, 0);
  out.train = { consist: consist.map(c => `${c.id} ${c.len} m`), total: r2(total), samples: 0, worstOverhang: 0, worstCoupler: 0, nearest: Infinity, nearestAt: null };
  const solids = plan.buildings.map(b => ({ id: b.id, r: b.rect }));
  for (const [id, tr] of Object.entries({ ...tracks, 'main': [...tracks['rail:west'], ...tracks['station:frontier'].slice(1).map(p => ({ ...p, s: p.s + tracks['rail:west'].at(-1).s })), ...tracks['rail:east'].slice(1).map(p => ({ ...p, s: p.s + tracks['rail:west'].at(-1).s + tracks['station:frontier'].at(-1).s }))] })) {
    const S = tr.at(-1).s, pos = s => { const k = Math.max(1, tr.findIndex(p => p.s >= s)), a = tr[k - 1], b = tr[k], t = (s - a.s) / (b.s - a.s || 1); return [a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t]; };
    for (let head = total; head <= S; head += 2) {
      let s = head, prevRear = null;
      for (const c of consist) {
        const mid = s - c.len / 2, f = pos(mid + c.pivots[0]), r = pos(mid + c.pivots[1]), L = dist(f, r) || 1, u = [(f[0] - r[0]) / L, (f[1] - r[1]) / L], n = [-u[1], u[0]];
        const center = [(f[0] + r[0]) / 2, (f[1] + r[1]) / 2], frontFace = [center[0] + u[0] * c.len / 2, center[1] + u[1] * c.len / 2], rearFace = [center[0] - u[0] * c.len / 2, center[1] - u[1] * c.len / 2];
        // overhang: a body corner's distance from the track centerline beyond its half width
        for (const sg of [-1, 1]) for (const e of [frontFace, rearFace, center]) { const p = [e[0] + n[0] * sg * c.half, e[1] + n[1] * sg * c.half]; out.train.worstOverhang = Math.max(out.train.worstOverhang, lineDist(p, tr.map(q => [q.x, q.z])) - c.half); }
        if (prevRear) out.train.worstCoupler = Math.max(out.train.worstCoupler, dist(prevRear, frontFace));
        prevRear = rearFace;
        for (const o of solids) for (const e of [frontFace, rearFace, center]) for (const sg of [-1, 1]) { const p = [e[0] + n[0] * sg * c.half, e[1] + n[1] * sg * c.half], d = rectDist(o.r, p); if (d < out.train.nearest) { out.train.nearest = d; out.train.nearestAt = `${id} ${c.id} by ${o.id}`; } }
        s -= c.len; out.train.samples++;
      }
    }
  }
  out.train.worstOverhang = r2(out.train.worstOverhang); out.train.worstCoupler = r2(out.train.worstCoupler); out.train.nearest = r2(out.train.nearest);
  if (out.train.nearest < 0.3) fail('train', `a car comes ${out.train.nearest} m from ${out.train.nearestAt}`);
  if (out.train.worstCoupler > 0.15) fail('train', `coupler faces ${out.train.worstCoupler} m apart on a curve`);
  if (out.train.worstOverhang > 0.25) fail('train', `overhang ${out.train.worstOverhang} m past the body's half width`);
}

// network: every road, street, track and trail end meets another route or leaves the site; rail meets road somewhere
if (parts.includes('network')) {
  out.network = { routes: 0, ends: 0, loose: [] };
  const routes = plan.lines.filter(l => ['road', 'street', 'track', 'trail'].includes(l.kind));
  const outside = p => p[0] <= SITE.x0 + 1 || p[0] >= SITE.x1 - 1 || p[1] <= SITE.z0 + 1 || p[1] >= SITE.z1 - 1;
  for (const L of routes) {
    out.network.routes++;
    for (const e of [L.pts[0], L.pts.at(-1)]) {
      out.network.ends++;
      const joined = routes.some(M => M !== L && lineDist(e, M.pts) <= M.half + 0.5);
      const serves = [...plan.buildings.map(b => [b.id, b.rect]), ...plan.areas.filter(a => /square|freight/.test(a.id)).map(a => [a.id, a.rect])].find(([, r]) => rectDist(r, e) <= L.half + 1);
      if (serves && !joined) (out.network.destinations ||= []).push(`${L.id} ends at ${serves[0]}`);
      if (!joined && !serves && !outside(e)) out.network.loose.push(`${L.id} at ${e.map(Math.round)}`);
    }
  }
  out.network.levelCrossings = TG.levelCrossings(plan.lines).map(c => `${c.line} x ${c.rail}`);
  for (const l of out.network.loose) fail('network', `loose end: ${l}`);
  if (!out.network.levelCrossings.length) fail('network', 'no road crosses the rail');
}

// bridges: square to the river with straight approaches, and both ends on dry ground joined to the line
if (parts.includes('bridges')) {
  out.bridges = [];
  for (const c of layout.net.crossings) {
    const L = plan.lines.find(l => l.id === c.line), R = plan.lines.find(l => l.id === c.river);
    const k = L.pts.reduce((b, p, i) => (dist(p, c.at) < dist(L.pts[b], c.at) ? i : b), 0), q = R.pts.reduce((b, p, i) => (dist(p, c.at) < dist(R.pts[b], c.at) ? i : b), 0);
    const dir = (P, i, span) => { const a = P[Math.max(0, i - span)], b = P[Math.min(P.length - 1, i + span)], l = dist(a, b) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    const step = dist(L.pts[0], L.pts[1]), reach = (c.span || 10) / 2 + TG.BRIDGE_APPROACH, nReach = Math.round(reach / step);
    const u = dir(L.pts, k, 3), v = dir(R.pts, q, 2), angle = Math.acos(Math.min(1, Math.abs(u[0] * v[0] + u[1] * v[1]))) * 180 / Math.PI;
    // straightness over the bridge and its approaches: the largest offset of any point from the chord
    const A = L.pts[Math.max(0, k - nReach)], B = L.pts[Math.min(L.pts.length - 1, k + nReach)];
    let bend = 0; for (let i = Math.max(0, k - nReach); i <= Math.min(L.pts.length - 1, k + nReach); i++) bend = Math.max(bend, segDist(L.pts[i], A, B));
    const ends = [A, B].map(p => ({ at: p.map(r2), dry: r2(dryAt(...p)) }));
    const row = { id: `${c.line} x ${c.river}`, kind: c.kind, angle: r2(angle), straightOffset: r2(bend), reach: r2(reach), ends };
    out.bridges.push(row);
    if (c.kind === 'ford') continue;
    if (Math.abs(90 - angle) > 5) fail('bridges', `${row.id}: crosses at ${row.angle} degrees`);
    if (bend > 0.1) fail('bridges', `${row.id}: approach bends ${row.straightOffset} m within ${r2(reach)} m`);
    for (const e of ends) if (e.dry < 3) fail('bridges', `${row.id}: end at ${e.at} is ${e.dry} m from water`);
  }
}

// grading: road and street grades on the terrain's route levels; rail under 2% is in the rail part
if (parts.includes('grading')) {
  out.grading = {};
  for (const r of terrain.routes) {
    const L = plan.lines.find(l => l.id === r.id); if (!L || L.kind === 'rail') continue;
    let g = 0, gAt = null; for (let k = 1; k < r.f.length; k++) { const s = dist(L.pts[k - 1], L.pts[k]) || 1, d = Math.abs(r.f[k] - r.f[k - 1]) / s; if (d > g) { g = d; gAt = L.pts[k]; } }
    out.grading[r.id] = r2(g * 100) + '%';
    if (g > 0.10 + 1e-4) fail('grading', `${r.id}: ${r2(g * 100)}% at ${gAt.map(Math.round)}`);
  }
}

// lots: no footprints overlap or sit on a route, entrances clear, walks continuous, no same model side by side,
// every entrance reaches a route on foot, the freight areas by wagon
if (parts.includes('lots')) {
  out.lots = { buildings: plan.buildings.length, surveyed: plan.empty.length };
  const all = [...plan.buildings, ...plan.empty];
  for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { const o = overlap(all[i].rect, all[j].rect); if (o > 0.01) fail('lots', `${all[i].id} overlaps ${all[j].id} by ${r2(o)} m2`); }
  const routes = plan.lines.filter(l => ['road', 'street', 'track', 'trail', 'rail'].includes(l.kind));
  for (const b of all) for (const L of routes) {
    const [x0, z0, x1, z1] = b.rect; let near = Infinity;
    for (const p of L.pts) if (p[0] > x0 - 6 && p[0] < x1 + 6 && p[1] > z0 - 6 && p[1] < z1 + 6) near = Math.min(near, rectDist(b.rect, p));
    const access = [L.pts[0], L.pts.at(-1)].some(e => rectDist(b.rect, e) <= L.half + 1);
    if (near < L.half + 0.5 && !access) fail('lots', `${b.id} within ${r2(near)} m of ${L.id}`);
  }
  // entrances: the middle of the front edge (rot 0 fronts face +z, rot pi -z, rot pi/2 +x); 1.5 m in front stays clear
  const entrance = b => { const ux = Math.round(Math.sin(b.rot)), uz = Math.round(Math.cos(b.rot)), [x0, z0, x1, z1] = b.rect; return { at: [ux ? (ux > 0 ? x1 : x0) : b.x, uz ? (uz > 0 ? z1 : z0) : b.z], dir: [ux, uz] }; };
  let blocked = 0, noRoute = [];
  const square = plan.areas.find(a => /square/.test(a.id)).rect;
  for (const b of plan.buildings) {
    const e = entrance(b), probe = [e.at[0] + e.dir[0] * 1.5, e.at[1] + e.dir[1] * 1.5];
    for (const o of all) if (o !== b && rectDist(o.rect, probe) < 0.05) { blocked++; fail('lots', `${b.id}: entrance blocked by ${o.id}`); }
    // on foot: a route or walk within 14 m straight out from the door, with no footprint on the way
    const walkRects = layout.lotRects.filter(r => r.id.startsWith('walk:')).map(r => r.rect);
    let ok = false;
    for (let d = 0; d <= 14 && !ok; d += 0.5) {
      const p = [e.at[0] + e.dir[0] * (d + 0.3), e.at[1] + e.dir[1] * (d + 0.3)];
      if (all.some(o => o !== b && rectDist(o.rect, p) < 0.01)) break;
      ok = routes.some(L => L.kind !== 'rail' && lineDist(p, L.pts) <= L.half) || walkRects.some(r => rectDist(r, p) < 0.01) || rectDist(square, p) < 0.01 || (b.kind === 'station' && Math.abs(p[1] - (-64)) < 8);
    }
    if (!ok && b.kind !== 'service') noRoute.push(b.id); // engine servicing is reached from its track
  }
  for (const id of noRoute) fail('lots', `${id}: no route within 14 m of its door`);
  // walks: building decks are the walk; joining modules leave no gap or overlap; 12 m clear; doors on decks; open frontage clear
  const wc = walkChecks(plan); for (const m of wc.fails) fail('lots', m); out.lots.walks = wc.measured;
  // no same model side by side along Main Street (a row of brick blocks is one design: mid blocks side by side)
  for (const side of ['N', 'S']) {
    const row = plan.buildings.filter(b => b.district === 'main' && b.side === side).sort((a, b) => a.x - b.x);
    for (let i = 1; i < row.length; i++) if (row[i].model === row[i - 1].model && !isBrick(row[i].model) && row[i].rect[0] - row[i - 1].rect[2] < 3) fail('lots', `${row[i - 1].id} and ${row[i].id} share ${row[i].model}`);
  }
  // wagons reach the freight areas: a road or track within 6 m
  for (const a of plan.areas.filter(a => /freight|industrial|servicing/.test(a.id))) {
    const d = Math.min(...plan.lines.filter(l => ['road', 'street', 'track'].includes(l.kind)).flatMap(L => L.pts.map(p => rectDist(a.rect, p))));
    if (d > 6) fail('lots', `${a.id}: no wagon route within 6 m (${r2(d)} m)`);
  }
  // models: every placed model is in the verified package
  const missing = [...new Set(plan.buildings.map(b => b.model))].filter(id => !caps[id]);
  if (missing.length) fail('lots', `not in package ${active.version}: ${missing.join(', ')}`);
  out.lots.entrancesBlocked = blocked; out.lots.noRoute = noRoute.length; out.lots.walkRuns = plan.walks.runs.length;
}

for (const p of parts) if (out[p] && !out[p].failures) out[p].pass = true;
out.pass = !fails.length;
writeFileSync(new URL('./check-frontier-results.json', import.meta.url), JSON.stringify(out, null, 1));
for (const p of parts) console.log(`${p}: ${out[p]?.failures ? 'FAIL ' + out[p].failures.slice(0, 4).join(' | ') + (out[p].failures.length > 4 ? ` (+${out[p].failures.length - 4})` : '') : 'pass'}`);
process.exitCode = fails.length ? 1 : 0;
