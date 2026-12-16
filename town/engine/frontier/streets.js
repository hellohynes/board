// Street graph and access for the town structure proposal (round 3, review L2). Proposal only; builds nothing.
// Streets, rear lanes, walks and the freight road are polylines. The graph splits every one of them at real
// intersections (crossings and T junctions), so a route can only turn where two streets meet. Access is shortest paths
// on that graph: a walk from each occupied entrance to the civic square, and a delivery from the freight entrance that
// never uses an edge on the passenger forecourt. A street piece that does not connect gives no route and fails.

const EPS = 0.05;
const key = (x, z) => `${Math.round(x * 20)},${Math.round(z * 20)}`;

// where segment ab meets segment cd: params along ab (t) and cd (u), or null; touching ends count
function meet(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-12) return null;                                       // parallel: overlaps are not junctions
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
  const lt = EPS / Math.hypot(...r), lu = EPS / Math.hypot(...s);
  return t >= -lt && t <= 1 + lt && u >= -lu && u <= 1 + lu ? { t: Math.min(1, Math.max(0, t)), u: Math.min(1, Math.max(0, u)) } : null;
}

// ways: [{ id, kind: 'street' | 'lane' | 'walk' | 'freight', pts: [[x, z], ...], forecourt?: true }]
export function buildGraph(ways) {
  const segs = ways.flatMap(w => w.pts.slice(1).map((b, i) => ({ way: w, a: w.pts[i], b, cuts: [0, 1] })));
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const m = meet(segs[i].a, segs[i].b, segs[j].a, segs[j].b); if (!m) continue;
    segs[i].cuts.push(m.t); segs[j].cuts.push(m.u);
  }
  const nodes = [], index = new Map(), edges = [];
  const node = (x, z) => { const k = key(x, z); if (!index.has(k)) { index.set(k, nodes.length); nodes.push({ x, z }); } return index.get(k); };
  for (const s of segs) {
    const ts = [...new Set(s.cuts.map(t => +t.toFixed(6)))].sort((p, q) => p - q);
    const at = t => [s.a[0] + (s.b[0] - s.a[0]) * t, s.a[1] + (s.b[1] - s.a[1]) * t];
    for (let k = 1; k < ts.length; k++) {
      const p = at(ts[k - 1]), q = at(ts[k]), len = Math.hypot(q[0] - p[0], q[1] - p[1]); if (len < EPS) continue;
      edges.push({ a: node(...p), b: node(...q), len, kind: s.way.kind, way: s.way.id, forecourt: !!s.way.forecourt });
    }
  }
  return { nodes, edges };
}

// join point p to the nearest edge whose kind is in `kinds`, within maxD m: split that edge at the foot of the
// perpendicular and add a short walk spur from p. Returns p's node, or null when nothing is near enough.
export function attach(g, p, kinds, maxD, kind = 'walk') {
  let best = null;
  g.edges.forEach((e, i) => {
    if (!kinds.includes(e.kind)) return;
    const A = g.nodes[e.a], B = g.nodes[e.b], dx = B.x - A.x, dz = B.z - A.z, t = Math.max(0, Math.min(1, ((p[0] - A.x) * dx + (p[1] - A.z) * dz) / (dx * dx + dz * dz)));
    const f = [A.x + dx * t, A.z + dz * t], d = Math.hypot(p[0] - f[0], p[1] - f[1]);
    if (d <= maxD && (!best || d < best.d)) best = { i, t, f, d };
  });
  if (!best) return null;
  const e = g.edges[best.i], add = (x, z) => { const k = key(x, z); const n = g.nodes.findIndex(q => key(q.x, q.z) === k); if (n >= 0) return n; g.nodes.push({ x, z }); return g.nodes.length - 1; };
  let foot = e.a;
  if (best.t > 1e-6 && best.t < 1 - 1e-6) {
    foot = add(...best.f); const tail = { ...e, a: foot, len: e.len * (1 - best.t) };
    g.edges[best.i] = { ...e, b: foot, len: e.len * best.t }; g.edges.push(tail);
  } else if (best.t >= 1 - 1e-6) foot = e.b;
  const me = add(...p); if (me !== foot) g.edges.push({ a: me, b: foot, len: best.d, kind, way: 'spur', forecourt: false });
  return me;
}

// Dijkstra from `from` over the edges `ok` allows: distance to every node (Infinity when unreachable)
export function reach(g, from, ok) {
  const adj = g.nodes.map(() => []); g.edges.forEach(e => { if (ok(e)) { adj[e.a].push([e.b, e.len]); adj[e.b].push([e.a, e.len]); } });
  const dist = new Float64Array(g.nodes.length).fill(Infinity), done = new Uint8Array(g.nodes.length);
  if (from === null) return dist;
  dist[from] = 0;
  for (;;) {
    let u = -1; for (let i = 0; i < dist.length; i++) if (!done[i] && dist[i] < Infinity && (u < 0 || dist[i] < dist[u])) u = i;
    if (u < 0) return dist;
    done[u] = 1; for (const [v, w] of adj[u]) if (dist[u] + w < dist[v]) dist[v] = dist[u] + w;
  }
}

export const WALK = e => e.kind !== 'freight';                                   // people walk the street sidewalks, lanes, walks
export const DELIVER = e => (e.kind === 'street' || e.kind === 'lane' || e.kind === 'freight' || e.kind === 'frontage') && !e.forecourt;

// every entrance: { id, at: [x, z] }; square and freight: points joined to the graph like the entrances
export function accessCheck(ways, { entrances, square, freight, maxD = 8 }) {
  const g = buildGraph(ways);
  const sq = attach(g, square, ['walk', 'street'], maxD), fr = attach(g, freight, ['freight', 'street'], maxD, 'freight');
  const at = entrances.map(en => attach(g, en.at, ['street', 'lane'], maxD, 'frontage'));   // the lot's own front path
  const walk = reach(g, sq, WALK), deliver = reach(g, fr, DELIVER), m = v => (v === Infinity ? null : +v.toFixed(1));
  const rows = entrances.map((en, i) => {
    const n = at[i]; if (n === null) return { id: en.id, ok: false, walkM: null, deliveryM: null, why: 'no street within reach' };
    const w = walk[n], d = deliver[n];
    return { id: en.id, ok: w < Infinity && d < Infinity, walkM: m(w), deliveryM: m(d), why: w === Infinity ? 'no walk to the square' : d === Infinity ? 'no delivery route off the forecourt' : null };
  });
  const ends = g.nodes.map((_, i) => g.edges.filter(e => (e.a === i || e.b === i) && e.way !== 'spur' && (e.kind === 'street')).length).map((c, i) => c === 1 ? i : -1).filter(i => i >= 0);
  return { rows, failing: rows.filter(r => !r.ok), graph: { nodes: g.nodes.length, edges: g.edges.length }, deadEnds: ends.map(i => [+g.nodes[i].x.toFixed(1), +g.nodes[i].z.toFixed(1)]) };
}
