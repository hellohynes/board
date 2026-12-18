import { normalizeStatus } from './stages.js';

// The one column list: this order is the board's order, left to right (top to bottom on a narrow screen).
// The ids match STAGE in lib/placement.mjs. The server's stages (editable in Settings) replace this list; it stays as the fallback when the server sends none.
export const COLS = [
  { id: 'todo', title: 'To Do', kind: 'todo', color: 'var(--dt-color-surface-bold)' },
  { id: 'progress', title: 'In Progress', kind: 'progress', color: 'var(--dt-color-surface-info-strong)' },
  { id: 'blocked', title: 'Blocked', kind: 'blocked', color: 'var(--dt-color-surface-critical-strong, var(--dt-color-surface-warning-strong))' },
  { id: 'review', title: 'Review', kind: 'review', color: 'var(--dt-color-surface-brand-strong)' },
  { id: 'done', title: 'Done', kind: 'done', color: 'var(--dt-color-surface-bold)', closedByDefault: true },
];

// The stage kinds automation targets, with the names Settings shows. Same set as STAGE_KINDS in lib/stages.mjs.
export const KIND_LABELS = { todo: 'To Do', progress: 'In Progress', blocked: 'Blocked', review: 'Review', done: 'Done' };
export const STAGE_KINDS = Object.keys(KIND_LABELS);

// A stage's saved color name -> the same CSS variables the hand list uses. Unknown names fall back to the bold surface.
export const STAGE_COLORS = {
  ai: 'var(--dt-color-surface-ai)',
  info: 'var(--dt-color-surface-info-strong)',
  warning: 'var(--dt-color-surface-warning-strong)',
  critical: 'var(--dt-color-surface-critical-strong, var(--dt-color-surface-warning-strong))',
  magenta: 'var(--dt-color-magenta-300)',
  brand: 'var(--dt-color-surface-brand-strong)',
  positive: 'var(--dt-color-surface-positive-strong)',
  bold: 'var(--dt-color-surface-bold)',
};
export const stageColor = color => STAGE_COLORS[color] || STAGE_COLORS.bold;

// The server's stages as board columns, ordered by sort: { id, title, kind, color, closedByDefault }.
// A stage of kind done starts closed, as Done always has. No stages (an older server, or the 4178 page before the first push) -> COLS.
export function stageCols(stages) {
  if (!Array.isArray(stages) || !stages.length) return COLS;
  return stages.slice().sort((a, b) => a.sort - b.sort || String(a.id).localeCompare(String(b.id)))
    .map(s => ({ id: s.id, title: s.name, name: s.name, kind: s.kind, color: stageColor(s.color), closedByDefault: s.kind === 'done' }));
}

// A card's one badge is its label (card.status), as DtBadge props. A label the table does not know draws as the default badge.
const DEFAULT = {};
export const BADGE = {
  'Working': { type: 'info' },
  'Chief replying': { type: 'ai' },
  'Needs decision': { type: 'warning' },
  'Needs a next step': { type: 'bulletin' },
  'Checks failing': { type: 'critical' },
  'Changes requested': { type: 'critical' },
  'Ready to merge': { type: 'positive' },
  'Blocked': { type: 'critical' },
  'Parked': DEFAULT,
  'Awaiting review': { type: 'bulletin' },
  'Local, not pushed': { type: 'bulletin' },
  'Approved, checks running': { type: 'info' },
  'Approved, checks failing': { type: 'critical' },
  'Approved, waiting for checks': { type: 'bulletin' },
  'Approved, not mergeable yet': { type: 'bulletin' },
  'Conflicts': { type: 'critical' },
  'Done': DEFAULT,
  'Answered': { type: 'positive' },
  'Closed, not merged': DEFAULT,
};
export const badgeFor = status => BADGE[normalizeStatus(status)] || DEFAULT;
// The label a stage already says in its title or its dot. A card whose badge would only repeat it shows no badge.
export const COL_STATUS = { todo: 'Parked', progress: 'Working', blocked: 'Blocked', review: 'Awaiting review', done: 'Done' };

// Whether a column is drawn open or as a narrow strip. `touched` is your click on its header (true or false), `mode` is its Columns-menu setting (show, auto, hide),
// `autoOpen` is whether an auto column had cards when the board first saw it. Nothing here takes the live card count, so a card arriving never changes the layout.
export function columnOpen({ touched, mode, closedByDefault, autoOpen }) {
  if (typeof touched === 'boolean') return touched;
  if (closedByDefault) return false;
  return mode === 'auto' ? !!autoOpen : true;
}
