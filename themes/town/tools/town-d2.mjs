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
