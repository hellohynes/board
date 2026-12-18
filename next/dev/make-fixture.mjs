// Turns a saved GET /api/state (any engine) into a five-stage payload for the review server: node dev/make-fixture.mjs <saved-state.json> <out.json>
// It does the engine's mapping (doc 354: old column -> stage, old label -> new label, activity) so the page is shown what the new server sends, not what the page maps itself.
// Done cards older than 24 hours are marked archived, as the Done auto-archive would do with its default.
// With a saved GET /api/organize as a third argument, each card gets `area` (its effort's), as the server now sends it.
import { readFileSync, writeFileSync } from 'node:fs';

const [src, out, organizeFile] = process.argv.slice(2);
if (!src || !out) { console.error('usage: node dev/make-fixture.mjs <saved-state.json> <out.json> [saved-organize.json]'); process.exit(2); }
const p = JSON.parse(readFileSync(src, 'utf8'));

const COL = { idle: 'todo', building: 'progress', responding: 'progress', chief: 'progress', 'local-review': 'progress', needs: 'progress', waiting: 'blocked', blocked: 'blocked', ready: 'review', review: 'review', done: 'done' };
const LABEL = { 'Awaiting you': 'Needs decision', Mergeable: 'Ready to merge', Responding: 'Chief replying', 'With chief': 'Chief replying', Idle: 'Parked', Building: 'Working' };
const ACT = { building: 'working', responding: 'chief-replying', chief: 'chief-replying' };
const areaOf = {};
if (organizeFile) for (const a of JSON.parse(readFileSync(organizeFile, 'utf8')).areas || []) for (const e of a.efforts || []) { areaOf[e.id] = a.id; for (const m of e.milestones || []) areaOf[m.id] = a.id; }
const DAY = 864e5, now = Date.parse(p.serverTime || new Date().toISOString());

const map = c => {
  if (c.col === 'idle' && c.status === 'With chief') c = { ...c, col: 'chief' };
  const col = COL[c.col] || c.col, status = LABEL[c.status] || c.status;
  const activity = ACT[c.col] || (status === 'Working' ? 'working' : undefined);
  const o = { ...c, col, status, area: areaOf[c.effortId] || areaOf[c.stream] || null };
  if (activity) o.activity = activity;
  if (c.ownCol) o.ownCol = COL[c.ownCol] || c.ownCol;
  if (c.ownStatus) o.ownStatus = LABEL[c.ownStatus] || c.ownStatus;
  return o;
};
p.stages = [['todo', 'To Do', 10, 'bold'], ['progress', 'In Progress', 20, 'info'], ['blocked', 'Blocked', 30, 'critical'], ['review', 'Review', 40, 'brand'], ['done', 'Done', 50, 'bold']]
  .map(([id, name, sort, color]) => ({ id, name, kind: id, sort, color, builtin: true }));
let archived = 0;
p.board.cards = p.board.cards.map(map).map(c => {
  if (c.col === 'done' && !c.archived && c.colSince && now - Date.parse(c.colSince) > DAY) { archived += 1; return { ...c, archived: { at: new Date(now).toISOString(), by: 'system:done-archive', reason: 'Done for more than 24 hours', newActivity: false } }; }
  return c;
});
p.effortCards = (p.effortCards || []).map(map);
writeFileSync(out, JSON.stringify(p));
const by = {}; p.board.cards.filter(c => !c.archived).forEach(c => { by[c.col] = (by[c.col] || 0) + 1; });
console.log(`cards ${p.board.cards.length}, archived by Done rule ${archived}, live by stage`, by);
