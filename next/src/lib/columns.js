// The one column list: this order is the board's order, left to right (top to bottom on a narrow screen).
// Blocked and With chief ids match BLOCKED_COL and WITH_CHIEF_COL in lib/placement.mjs. A column is open when it has cards, except Done (open only when you open it).
// The server's stages (editable in Settings) replace this list; it stays as the fallback when the server sends none.
export const COLS = [
  { id: 'responding', title: 'Responding', kind: 'responding', color: 'var(--dt-color-surface-ai)' },
  { id: 'building', title: 'Working', kind: 'building', color: 'var(--dt-color-surface-info-strong)' },
  { id: 'waiting', title: 'Waiting on you', kind: 'waiting', color: 'var(--dt-color-surface-warning-strong)' },
  { id: 'blocked', title: 'Blocked', kind: 'blocked', color: 'var(--dt-color-surface-critical-strong, var(--dt-color-surface-warning-strong))' },
  { id: 'chief', title: 'With chief', kind: 'responding', color: 'var(--dt-color-magenta-300)' },
  { id: 'local-review', title: 'Local review', kind: 'review', color: 'var(--dt-color-surface-brand-strong)' },
  { id: 'review', title: 'In review', kind: 'review', color: 'var(--dt-color-surface-brand-strong)' },
  { id: 'needs', title: 'Needs changes', kind: 'needs', color: 'var(--dt-color-surface-critical-strong, var(--dt-color-surface-warning-strong))' },
  { id: 'ready', title: 'Ready to merge', kind: 'ready', color: 'var(--dt-color-surface-positive-strong)' },
  { id: 'idle', title: 'Parked', kind: 'idle', color: 'var(--dt-color-surface-bold)' },
  { id: 'done', title: 'Done', kind: 'done', color: 'var(--dt-color-surface-bold)', closedByDefault: true },
];

// The stage kinds automation targets, with the names Settings shows. Same set as STAGE_KINDS in lib/stages.mjs.
export const KIND_LABELS = {
  responding: 'Responding', building: 'Working', waiting: 'Waiting on you', blocked: 'Blocked', review: 'In review',
  needs: 'Needs changes', ready: 'Ready to merge', idle: 'Parked', done: 'Done',
};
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

// A card's one badge is its state (card.status), as DtBadge props. The page used d-badge--success for positive and d-badge--subtle
// (a class with no styles of its own, so the default badge) for Parked, Done and Closed.
const DEFAULT = {};
export const BADGE = {
  'Responding': { type: 'ai' },
  'Working': { type: 'info' },
  'Idle': DEFAULT,
  'Parked': DEFAULT,
  'Blocked': { type: 'critical' },
  'Awaiting you': { type: 'warning' },
  'Awaiting review': { type: 'bulletin' },
  'Local, not pushed': { type: 'bulletin' }, // not in COL_STATUS: the column says Local review, the chip adds that nothing is pushed yet
  'Mergeable': { type: 'positive' },
  'Approved, checks running': { type: 'info' },
  'Approved, checks failing': { type: 'critical' },
  'Done': DEFAULT,
  'Answered': { type: 'positive' },
  'With chief': { decoration: 'magenta-300' }, // the default badge with a colored dot: the label carries the meaning
  'Approved, waiting for checks': { type: 'bulletin' },
  'Approved, not mergeable yet': { type: 'bulletin' },
  'Changes requested': { type: 'critical' },
  'Conflicts': { type: 'critical' },
  'Checks failing': { type: 'critical' },
  'Closed, not merged': DEFAULT,
};
export const badgeFor = status => BADGE[status] || DEFAULT;
// The status a column already says in its title. A card whose badge would only repeat it shows no badge (the column says it).
export const COL_STATUS = {
  responding: 'Responding', building: 'Working', waiting: 'Awaiting you', blocked: 'Blocked', chief: 'With chief',
  review: 'Awaiting review', ready: 'Mergeable', idle: 'Parked', done: 'Done',
};

// Whether a column is drawn open or as a narrow strip. `touched` is your click on its header (true or false), `mode` is its Columns-menu setting (show, auto, hide),
// `autoOpen` is whether an auto column had cards when the board first saw it. Nothing here takes the live card count, so a card arriving never changes the layout.
export function columnOpen({ touched, mode, closedByDefault, autoOpen }) {
  if (typeof touched === 'boolean') return touched;
  if (closedByDefault) return false;
  return mode === 'auto' ? !!autoOpen : true;
}
