// Shared by the three developer-system fetchers: the file envelope, time helpers, text cleaning, bot checks.
// Read-only and credential-free: nothing here touches the network or a token.

export const DAY = 864e5;
export const wait = ms => new Promise(r => setTimeout(r, ms));

// `now` is a clock function in this repo (Date.now style); a number or Date is accepted too.
export const nowMs = now => (typeof now === 'function' ? Number(now()) : now instanceof Date ? now.getTime() : Number.isFinite(Number(now)) ? Number(now) : Date.now());
export const iso = ms => new Date(ms).toISOString();

// The calendar day (YYYY-MM-DD) of an instant in a time zone, so "14 days ago" matches the user's day, not UTC's.
export function dayKey(ms, tz = 'America/New_York') {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

// The envelope every input file shares (briefing/CONTRACT.md section 1).
export function envelope({ source, orgs, status, now, summary = '', counts = {}, errors = [], data = {} }) {
  return { source, orgs, status, fetchedAt: iso(nowMs(now)), fetched: { summary, counts }, errors, data };
}

// A message that can never carry a secret: every known secret is replaced, and the text is cut short.
export function scrubber(secrets = []) {
  const list = secrets.filter(s => typeof s === 'string' && s.length >= 6);
  return msg => {
    let t = String(msg == null ? '' : msg);
    for (const s of list) t = t.split(s).join('[redacted]');
    t = t.replace(/\b(gh[pousr]_[A-Za-z0-9]{10,}|lin_api_[A-Za-z0-9]{10,}|Basic [A-Za-z0-9+/=]{12,}|Bearer [A-Za-z0-9._-]{12,})/g, '[redacted]');
    return t.replace(/\s+/g, ' ').trim().slice(0, 300);
  };
}

// Plain text from a review or comment body: hidden html comments and markdown bold are removed, whitespace tidied.
export function cleanText(s, max = 2000) {
  let t = String(s == null ? '' : s)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (t.length > max) t = t.slice(0, max - 1).trimEnd() + '…';
  return t;
}

// Bots: GitHub's own Bot type, a [bot] suffix, or a short list of review and CI helpers that show up without either.
const KNOWN_BOT = /^(coderabbitai|github-actions|dependabot|renovate|copilot|copilot-pull-request-reviewer|codecov|sonarcloud)(\[bot\])?$/i;
export const isBotLogin = (login, typename) => String(typename || '') === 'Bot' || /\[bot\]$/i.test(String(login || '')) || /(^|[-_])bot([-_]|$)/i.test(String(login || '')) || KNOWN_BOT.test(String(login || ''));

export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
