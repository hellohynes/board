// The Denver town's real data: the board's efforts list (GET /api/town/efforts) turned into buildings by the building rule
// (engine/frontier/building-rule.js). Pure apart from loadTown's fetch and optional store, so a node check can run it.
//   townFromEfforts(list)  -> { buildings, blocks, reached, byEffort, dropped }
//   loadTown({ fetchJson, sample, store }) -> the same plus { source: 'live' | 'sample', note }
// Choices: an effort that serves another (parentId) shares the parent's building and its merged PRs count toward it (rule b).
// An open or paused effort always has a building. A closed effort (done or archived) has one only if it merged PRs: work that
// shipped keeps its building. A closed effort with no merged PRs gets none, unless a sub-effort that did stand under it keeps it.
// A building never shrinks: merged PRs are only ever counted up, and the steps a block reached before are passed back as `prior`.
import { buildingRule, STEPS } from './engine/frontier/building-rule.js';

export const EFFORTS_URL = '/api/town/efforts';
export const REACHED_KEY = 'town.reached';

const LIVE = new Set(['active', 'paused']);

// which efforts stand: ids, in list order
export function keptEfforts(list) {
  const byId = new Map(list.map(e => [e.id, e])), kept = new Set(list.filter(e => LIVE.has(e.state) || (e.mergedPrs || 0) > 0).map(e => e.id));
  for (const e of list) if (kept.has(e.id) && e.parentId && byId.has(e.parentId)) kept.add(e.parentId);
  return kept;
}

export function townFromEfforts(list, { prior = {} } = {}) {
  const kept = keptEfforts(list), byId = new Map(list.map(e => [e.id, e]));
  const efforts = list.filter(e => kept.has(e.id)).map(e => ({ id: e.id, name: e.title, area: e.area ?? undefined, state: e.state, mergedPrs: e.mergedPrs || 0, createdAt: e.createdAt || '', parentId: kept.has(e.parentId) ? e.parentId : null }));
  const { blocks, reached } = buildingRule(efforts, { prior });
  const kids = new Map(); for (const e of efforts) if (e.parentId) (kids.get(e.parentId) || kids.set(e.parentId, []).get(e.parentId)).push(e.id);
  const areaName = a => (list.find(e => e.area === a && e.areaName) || {}).areaName || a;
  const buildings = [], byEffort = new Map();
  for (const b of blocks) for (const bl of b.buildings) {
    // the efforts that stand in this building: each one with the sub-efforts that serve it
    const members = bl.effortIds.flatMap(id => [id, ...(kids.get(id) || [])]).map(id => byId.get(id));
    const single = bl.effortIds.length === 1;
    const out = { ...bl, area: b.area, areaName: areaName(b.area), name: single ? byId.get(bl.effortIds[0]).title : `${areaName(b.area)} ${bl.step}`, shared: members.length > 1, members };
    buildings.push(out); for (const m of members) byEffort.set(m.id, out.id);
  }
  return { buildings, blocks, reached, byEffort, dropped: list.filter(e => !kept.has(e.id)).map(e => e.id), overflow: blocks.flatMap(b => b.overflow) };
}

// The sample's efforts in the endpoint's shape, so the same adapter draws either source.
export function sampleToList(sample, areas = {}) {
  return sample.efforts.map(e => ({
    id: e.id, title: e.name, code: null, area: areas[e.id] ?? null, areaName: null, state: e.state === 'closed' ? 'closed' : e.state === 'paused' ? 'paused' : 'active',
    mergedPrs: e.mergedPrs || 0, tasks: 0, parentId: e.parentId || null, createdAt: e.createdAt || null,
  }));
}

const validList = d => d && d.ok === true && Array.isArray(d.efforts) && d.efforts.every(e => e && typeof e.id === 'string' && typeof e.title === 'string' && Number.isFinite(e.mergedPrs));

export async function loadTown({ fetchJson, sample, areas = {}, store = null } = {}) {
  let prior = {}; try { prior = JSON.parse((store && store.getItem(REACHED_KEY)) || '{}') || {}; } catch (e) { prior = {}; }
  let list, source = 'live', note = null;
  try {
    const d = await fetchJson(EFFORTS_URL);
    if (!validList(d)) throw new Error('unexpected answer');
    list = d.efforts;
  } catch (err) {
    source = 'sample'; note = `Could not read the board's efforts (${err.message}). Showing sample data instead.`;
    list = sampleToList(sample, areas); prior = {};
  }
  const town = townFromEfforts(list, { prior });
  // the steps reached are only remembered from real data, and only ever raised
  if (source === 'live' && store) { try { store.setItem(REACHED_KEY, JSON.stringify(Object.fromEntries(Object.entries(town.reached).map(([a, i]) => [a, Math.max(i, prior[a] ?? 0)])))); } catch (e) { /* storage full or blocked: the rule still holds for this visit */ } }
  return { ...town, list, source, note };
}

export { STEPS };
