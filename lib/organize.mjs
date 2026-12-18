// The Organize page's read: every effort sorted into the draft areas of organize/draft-areas.json, with its card counts and the live cards
// that name its stream but sit in no effort. Read only: no write, no op. The sorting is a suggestion and is never stored (the efforts.area
// column means the login org). A live card is one that is not archived, not done and not merged.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EFFORT_WINDOW_DAYS } from './efforts.mjs';

export const DRAFT_AREAS_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'organize', 'draft-areas.json');
export const KEEP_DAYS = 14; // how long Keep hides the quiet flag
const DAY = 864e5;
const LIVE = 't.archived_at IS NULL AND t.done_at IS NULL AND t.merged_into IS NULL';

const readAreas = file => JSON.parse(readFileSync(file, 'utf8'));
export const organizeAreaIds = (file = DRAFT_AREAS_FILE) => readAreas(file).areas.map(a => a.id);
const ms = v => { const t = Date.parse(v || ''); return Number.isNaN(t) ? null : t; };
const newest = (a, b) => (ms(b) != null && (ms(a) == null || ms(b) > ms(a)) ? b : a);
const card = r => ({ id: r.id, title: r.title, kind: r.item_kind || r.kind || null });

// effort id -> area id, for every effort that is not merged away: the area a person saved, else the draft file's, else Unsorted. A milestone takes its
// parent's area (it has no row of its own). This is the same rule buildOrganize applies; /api/state puts it on each card as `area`.
export function effortAreaMap(db, file = DRAFT_AREAS_FILE) {
  const draft = readAreas(file), known = new Set(draft.areas.map(a => a.id));
  const unsortedId = known.has(draft.unsortedArea) ? draft.unsortedArea : draft.areas[draft.areas.length - 1].id;
  const draftArea = new Map();
  for (const a of draft.areas) for (const item of a.efforts) if (!draftArea.has(item.id)) draftArea.set(item.id, a.id);
  const rows = db.prepare('SELECT id, parent_id, organize_area FROM efforts WHERE merged_into IS NULL').all(), byId = new Map(rows.map(e => [e.id, e]));
  const areaOf = e => (e.organize_area && known.has(e.organize_area) ? e.organize_area : null) || draftArea.get(e.id) || unsortedId;
  const out = new Map();
  for (const e of rows) { const top = e.parent_id && byId.has(e.parent_id) ? byId.get(e.parent_id) : e; out.set(e.id, areaOf(top)); }
  return out;
}

