// The five stages and the labels, as the page knows them. The server owns the truth (lib/placement.mjs); this file only names the ids the page
// treats specially and reads the older vocabulary a saved payload, a stored layout or a server that has not restarted yet may still send.
// Pure: no store or Vue import.

// The five built-in stage ids. Stages the user adds in Settings carry one of these as their kind; nothing else is assumed about a stage.
export const STAGE = Object.freeze({ TODO: 'todo', PROGRESS: 'progress', BLOCKED: 'blocked', REVIEW: 'review', DONE: 'done' });

// A card's Status text.
export const LABEL = Object.freeze({
  working: 'Working', chief: 'Chief replying', decision: 'Needs decision', nextStep: 'Needs a next step', checks: 'Checks failing',
  changes: 'Changes requested', ready: 'Ready to merge', blocked: 'Blocked', parked: 'Parked',
});
// What an agent or the chief is doing right now, whatever the stage says. The word is what the card shows next to its live dot.
export const ACTIVITY_WORD = Object.freeze({ working: LABEL.working, 'chief-replying': LABEL.chief });

// The eleven ids the board used before the five stages. Input only: they are read, never written.
export const LEGACY_COL = Object.freeze({ idle: 'todo', building: 'progress', responding: 'progress', chief: 'progress', 'local-review': 'progress', needs: 'progress', waiting: 'blocked', ready: 'review' });
export const normalizeCol = col => LEGACY_COL[col] || col;
// Old labels, said the way the labels say them now.
export const LEGACY_STATUS = Object.freeze({ 'Awaiting you': LABEL.decision, Mergeable: LABEL.ready, Responding: LABEL.chief, 'With chief': LABEL.chief, Idle: LABEL.parked, Building: LABEL.working });
export const normalizeStatus = status => LEGACY_STATUS[status] || status;
// The activity an old column or label implied.
const LEGACY_ACTIVITY = Object.freeze({ building: 'working', responding: 'chief-replying', chief: 'chief-replying' });

// A card (or an effort card) in the five-stage vocabulary. A card that already speaks it comes back as it was; an old one is mapped and never throws.
export function normalizeCard(c) {
  if (!c || typeof c !== 'object') return c;
  let col = c.col, status = c.status, activity = c.activity;
  // A server older than the Blocked and With chief columns still sent both inside Idle.
  if (col === 'idle' && status === 'With chief') col = 'chief'; else if (col === 'idle' && status === 'Blocked') col = 'blocked';
  if (!activity && LEGACY_ACTIVITY[col]) activity = LEGACY_ACTIVITY[col];
  const nextCol = normalizeCol(col), nextStatus = normalizeStatus(status);
  // An item inside an effort keeps its own column and label beside the effort's.
  const own = {};
  if (c.ownCol) own.ownCol = normalizeCol(c.ownCol);
  if (c.ownStatus) own.ownStatus = normalizeStatus(c.ownStatus);
  const same = nextCol === c.col && nextStatus === c.status && activity === c.activity && (own.ownCol ?? c.ownCol) === c.ownCol && (own.ownStatus ?? c.ownStatus) === c.ownStatus;
  if (same) return c;
  return { ...c, col: nextCol, status: nextStatus, ...(activity ? { activity } : {}), ...own };
}

// A card that is yours to decide or do (Blocked, but not "Blocked" itself).
export const isWaitingOnYou = c => !!c && normalizeCol(c.col) === STAGE.BLOCKED && normalizeStatus(c.status) !== LABEL.blocked;
