// Board health: what is quietly going wrong in the background (pure: App.vue feeds it the server's warnings), shown in the footer and never as a toast over the Now panel.
// A card-writer failure is retried by the writer itself, and an unreadable board file leaves the rest of the board working, so
// neither needs an answer from the user right now. What does need one (the server is unreachable, the board data cannot be
// read) stays a notice with a Retry (lib/notices.js).
// The card writer's own failure lines, as the server words them (lib/scribestate.mjs).
export const SCRIBE_WARNING = /^The card writer could not update "/;

// Pure: the problems for a list of server warnings. One line per kind, the raw messages kept as details.
export function healthItems(warnings = []) {
  const scribe = [], files = [];
  for (const w of warnings || []) (SCRIBE_WARNING.test(w) ? scribe : files).push(w);
  const out = [];
  if (scribe.length) {
    const ids = scribe.map(w => (/^The card writer could not update "([^"]*)"/.exec(w) || [])[1] || '?');
    out.push({ key: 'scribe', text: scribe.length === 1 ? `Card writer could not update ${ids[0]} (the old text stays)` : `Card writer could not update ${scribe.length} cards (the old text stays): ${ids.join(', ')}`, details: scribe });
  }
  if (files.length) out.push({ key: 'files', text: files.length === 1 ? files[0] : `${files.length} board files could not be read`, details: files });
  return out;
}
