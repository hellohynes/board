// Routes outside the plats at the default view: share of length running within 3 degrees of the tile grid's axes,
// the longest stretch within 0.75 m of a straight chord, mean grade; and street length drawn at full width.
(async () => {
  const { regionNetwork } = await import('/town/engine/terrain-gen.js');
  const R = window.townReview, S = R.S, g = S.terrain.ground.ground, net = regionNetwork(S.layout);
  const TM = 3, rects = S.layout.all.map(t => [t.origin[0] * TM, t.origin[1] * TM, (t.origin[0] + 24) * TM, (t.origin[1] + 24) * TM]);
  const inPlat = (x, z) => rects.some(r => x > r[0] + 4 && x < r[2] - 4 && z > r[1] + 4 && z < r[3] - 4);
  let len = 0, axisLen = 0, climb = 0, longest = 0, runs = [];
  for (const L of net.lines.filter(l => ['road', 'trail', 'track'].includes(l.kind))) {
    const runs = []; let cur = []; for (const p of L.pts) { if (inPlat(p[0], p[1])) { if (cur.length) runs.push(cur); cur = []; } else cur.push(p); } if (cur.length) runs.push(cur); for (const P of runs) {
    for (let i = 1; i < P.length; i++) {
      const dx = P[i][0] - P[i - 1][0], dz = P[i][1] - P[i - 1][1], l = Math.hypot(dx, dz); if (l > 4 || l < 1e-6) continue;
      len += l; const a = Math.abs(Math.atan2(dz, dx)) % (Math.PI / 2), off = Math.min(a, Math.PI / 2 - a);
      if (off < 3 * Math.PI / 180) axisLen += l;
      climb += Math.abs(g(P[i][0], P[i][1]) - g(P[i - 1][0], P[i - 1][1]));
    }
    // longest run that stays within 0.75 m of its chord
    let s = 0;
    for (let e = 2; e < P.length; e++) {
      const ok = () => { const a = P[s], b = P[e], cl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; for (let k = s + 1; k < e; k++) if (Math.abs((P[k][0] - a[0]) * (b[1] - a[1]) - (P[k][1] - a[1]) * (b[0] - a[0])) / cl > 0.75) return false; return true; };
      while (!ok()) s++;
      if (Math.hypot(P[e][0] - P[s][0], P[e][1] - P[s][1]) < 5) continue;
      longest = Math.max(longest, Math.hypot(P[e][0] - P[s][0], P[e][1] - P[s][1]));
    }
  }}
  const lots = S.layout.all.flatMap(t => (t.kind === 'seat' ? t.institutions : [...t.units, ...t.overflow]).map(l => [(t.origin[0] + l.u[0]) * TM, (t.origin[1] + l.v[0]) * TM, (t.origin[0] + l.u[1]) * TM, (t.origin[1] + l.v[1]) * TM]));
  const nearLot = (x, z) => lots.some(r => Math.hypot(x - Math.max(r[0], Math.min(x, r[2])), z - Math.max(r[1], Math.min(z, r[3]))) < 12);
  let emptyWide = 0, emptyWideOld = 0, s2e = 0, s2eo = 0;
  for (const L of net.lines.filter(l => l.kind === 'street')) { const n = L.pts.length - 1; L.pts.forEach((p, k) => { if (k === 0) return; const wide = (L.halves?.[k] ?? L.half) > 3, oldWide = Math.min(k, n - k) >= 5; if (wide) emptyWide++; if (oldWide) emptyWideOld++; if (L.id.startsWith('street2') && !nearLot(p[0], p[1])) { if (wide) s2e++; if (oldWide) s2eo++; } }); }
  return { wideStreetM: emptyWide, wideStreetM_oldRule: emptyWideOld, street2WideAwayFromLotsM: s2e, street2WideAwayFromLotsM_oldRule: s2eo, routeLenM: Math.round(len), axisAlignedShare: +(axisLen / len).toFixed(3), longestStraightM: Math.round(longest), meanGrade: +(climb / len).toFixed(3), lines: net.lines.filter(l => ['road', 'trail', 'track'].includes(l.kind)).length };
})()
