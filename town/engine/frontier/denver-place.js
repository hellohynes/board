// Which block each Area gets and where each building stands on it. Pure: the Denver layout (denver-site.js) and the efforts
// town (efforts.js, the 5/20/40/80 rule) in, positions out. The page draws them and the checks measure them.
//
// An Area is a district: one block (twelve lots). Districts take blocks in the order they appeared (the Area whose first effort is
// oldest stands nearest the square), so a block's neighbor never changes when a newer Area arrives. The near bank fills first;
// the far bank is held until it is full (denver.js). A building stands on its lots, inset so two never touch.
import { vOf, RULE } from './denver.js';

const INSET = 0.5;                                                     // meters between a building's wall and its lot line

// the local (along u, along v) box of a set of lots on a block, in meters from the block's origin
export function lotsBox(slot, lots) {
  const [L, D] = slot.size, rowD = (D - RULE.lanes) / 2, perRow = 6;
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (const i of lots) {
    const row = i >= perRow ? 1 : 0, col = i - row * perRow, lb0 = row * (rowD + RULE.lanes);
    a0 = Math.min(a0, L * col / perRow); a1 = Math.max(a1, L * (col + 1) / perRow); b0 = Math.min(b0, lb0); b1 = Math.max(b1, lb0 + rowD);
  }
  return { a0, a1, b0, b1 };
}
const toWorld = (slot, a, b) => { const v = vOf(slot.u); return [slot.o[0] + slot.u[0] * a + v[0] * b, slot.o[1] + slot.u[1] * a + v[1] * b]; };

// the building's footprint: four corners (counter-clockwise in local u, v), its center, its yaw (the block's) and size in meters
export function footprint(slot, lots) {
  const { a0, a1, b0, b1 } = lotsBox(slot, lots), A0 = a0 + INSET, A1 = a1 - INSET, B0 = b0 + INSET, B1 = b1 - INSET;
  return { poly: [toWorld(slot, A0, B0), toWorld(slot, A1, B0), toWorld(slot, A1, B1), toWorld(slot, A0, B1)], center: toWorld(slot, (A0 + A1) / 2, (B0 + B1) / 2), rot: Math.atan2(slot.u[1], slot.u[0]), size: [A1 - A0, B1 - B0] };
}

// the blocks the town can stand on: the near bank by distance to the square, then the far bank
export const slotOrder = layout => [...layout.slots].sort((p, q) => (p.bank === q.bank ? 0 : p.bank === 'near' ? -1 : 1) || p.distM - q.distM || p.key.localeCompare(q.key));

// town: the efforts town (townFromEfforts / loadTown). layout: denverLayout.
// Returns { districts: [{ area, areaName, slot, bank, prs, step }], buildings: [{ ...building, slotKey, footprint, height }], unplaced: [area ids with no block] }
export function placeTown(town, layout) {
  const oldest = new Map(), list = town.list || [];
  for (const e of list) { const k = e.area ?? 'unassigned', t = e.createdAt || '9999', cur = oldest.get(k); if (cur === undefined || t < cur) oldest.set(k, t); }
  const blocks = [...town.blocks].sort((p, q) => String(oldest.get(p.area) ?? '9999').localeCompare(String(oldest.get(q.area) ?? '9999')) || p.area.localeCompare(q.area));
  const slots = slotOrder(layout), districts = [], buildings = [], unplaced = [];
  blocks.forEach((bl, i) => {
    const slot = slots[i];
    if (!slot) { unplaced.push(bl.area); return; }
    const mine = town.buildings.filter(b => b.area === bl.area);
    districts.push({ area: bl.area, areaName: mine[0]?.areaName || bl.area, slot, bank: slot.bank, prs: bl.prs, step: bl.step });
    for (const b of mine) buildings.push({ ...b, slotKey: slot.key, footprint: footprint(slot, b.lots), height: b.h });
  });
  return { districts, buildings, unplaced };
}
