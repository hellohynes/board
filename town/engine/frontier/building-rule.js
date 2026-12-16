// The one-town building rule (round 8, answer 1): efforts of one area share a block. Each effort starts as a house; as its
// merged PRs grow it becomes a shop (5), a brick block (20). When the block's merged PRs reach 40 the block's houses merge
// into one tower, and at 80 into a skyscraper. Height stops at 80. Growth never reverses: pass the steps a block reached
// before as `prior` and a block keeps the higher one. Pure; it places buildings on a block's 12 lots, not on the map.
// Floors and lights (one floor per effort, lit while it has a worker or an open PR) are not here yet.
import { RULE } from './denver.js';

// Graybox stand-ins sized to the asset prompt (footprints in lots of about 7.7 x 16 m; a skyscraper covers 3 lots in each row, across the lane)
const [LOT_W, LOT_D] = [RULE.block[0] / 6, (RULE.block[1] - RULE.lanes) / 2];
export const STEPS = [
  { id: 'house', from: 0, lots: [1, 1], h: 7 },
  { id: 'shop', from: 5, lots: [1, 1], h: 8 },
  { id: 'brick block', from: 20, lots: [2, 1], h: 15 },
  { id: 'tower', from: 40, lots: [3, 1], h: 30 },
  { id: 'skyscraper', from: 80, lots: [3, 2], h: 80 },
].map(s => ({ ...s, size: [+(s.lots[0] * LOT_W).toFixed(2), +(s.lots[1] * LOT_D + (s.lots[1] - 1) * RULE.lanes).toFixed(2)] }));
const MERGE_FROM = STEPS.findIndex(s => s.id === 'tower');       // a block at this step or above is one building
export const stepIndex = prs => STEPS.reduce((k, s, i) => (prs >= s.from ? i : k), 0);

// the area an effort belongs to: its own, else the stand-in table's, else the shared 'unassigned' block
export const areaOf = (e, table = {}) => e.area ?? table[e.id] ?? 'unassigned';

// efforts: the sample's list. Returns { blocks: [{ area, efforts, prs, step ('houses' until the block merges), merged, buildings, overflow }], reached }
// `reached` is the step index each area got to: hand it back as `prior` next time.
export function buildingRule(efforts, { areas = {}, prior = {} } = {}) {
  const kids = new Map(); for (const e of efforts) if (e.parentId) (kids.get(e.parentId) || kids.set(e.parentId, []).get(e.parentId)).push(e);
  const total = e => (e.mergedPrs || 0) + (kids.get(e.id) || []).reduce((t, k) => t + total(k), 0);     // sub-efforts are floors of their parent's building
  const byArea = new Map();
  for (const e of efforts.filter(e => !e.parentId)) { const a = areaOf(e, areas); (byArea.get(a) || byArea.set(a, []).get(a)).push(e); }
  const blocks = [], reached = {};
  for (const [area, list] of [...byArea].sort((p, q) => p[0].localeCompare(q[0]))) {
    list.sort((p, q) => p.createdAt.localeCompare(q.createdAt) || p.id.localeCompare(q.id));            // older ones stand nearer the square
    const prs = list.reduce((t, e) => t + total(e), 0), idx = Math.max(stepIndex(prs), prior[area] ?? 0), merged = idx >= MERGE_FROM, step = STEPS[idx];
    reached[area] = idx;
    const buildings = [], overflow = [];
    if (merged) buildings.push({ id: `${area}:${step.id}`, step: step.id, effortIds: list.map(e => e.id), prs, lots: footprintLots(step, 0, 0), size: step.size, h: step.h });
    else {
      let row = 0, col = 0;
      for (const e of list) {
        const own = total(e), s = STEPS[Math.min(stepIndex(own), MERGE_FROM - 1)], w = s.lots[0];
        if (col + w > 6) { row++; col = 0; }
        if (row > 1) { overflow.push(e.id); continue; }
        buildings.push({ id: e.id, step: s.id, effortIds: [e.id], prs: own, lots: footprintLots(s, row, col), size: s.size, h: s.h }); col += w;
      }
    }
    blocks.push({ area, efforts: list.map(e => e.id), prs, step: merged ? step.id : 'houses', merged, buildings, overflow });
  }
  return { blocks, reached };
}
// a block's lots number 0..5 along the first row and 6..11 along the second
const footprintLots = (s, row, col) => { const out = []; for (let r = 0; r < s.lots[1]; r++) for (let c = 0; c < s.lots[0]; c++) out.push((row + r) * 6 + col + c); return out; };
