// The settings for board-started runs, in the meta table (spawn.<key>) like the rule switches. Env wins where a variable exists:
// BOARD_WORKTREES over the worktree root, CLAUDE_BIN over the claude binary. Nothing here touches a Claude settings file.
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { isHomeOrAncestor } from './folders.mjs';

export const SPAWN_KEYS = ['worktree_root', 'allowed_folders', 'max_runs', 'run_minutes', 'path', 'claude_bin'];
export const DEFAULT_PATH = ['.local/bin', '.local/share/fnm/aliases/default/bin'].map(p => `$HOME/${p}`).concat(['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']).join(':');
export const DEFAULTS = { max_runs: 4, run_minutes: 90, claude_bin: 'claude' };
const expand = (s, home) => String(s).replace(/^~(?=$|\/)/, home).replace(/\$HOME(?=$|[/:])/g, home);
const get = (db, k) => { const r = db.prepare('SELECT value FROM meta WHERE key = ?').get(`spawn.${k}`); return r ? r.value : null; };

export function readSpawnSettings(db, { env = process.env, home = homedir() } = {}) {
  const raw = db ? Object.fromEntries(SPAWN_KEYS.map(k => [k, get(db, k)])) : {};
  let allowed = []; try { const a = JSON.parse(raw.allowed_folders || '[]'); if (Array.isArray(a)) allowed = a.map(String); } catch { /* an unreadable list is an empty one */ }
  const envRoot = env.BOARD_WORKTREES && String(env.BOARD_WORKTREES).trim();
  const envBin = env.CLAUDE_BIN && String(env.CLAUDE_BIN).trim();
  return {
    worktreeRoot: resolve(expand(envRoot || raw.worktree_root || join(home, '.board', 'worktrees'), home)), worktreeRootSource: envRoot ? 'env' : raw.worktree_root ? 'setting' : 'default',
    allowedFolders: allowed,
    maxRuns: Number(raw.max_runs) || DEFAULTS.max_runs, runMinutes: Number(raw.run_minutes) || DEFAULTS.run_minutes,
    path: expand(raw.path || DEFAULT_PATH, home),
    claudeBin: envBin || raw.claude_bin || DEFAULTS.claude_bin, claudeBinSource: envBin ? 'env' : raw.claude_bin ? 'setting' : 'default',
  };
}

const intIn = (v, lo, hi, name) => (Number.isInteger(v) && v >= lo && v <= hi ? null : `${name} must be a whole number from ${lo} to ${hi}`);
const plain = s => typeof s === 'string' && !/[\u0000-\u001f\u007f]/.test(s);

// patch: { worktree_root?, allowed_folders?: string[] | string (one per line), max_runs?, run_minutes?, path?, claude_bin? }. An empty text resets a setting to its default.
// -> { settings } or { error } (plain words, nothing saved on an error).
export function saveSpawnSettings(db, patch, { env = process.env, home = homedir() } = {}) {
  if (!db) return { error: 'settings need the SQLite store' };
  const writes = [];
  for (const [k, v] of Object.entries(patch || {})) {
    if (!SPAWN_KEYS.includes(k)) return { error: `unknown setting "${String(k).slice(0, 40)}"; the settings are ${SPAWN_KEYS.join(', ')}` };
    if (k === 'worktree_root') {
      if (typeof v !== 'string' || !plain(v)) return { error: 'the worktree folder must be text' };
      const t = v.trim();
      if (t) {
        const p = expand(t, home);
        if (!isAbsolute(p)) return { error: 'the worktree folder must be a full path, such as ~/.board/worktrees' };
        if (resolve(p) === '/' || isHomeOrAncestor(p, home)) return { error: `${t} is your home folder or a folder above it. Pick a folder inside it, such as ~/.board/worktrees` };
      }
      writes.push([k, t || null]);
    } else if (k === 'allowed_folders') {
      const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split('\n') : null;
      if (!list || list.some(x => typeof x !== 'string' || !plain(x))) return { error: 'allowed folders must be a list of paths, one per line' };
      const out = [];
      for (const raw of list.map(x => x.trim()).filter(Boolean)) {
        const p = expand(raw, home);
        if (!isAbsolute(p)) return { error: `${raw} is not a full path. Write each allowed folder as a full path, one per line` };
        if (resolve(p) === '/' || isHomeOrAncestor(p, home)) return { error: `${raw} is your home folder or a folder above it, so it cannot be an allowed folder. List the folder a repo sits in, or the repo itself` };
        if (!out.includes(resolve(p))) out.push(resolve(p));
      }
      if (out.length > 50) return { error: 'at most 50 allowed folders' };
      writes.push([k, out.length ? JSON.stringify(out) : null]);
    } else if (k === 'max_runs') { const e = intIn(v, 1, 20, 'max concurrent runs'); if (e) return { error: e }; writes.push([k, String(v)]); }
    else if (k === 'run_minutes') { const e = intIn(v, 1, 1440, 'the run time limit (minutes)'); if (e) return { error: e }; writes.push([k, String(v)]); }
    else if (k === 'path') {
      if (typeof v !== 'string' || !plain(v) || v.length > 2000) return { error: 'PATH must be one line of folders separated by colons' };
      const t = v.trim();
      if (t && t.split(':').some(x => !isAbsolute(expand(x, home)))) return { error: 'every PATH entry must be a full path (or start with $HOME or ~)' };
      writes.push([k, t || null]);
    } else if (k === 'claude_bin') {
      if (typeof v !== 'string' || !plain(v) || v.length > 500) return { error: 'the claude binary must be a command name or a full path' };
      const t = v.trim();
      if (t.includes('/') && !isAbsolute(expand(t, home))) return { error: 'a claude binary with a slash must be a full path' };
      writes.push([k, t ? expand(t, home) : null]);
    }
  }
  for (const [k, v] of writes) {
    if (v === null) db.prepare('DELETE FROM meta WHERE key = ?').run(`spawn.${k}`);
    else db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`spawn.${k}`, v);
  }
  return { settings: readSpawnSettings(db, { env, home }) };
}
