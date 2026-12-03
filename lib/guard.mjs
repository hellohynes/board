// Text the board must never carry: credentials, private paths, and talk about who wrote it. Used on events (secrets only) and on everything the scribe model returns.
const SECRET = [/\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bgithub_pat_[A-Za-z0-9_]{20,}/, /\bsk-[A-Za-z0-9_-]{16,}/, /\bxox[abprs]-[A-Za-z0-9-]{10,}/, /\bAKIA[0-9A-Z]{12,}/, /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, /\bBearer\s+[A-Za-z0-9._~+\/-]{12,}/i, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];
export function secretIn(text) {
  const t = String(text || '');
  if (SECRET.some(r => r.test(t))) return 'a credential-like string';
  for (const w of t.match(/[A-Za-z0-9_+\/=-]{32,}/g) || []) if (/[a-z]/.test(w) && /[A-Z]/.test(w) && /\d/.test(w) && !/^[A-Za-z]+(-[A-Za-z0-9]+)+$/.test(w)) return 'a token-like string';
  return null;
}
// Only claims about AI authorship are blocked. Product, tool and repo names that contain claude or codex ("Claude Code", "claude-code-plugins") are fine.
const AUTHOR = String.raw`(?:claude(?:\s+code)?|codex|chatgpt|gpt-?\d[\w.]*|an?\s+ai|ai|an?\s+llm|llm|an?\s+(?:language\s+)?model|an?\s+(?:ai\s+)?assistant|an?\s+bot)`;
const OTHER = [[/co-authored-by/i, '"Co-Authored-By"'], [new RegExp(String.raw`\b(?:generated|written|drafted|authored|created|produced|summari[sz]ed|made)\s+(?:by|with|using)\s+${AUTHOR}(?![\w-])`, 'i'), 'a mention of AI authorship'],
  [/\bas an ai\b|\blanguage model\b|\bai[- ]generated\b|\bai[- ]written\b/i, 'a mention of AI authorship'], [/\u{1F916}/u, 'a robot line'],
  [/\b(haiku|gpt-?\d|luna)\b/i, 'a model name'],
  [/\/Users\/(?!hynes\/notes\b)/, 'a private path'], [/~\/(?!notes\b)/, 'a private path'], [/\/(?:private|var)\/(?:tmp|folders)\//, 'a temp path']];
export function forbidden(text) {
  const s = secretIn(text); if (s) return s;
  for (const [r, why] of OTHER) if (r.test(String(text || ''))) return why;
  return null;
}
export const JIRA_KEY = /\b[A-Z][A-Z0-9]{1,9}-\d+\b/;
