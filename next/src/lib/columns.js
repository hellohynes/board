// The one column list: this order is the board's order, left to right (top to bottom on a narrow screen).
// Blocked and With chief ids match BLOCKED_COL and WITH_CHIEF_COL in lib/columns.mjs. A column is open when it has cards, except Done (open only when you open it).
export const COLS = [
  { id: 'responding', title: 'Responding', color: 'var(--dt-color-surface-ai)' },
  { id: 'building', title: 'Building', color: 'var(--dt-color-surface-info-strong)' },
  { id: 'waiting', title: 'Waiting on you', color: 'var(--dt-color-surface-warning-strong)' },
  { id: 'blocked', title: 'Blocked', color: 'var(--dt-color-surface-critical-strong, var(--dt-color-surface-warning-strong))' },
  { id: 'chief', title: 'With chief', color: 'var(--dt-color-magenta-300)' },
  { id: 'review', title: 'In review', color: 'var(--dt-color-surface-brand-strong)' },
  { id: 'needs', title: 'Needs changes', color: 'var(--dt-color-surface-critical-strong, var(--dt-color-surface-warning-strong))' },
  { id: 'ready', title: 'Ready to merge', color: 'var(--dt-color-surface-positive-strong)' },
  { id: 'idle', title: 'Idle', color: 'var(--dt-color-surface-bold)' },
  { id: 'done', title: 'Done', color: 'var(--dt-color-surface-bold)', closedByDefault: true },
];

// A card's one badge is its state (card.status), as DtBadge props. The page used d-badge--success for positive and d-badge--subtle
// (a class with no styles of its own, so the default badge) for Idle, Done and Closed.
const DEFAULT = {};
export const BADGE = {
  'Responding': { type: 'ai' },
  'Working': { type: 'info' },
  'Idle': DEFAULT,
  'Blocked': { type: 'critical' },
  'Awaiting you': { type: 'warning' },
  'Awaiting review': { type: 'bulletin' },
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
  review: 'Awaiting review', ready: 'Mergeable', idle: 'Idle', done: 'Done',
};
