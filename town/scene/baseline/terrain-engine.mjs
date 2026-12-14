// Camera-aligned ground axes are orthogonal and have equal units in both directions.
// The origin is the projected world origin, in native display pixels.
export function groundToScreen(x, y, origin = [0, 0]) {
  return [origin[0] + x, origin[1] + y / 2];
}
export function screenToGround(x, y, origin = [0, 0]) {
  return [x - origin[0], 2 * (y - origin[1])];
}
export function tileToGround(u, v) {
  return [32 * (u - v), 32 * (u + v)];
}

// Compile one or more ground-space rings. Even–odd containment supports holes.
export function preparePath(rings, {closed = true} = {}) {
  const segments = [];
  for (const ring of rings) {
    if (ring.length < (closed ? 3 : 2)) throw Error('Insufficient ground vertices');
    for (let i = 0; i < ring.length - (closed ? 0 : 1); i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % ring.length];
      const dx = bx - ax, dy = by - ay, length2 = dx * dx + dy * dy;
      if (length2) segments.push({ax, ay, bx, by, dx, dy, length2});
    }
  }
  if (!segments.length) throw Error('Empty ground path');
  return {segments, closed};
}
export function sampleGround(path, x, y) {
  let inside = false, best = Infinity, qx = 0, qy = 0, nearest, fraction = 0;
  for (const s of path.segments) {
    if (path.closed && (s.ay > y) !== (s.by > y) && x < s.ax + (y - s.ay) * s.dx / s.dy) inside = !inside;
    const t = Math.max(0, Math.min(1, ((x-s.ax)*s.dx + (y-s.ay)*s.dy) / s.length2));
    const px = s.ax + t*s.dx, py = s.ay + t*s.dy;
    const square = (x-px)**2 + (y-py)**2;
    if (square < best) {best = square; nearest = s; fraction = t; qx = px; qy = py;}
  }
  const magnitude = Math.sqrt(best), sign = inside ? 1 : -1, length = Math.sqrt(nearest.length2);
  return {d: sign*magnitude, qx, qy, ny: magnitude ? sign*(y-qy)/magnitude : 0,
    tx: nearest.dx/length, ty: nearest.dy/length, fraction, segment: nearest};
}
export function samplePixel(path, column, row, origin) {
  const [x,y] = screenToGround(column + 0.5, row + 0.5, origin);
  return {x,y,...sampleGround(path,x,y)};
}
// Return a palette index, or null to leave the current ground material visible.
export function waterBand(s, rules, palette, {shelf, wet, lip, random, glint, crisp = false}) {
  const w = rules.water, widths = rules.dither.transitionFullWidthGround;
  const crossed = (edge, span) => {
    if (crisp) return s.d >= edge;
    const t = Math.max(0, Math.min(1, (s.d-edge)/span + .5));
    return random < t*t*(3-2*t);
  };
  if (s.d < 0) return s.ny > .19 && crossed(-lip,widths.bankLip) ? palette.indexOf(w.bankLip[0]) : null;
  const [shallow, middle, deep] = w.depthStops;
  if (!crossed(wet,widths.wetLine) && glint) return palette.indexOf(w.wetLine[1]);
  if (crossed(shelf*deep.distanceOverShelf,widths.deep)) return deep.colorIndex;
  return crossed(shelf*middle.distanceOverShelf,widths.shallow) ? middle.colorIndex : shallow.colorIndex;
}

// Sample a repeating RGBA terrain material using the inverse-projected position.
// Upright buildings and character layers use their own native sprite coordinates.
export function sampleSurface(image, groundX, groundY) {
  const wrap = (v,n) => ((Math.floor(v)%n)+n)%n;
  const offset = 4*(wrap(groundY,image.height)*image.width + wrap(groundX,image.width));
  return image.data.subarray(offset,offset+4);
}

// Classify a fan pixel in the same metric as the coast. A null result leaves
// the substrate visible; "base" samples the tailings material at (x,y).
export function fanBand(s, x, y, rules, {source, downslope = [1,0], random, grain}) {
  if (s.d < 0) return null;
  const dx=x-source[0], dy=y-source[1];
  const a=Math.atan2(dy,dx)-Math.atan2(downslope[1],downslope[0]), r=Math.hypot(dx,dy);
  const [min,max]=rules.tailings.toeWidthGround, toe=min+(max-min)*(.5+.5*Math.sin(a*10+1));
  const t=Math.min(1,Math.max(0,(s.d-toe*.42)/rules.dither.transitionFullWidthGround.tailingsToe+.5));
  if (random >= t*t*(3-2*t)) return random<.5 ? rules.tailings.toe[0] : null;
  if (s.d<toe && random>.87) return rules.tailings.toe[0];
  const ridge=Math.sin(14*a+r*.009+.7*Math.sin(r*.024))+.32*Math.sin(a*31+.4);
  if (ridge>.82 && grain>.36) return rules.tailings.litChips[0];
  if (ridge<-.60 && grain>.26) return ridge<-1.04 ? rules.tailings.shadowChips[0] : rules.tailings.fines[1];
  return 'base';
}
