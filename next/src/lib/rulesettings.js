// The server's rule settings (GET and POST /api/rules/settings), as plain functions so a test can drive them with a stub fetch.
// Done auto-archive: how long a card stays in Done before the board archives it. The ids are the server's (lib/donearchive.mjs); archived cards stay in Archive and Undo works.
export const DONE_ARCHIVE_OPTIONS = [
  { value: 'never', label: 'Never' },
  { value: 'immediately', label: 'Immediately' },
  { value: '1h', label: 'After 1 hour' },
  { value: '24h', label: 'After 24 hours' },
  { value: '7d', label: 'After 7 days' },
];
export const DONE_ARCHIVE_DEFAULT = '24h';
export const doneArchiveOf = settings => (settings && DONE_ARCHIVE_OPTIONS.some(o => o.value === settings.doneArchive) ? settings.doneArchive : DONE_ARCHIVE_DEFAULT);

// -> { settings } or { error }. `headers` carries the board's request header (the server refuses a state change without it).
export async function saveRuleSettings(patch, headers = {}, fetchImpl = fetch) {
  try {
    const r = await fetchImpl('/api/rules/settings', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(patch) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) return { error: j.error || 'The setting could not be saved.' };
    return { settings: j.settings };
  } catch { return { error: 'The board server is not reachable.' }; }
}
