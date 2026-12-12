// The call log: one row per agent call to the board, so usage can be checked. Every MCP tool call is logged by the dispatcher (lib/mcp.mjs callTool);
// the wrapper scripts (bin/event.mjs, bin/reply.mjs, bin/ask.mjs) log through logCall with source 'script'; the Stop hook logs a delivery with source 'hook'. The args are a short summary: values are
// cut, anything credential-like is dropped, and the text of a message is never kept whole.
import { existsSync } from 'node:fs';
import { openDb } from './db.mjs';
import { secretIn } from './guard.mjs';

export const SOURCES = ['mcp', 'script', 'hook'];
const MAX_ARGS = 300, MAX_VALUE = 60, MAX_ERROR = 300;

const one = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// "key=value" pairs, each value cut to a few words; a secret-looking value becomes "(withheld)".
export function summarizeArgs(args) {
  if (!args || typeof args !== 'object') return '';
  const parts = [];
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined || v === null || v === '') continue;
    const raw = typeof v === 'string' ? v : JSON.stringify(v);
    const val = secretIn(raw) ? '(withheld)' : cut(one(raw), MAX_VALUE);
    parts.push(`${k}=${val}`);
  }
  return cut(parts.join(' '), MAX_ARGS);
}

// Who called, as far as the arguments say: role (role, from or by), terminal (address or terminal), session.
function callerOf(args = {}) {
  const pick = (...keys) => { for (const k of keys) if (typeof args[k] === 'string' && args[k].trim()) return cut(one(args[k]), 80); return null; };
  return { role: pick('role', 'from', 'by'), terminal: pick('address', 'terminal'), session: pick('session') };
}

// Best effort: a failed log never breaks the call it describes. -> the row id, or null.
export function logCall(db, { tool, source = 'mcp', args = {}, ok = true, error = null, now = new Date() }) {
  try {
    if (!db) return null;
    const c = callerOf(args);
    const r = db.prepare('INSERT INTO mcp_calls (at, tool, source, role, terminal, session, args, ok, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(now.toISOString(), String(tool), source, c.role, c.terminal, c.session, summarizeArgs(args), ok ? 1 : 0, error ? cut(one(error), MAX_ERROR) : null);
    return Number(r.lastInsertRowid);
  } catch { return null; }
}

// For a wrapper script: opens the database (when there is one), logs one call, closes it. Never throws.
export function logScriptCall(dbFile, { tool, args, ok, error }) {
  try {
    if (!dbFile || !existsSync(dbFile)) return null;
    const db = openDb(dbFile);
    try { return logCall(db, { tool, source: 'script', args, ok, error }); } finally { db.close(); }
  } catch { return null; }
}

// The most recent calls, newest first. -> rows
export function listCalls(db, { tool = null, since = null, source = null, limit = 50 } = {}) {
  const n = Math.min(Math.max(Number(limit) || 50, 1), 500);
  return db.prepare(`SELECT id, at, tool, source, role, terminal, session, args, ok, error FROM mcp_calls
    WHERE (? IS NULL OR tool = ?) AND (? IS NULL OR at >= ?) AND (? IS NULL OR source = ?) ORDER BY id DESC LIMIT ?`)
    .all(tool, tool, since, since, source, source, n);
}
