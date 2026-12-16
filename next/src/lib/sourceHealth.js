// Source freshness on the Now panel: the "as of" label a row carries, the dimmed state of a row whose source could not be checked, and the
// toast notices for failing sources (one per source, not per attempt). Pure: no Vue, no DOM, so each rule runs in node tests.
// The server decides what is failing (lib/briefing/freshness.mjs); this only words it. Nothing here holds or sends a token.

// A time that cannot be read gives '' rather than throwing: a bad value from the server must not break the panel.
const timeOf = (iso, tz) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('en-US', { timeZone: tz || 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(d); };
const dayOf = (ms, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'America/New_York' }).format(new Date(ms));
// "as of 10:02 AM" for a check made today, "as of Dec 10, 10:02 AM" for an older one, so an old copy never reads as current.
export function asOfLabel(iso, tz, now = Date.now()) {
  const t = timeOf(iso, tz);
  if (!t) return '';
  if (dayOf(Date.parse(iso), tz) === dayOf(now, tz)) return `as of ${t}`;
  return `as of ${new Intl.DateTimeFormat('en-US', { timeZone: tz || 'America/New_York', month: 'short', day: 'numeric' }).format(new Date(iso))}, ${t}`;
}

// What a row says about how fresh it is. `fresh` is the row's own { source, label, state, asOf, since, why } from the server.
// ok: a small "as of 10:02 AM". stale or failing: the row is dimmed and says so; it is never hidden and never presented as current.
export function rowFreshness(fresh, tz, now = Date.now()) {
  if (!fresh) return null;
  if (fresh.state === 'failing') return { dim: true, warn: true, text: `Could not check ${fresh.label} since ${timeOf(fresh.since || fresh.asOf, tz)}${fresh.asOf ? `, ${asOfLabel(fresh.asOf, tz, now)}` : ''}${fresh.why ? `: ${fresh.why}` : ''}` };
  if (fresh.state === 'stale') return { dim: true, warn: true, text: `${fresh.label} not checked recently, ${asOfLabel(fresh.asOf, tz, now) || 'time unknown'}` };
  return { dim: false, warn: false, text: asOfLabel(fresh.asOf, tz, now) };
}

// How the reader stores a new login for each source. The token is typed into the terminal, never into the page; each command prompts for it
// without echoing it, so it is not in shell history either. Slack, Drive and recaps come through the claude.ai connectors.
export const RECONNECT = {
  github: { command: 'cd /tmp && gh auth login', hint: 'Sign in as the work account. Run it from /tmp, not the board folder.' },
  linear: { command: 'security add-generic-password -U -s board-linear -a "$USER" -w', hint: 'Paste the Linear API key when it asks; nothing is echoed.' },
  jira: { command: 'umask 077; read -rs T && printf %s "$T" > ~/.config/jira/api-token; unset T', hint: 'Paste the Atlassian API token, then press Return; nothing is echoed.' },
  confluence: { command: 'umask 077; read -rs T && printf %s "$T" > ~/.config/jira/api-token; unset T', hint: 'Same Atlassian API token as Jira. Paste it, then press Return.' },
  calendar: { command: 'gws auth login', hint: 'Sign in to Google in the window it opens.' },
  slack: { command: 'claude', hint: 'Then type /mcp and reconnect the Slack connector.' },
  drive: { command: 'claude', hint: 'Then type /mcp and reconnect the Google Drive connector.' },
  transcripts: { command: 'claude', hint: 'Then type /mcp and reconnect the Gmail connector.' },
};

// One notice per failing source. Its id is the source and the start of the failure, so a second failed attempt in the same streak is the same
// notice (and stays dismissed), and a new failure after a good check shows again. The server's error text goes in details, not in the id.
export function healthNotices(health, tz, now = Date.now()) {
  const out = [];
  for (const h of health || []) {
    if (!h || h.state !== 'failing' || out.some(n => n.source === h.source)) continue;
    const since = h.since || h.asOf || '';
    out.push({
      key: `src:${h.source}`, id: `src:${h.source}:${since}`, source: h.source, kind: 'warning', alert: false,
      title: `${h.label}: could not check${timeOf(since, tz) ? ` since ${timeOf(since, tz)}` : ''}`,
      message: h.asOf ? `Showing what was there ${asOfLabel(h.asOf, tz, now)}. Those rows are dimmed.` : 'Nothing to show from it yet.',
      details: h.why ? [h.why] : [], reconnect: RECONNECT[h.source] || null, retry: 'refresh',
    });
  }
  return out;
}
