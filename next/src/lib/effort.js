// New effort: who you can start one with, and what the view does with a send. Plain data and functions, so a test can import them without the page.

// Only the two chiefs of staff. Ids are the ones POST /api/chat already accepts; the first is the default.
export const EFFORT_TARGETS = Object.freeze([
  Object.freeze({ id: 'chief', label: 'Dialpad chief of staff' }),
  Object.freeze({ id: 'ada-chief', label: 'Ada chief of staff' }),
]);
export const DEFAULT_EFFORT_TO = EFFORT_TARGETS[0].id;

// The view tracks only sends made since it opened, never an earlier chat from the inbox.
export const sentSinceOpen = (entries, clientIds) => entries.filter(m => clientIds.includes(m.clientId));
// Sends that have not been delivered yet: still going out, or failed (with Retry). A delivered send is not shown: the panel closes and the new card opens.
export const undelivered = entries => entries.filter(m => m.status !== 'sent');
// The first delivered send, or null while none is. Its cardId names the new card; an older server that does not know New effort sends none.
export const deliveredEffort = entries => entries.find(m => m.status === 'sent') || null;
