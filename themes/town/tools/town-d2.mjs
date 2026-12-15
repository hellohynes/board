// The station parameters for layout D2 (round 3, Addenda 11 and 12), shared by town-plan-2.mjs and its tests, and the
// round 2 parameters in the same form, so each geometry check can show it failed before and passes now.
export const STRAIGHT = 153;                     // Addendum 12: "Keep the full 153 m straight. Do not shorten it to 53 m."
export const SOUTH = 30;                         // Addendum 12: "Move the station about 30 m south"
const tracks = [{ id: 'P1', dx: -8 }, { id: 'P2', dx: 0 }, { id: 'P3', dx: 4.5 }, { id: 'G', dx: 12.5, us: 10 }];
// round 3: the loco shed on a siding 8 m west of P1, its points 60 m from the buffer stops; the carriage shed on a
// siding 8 m east of G, its points 60 m along G. Both inside the straight, both first build (Addendum 12 answer 5).
export const D2 = { X: -11, zb: 60 + SOUTH, R: 60, legR: 60, plat: 45, after: STRAIGHT - 45, gapL: 2, dS: 16, tracks,
  sheds: [{ id: 'loco shed', from: 'P1', at: 60, side: -1, lat: 8, len: 30, first: true }, { id: 'carriage shed', from: 'G', at: 60, side: 1, lat: 8, len: 30, first: true }] };
// round 2 (commit b6cf040): 53 m straight, buffer stops at z 60, the loco siding off P1 2 m past its platform end
// (47 m), 4.5 m west; the carriage siding off the loco siding, 4.5 m further west
export const ROUND2 = { X: -11, zb: 60, R: 60, legR: 60, plat: 45, after: 8, gapL: 2, dS: 16, tracks,
  sheds: [{ id: 'loco shed', from: 'P1', at: 47, side: -1, lat: 4.5, len: 32, first: true }, { id: 'carriage shed', from: 'loco shed', at: 2, side: -1, lat: 4.5, len: 24 }] };

// round 4 (Addendum 13, Joshua's answer 1: option B): the station 80 m south of round 2, buffer stops at z 140; the full
// 153 m straight, the sheds and the turntable unchanged. Main Street (28 m past the buffer stops, z 168) has no room
// south of it on the map, so the civic square moves beside the depot, west of the station, on Main Street's north side.
export const SOUTH_B = 80;
export const D3 = { ...D2, zb: 60 + SOUTH_B, square: 'west' };
export const SITE = { x0: -168, x1: 168, z0: -186, z1: 186 };
// the civic square, 46 x 36 m: south of Main Street across from the depot (rounds 2 and 3), or one lattice column
// west of the station's column, north of Main Street (round 4). Main Street runs at z zb + 28, 12 m wide.
export function civicFor(P) {
  const COL = P.X + 2.25, MAIN = P.zb + 28, pitchA = 46 + 10;
  const r = P.square === 'west' ? [COL - 23 - pitchA, MAIN - 7 - 36, COL + 23 - pitchA, MAIN - 7] : [COL - 23, MAIN + 7, COL + 23, MAIN + 43];
  return { rect: r, center: [(r[0] + r[2]) / 2, (r[1] + r[3]) / 2], main: MAIN, north: P.square === 'west' };
}
// the moved creek (Joshua: it joins the river from the east bank). Round 3: from the east edge to the bank at z -131.
// Round 4: the east line now crosses the river at about z -146, so the creek comes in south of the line and joins the
// bank at z -98, beyond the crossing window's reach (core 10 m + ease 35 m). riverX(z): the river centerline's x at z.
export function creekFor(P, riverX) {
  const rj = riverX(-130), rjB = riverX(-98);
  return P.zb > 100 ? [[SITE.x1 + 6, -110], [rjB + 30, -102], [rjB + 4, -98]] : [[SITE.x1 + 6, -156], [rj + 40, -148], [rj + 18, -138], [rj + 4, -131]];
}
// Round 4: the station's head is at the south edge, so only Main Street crosses the railway, and freight may not use
// the depot forecourt. A 6 m goods lane on Main Street's south side, curbed off, takes deliveries past the depot.
export function goodsLane(P, forecourt, mainHalf = 6) {
  if (!(P.zb > 100)) return null;
  const MAIN = P.zb + 28, f0 = forecourt[0] - 4, f2 = forecourt[2] + 4, zl = MAIN + mainHalf + 3;
  return { id: 'goods lane past the forecourt', kind: 'freight', half: 3, pts: [[f0, MAIN], [f0, zl], [f2, zl], [f2, MAIN]] };
}