// -> { suggested, asOf, quietDays, counts, areas: [{ id, name, efforts: [row] }], noEffortNoStream: [card], streamWithoutEffort: [card] }
// row: { id, title, state, stateReason, area, areaSaved, tags, tagsSaved, liveCards, totalCards, lastActivity, quiet, keptUntil, unplaced: [card], milestones: [...] }
// areaSaved / tagsSaved say whether the value is one a person saved (true) or still the draft file's suggestion (false). `suggested` is true while any
// shown effort still rests on a suggestion. An effort merged into another is not listed (its cards and tags moved).
// An effort that has a parent is a milestone of that parent (the board-rebuild phases), not a row of its own; the parent's counts include its milestones.
export function buildOrganize(db, { now = new Date(), file = DRAFT_AREAS_FILE, quietDays = EFFORT_WINDOW_DAYS } = {}) {
  const draft = readAreas(file);
  const efforts = db.prepare('SELECT id, title, state, state_reason, parent_id, organize_area, quiet_until FROM efforts WHERE merged_into IS NULL ORDER BY id').all();
  const ids = new Set(efforts.map(e => e.id));
  const tagRows = db.prepare('SELECT effort, tag FROM effort_tags ORDER BY tag').all();
  const stored = new Map();
  for (const r of tagRows) { if (!stored.has(r.effort)) stored.set(r.effort, []); stored.get(r.effort).push(r.tag); }

  const perEffort = new Map(db.prepare(`SELECT t.effort_id AS id, COUNT(*) AS total, SUM(CASE WHEN ${LIVE} THEN 1 ELSE 0 END) AS live, MAX(t.updated_at) AS last
    FROM tasks t WHERE t.effort_id IS NOT NULL GROUP BY t.effort_id`).all().map(r => [r.id, r]));
  const unplacedRows = db.prepare(`SELECT t.id, t.title, t.kind, t.item_kind, t.stream_id FROM tasks t WHERE t.effort_id IS NULL AND ${LIVE} ORDER BY t.updated_at DESC, t.id`).all();
  const byStream = new Map(), noStream = [], streamNoEffort = [];
  for (const t of unplacedRows) {
    if (t.stream_id == null) noStream.push(card(t));
    else if (ids.has(t.stream_id)) { if (!byStream.has(t.stream_id)) byStream.set(t.stream_id, []); byStream.get(t.stream_id).push(card(t)); }
    else streamNoEffort.push({ ...card(t), stream: t.stream_id });
  }

  const own = id => { const r = perEffort.get(id); return { liveCards: r ? r.live : 0, totalCards: r ? r.total : 0, lastActivity: r ? r.last || null : null }; };
  const phasesOf = new Map();
  for (const e of efforts) if (e.parent_id && ids.has(e.parent_id)) { if (!phasesOf.has(e.parent_id)) phasesOf.set(e.parent_id, []); phasesOf.get(e.parent_id).push(e); }
  const isPhase = e => !!(e.parent_id && ids.has(e.parent_id));
  const cutoff = now.getTime() - quietDays * DAY;

  const row = (e, { area, areaSaved, draftTags }) => {
    const me = own(e.id), miles = (phasesOf.get(e.id) || []).map(p => ({ id: p.id, title: p.title, state: p.state, ...own(p.id) }));
    const sum = miles.reduce((a, m) => ({ liveCards: a.liveCards + m.liveCards, totalCards: a.totalCards + m.totalCards, lastActivity: newest(a.lastActivity, m.lastActivity) }), me);
    const last = ms(sum.lastActivity);
    const unplaced = byStream.get(e.id) || [];
    const saved = stored.get(e.id) || [], kept = ms(e.quiet_until) != null && ms(e.quiet_until) > now.getTime();
    return {
      id: e.id, title: e.title, state: e.state, stateReason: e.state_reason || null,
      area, areaSaved, tags: saved.length ? saved : draftTags, tagsSaved: saved.length > 0,
      ...sum, quiet: e.state === 'open' && !kept && (last == null || last < cutoff), keptUntil: kept ? e.quiet_until : null, unplaced, milestones: miles,
    };
  };

  // Where each effort sits: the area a person saved, else the draft file's, else Unsorted. Rows keep the draft file's order, the rest follow by id.
  const known = new Set(draft.areas.map(a => a.id));
  const unsortedId = known.has(draft.unsortedArea) ? draft.unsortedArea : draft.areas[draft.areas.length - 1].id;
  const draftAt = new Map();
  for (const a of draft.areas) for (const item of a.efforts) if (!draftAt.has(item.id)) draftAt.set(item.id, { area: a.id, tags: item.tags || [], order: draftAt.size });
  const areas = draft.areas.map(a => ({ id: a.id, name: a.name, efforts: [] }));
  const areaById = new Map(areas.map(a => [a.id, a]));
  const sorted = efforts.filter(e => !isPhase(e)).sort((x, y) => ((draftAt.get(x.id) || {}).order ?? Infinity) - ((draftAt.get(y.id) || {}).order ?? Infinity) || (x.id < y.id ? -1 : 1));
  for (const e of sorted) {
    const d = draftAt.get(e.id), savedArea = e.organize_area && known.has(e.organize_area) ? e.organize_area : null;
    const area = savedArea || (d && d.area) || unsortedId;
    areaById.get(area).efforts.push(row(e, { area, areaSaved: !!savedArea, draftTags: d ? d.tags : [] }));
  }

  const all = areas.flatMap(a => a.efforts);
  const counts = {
    efforts: all.length,
    noLiveCard: all.filter(r => (r.state === 'open' || r.state === 'parked') && r.liveCards === 0).length,
    quiet: all.filter(r => r.quiet).length,
    unplacedCards: unplacedRows.length,
    cardsNoStream: noStream.length,
    milestones: all.reduce((n, r) => n + r.milestones.length, 0),
  };
  return { suggested: all.some(r => !r.areaSaved), asOf: now.toISOString(), quietDays, keepDays: KEEP_DAYS, counts, areas, noEffortNoStream: noStream, streamWithoutEffort: streamNoEffort };
}
