// The facts a signal names, pulled from its fields and payload: ticket keys, PRs, branches, repos and people. A ref is a fact to
// search and filter by (table signal_refs), never a bucket: the buckets are the topics of briefing/topics.rules.json.
import { uniq } from './util.mjs';

export const REF_KINDS = ['ticket', 'pr', 'branch', 'repo', 'person'];
// Branches every repo has: naming one says nothing about the work, so they are neither stored as a ref nor matched.
export const SHARED_BRANCHES = new Set(['main', 'master', 'staging', 'next', 'develop', 'development', 'head']);

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const parse = v => { if (isObj(v)) return v; try { const p = JSON.parse(v); return isObj(p) ? p : {}; } catch { return {}; } };

// Jira and Linear keys are letters then a number (DLT-4007). Things that read the same way but are not tickets stay out.
const KEY_RE = /\b([A-Z]{2,10}-\d{1,7})\b/g;
const NOT_KEYS = new Set(['UTF', 'SHA', 'MD', 'ISO', 'GPT', 'CVE', 'RFC', 'WCAG', 'AES', 'TLS', 'RSA', 'HTTP', 'COVID', 'NO', 'RGB', 'HSL', 'TCP', 'UDP', 'USB', 'ARIA', 'PNG', 'JPG', 'SVG', 'CSS', 'UTC', 'GMT', 'EST', 'PST', 'EDT', 'PDT', 'MP', 'AV', 'IPV']);
export const ticketKeysIn = (...texts) => uniq(texts.flatMap(t => [...String(t || '').matchAll(KEY_RE)].map(m => m[1])).filter(k => !NOT_KEYS.has(k.split('-')[0])));

const PR_URL = /github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/gi;
const PR_SHORT = /(?<![\w./-])([\w.-]+\/[\w.-]+)#(\d+)\b/g;
export const prKey = (repo, n) => `${String(repo).toLowerCase()}#${Number(n)}`;
export function prRefsIn(...texts) {
  const out = [];
  for (const t of texts.map(String)) {
    for (const m of t.matchAll(PR_URL)) out.push(prKey(m[1], m[2]));
    for (const m of t.matchAll(PR_SHORT)) out.push(prKey(m[1], m[2]));
  }
  return uniq(out);
}

const looksLikeBranch = b => /^[\w.\-/]+$/.test(b) && b.length > 2 && !SHARED_BRANCHES.has(b.toLowerCase());

// signal: { title, text, url, person, payload (object or JSON text) } -> [{ kind, value }], each pair once.
export function extractRefs(signal) {
  const p = parse(signal.payload);
  const title = str(signal.title), text = str(signal.text), url = str(signal.url) || str(p.url);
  const out = [];
  const add = (kind, value) => { if (value && !out.some(r => r.kind === kind && r.value === value)) out.push({ kind, value }); };

  const branches = [str(p.branch), str(p.headRefName), ...(Array.isArray(p.branches) ? p.branches.map(b => (isObj(b) ? str(b.branch) : str(b))) : [])].filter(looksLikeBranch);
  const repoField = str(p.repo), n = p.number ?? p.n;
  const prs = uniq([repoField.includes('/') && n != null && n !== '' ? prKey(repoField, n) : null, ...prRefsIn(title, text, url)].filter(Boolean));

  for (const k of ticketKeysIn(title, str(p.key), str(p.id), text, url, ...branches)) add('ticket', k);
  for (const k of prs) add('pr', k);
  for (const b of branches) add('branch', b);
  for (const r of [repoField.includes('/') ? repoField.toLowerCase() : '', ...prs.map(k => k.split('#')[0])]) add('repo', r);
  for (const who of String(signal.person || '').split(';')) add('person', who.trim());
  return out;
}
