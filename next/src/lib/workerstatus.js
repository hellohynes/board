// The worker status strip on a card: one row per linked agent, and the card's newest board event under them.
// The server sends the raw rows (lib/workerstatus.mjs); "stale" is never stored, it is worked out here from the time of the last write.
export const STALE_MS = 10 * 60 * 1000;
const LABEL = { working: 'Working', idle: 'Idle', waiting: 'Needs decision', done: 'Done', stale: 'Stale' };

// "12 min", "3 h", "2 d"; under a minute reads "under 1 min".
export function ago(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return 'under 1 min';
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60);
  return h < 24 ? h + ' h' : Math.floor(h / 24) + ' d';
}
const at = iso => { const t = Date.parse(iso || ''); return Number.isNaN(t) ? null : t; };

// entry: { agents: [{ name, state, since, lastSeenAt, note }], lastEvent: { kind, facts, at } | null } as the server sends it, or nothing.
// -> null when no agent is linked (the page draws nothing), else { rows, lastEvent }.
// A finished worker is never stale: it has nothing more to say.
export function workerStrip(entry, now = Date.now()) {
  if (!entry || !Array.isArray(entry.agents) || !entry.agents.length) return null;
  const rows = entry.agents.map(a => {
    const seen = at(a.lastSeenAt), quiet = seen == null ? 0 : now - seen;
    const stale = a.state !== 'done' && quiet > STALE_MS;
    const state = stale ? 'stale' : a.state, since = at(a.since);
    return {
      name: a.name, state, label: LABEL[state] || a.state, stale, note: a.note || '',
      since: !stale && since != null ? ago(now - since) : '',
      quiet: stale ? `no update for ${ago(quiet)}` : '',
    };
  });
  const e = entry.lastEvent;
  return { rows, lastEvent: e && e.facts ? { kind: e.kind, line: String(e.facts).split('\n')[0], at: e.at } : null };
}
