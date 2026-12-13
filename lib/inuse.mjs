// "Is anything using this folder?" without asking Herdr. Three signals, each reported on its own:
//   1. processes: any process whose working folder is the worktree or inside it (one `lsof` call for the whole scan, then matched by path);
//   2. the board's own runs (agent_runs rows that are running, in that folder) and registered agents whose live terminal is tied to it;
//   3. Herdr's terminal list, as an extra signal the caller passes in (this module never calls hc).
// The process check fails closed: when lsof cannot answer (missing, timed out, unreadable) the result says so and callers treat the folder as not safe.
// Only a pid and the command NAME are kept, never a command line (those can hold secrets).
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { sep } from 'node:path';

export const LSOF_TIMEOUT = 10000;

// lsof -F output: one field per line, 'p' starts a process, then R (parent pid), c (command name), f (fd name), n (path).
export function parseLsof(text) {
  const out = []; let cur = null;
  for (const line of String(text || '').split('\n')) {
    if (!line) continue;
    const tag = line[0], val = line.slice(1);
    if (tag === 'p') { cur = { pid: Number(val), ppid: null, command: '', cwd: null }; out.push(cur); }
    else if (!cur) continue;
    else if (tag === 'R') cur.ppid = Number(val);
    else if (tag === 'c') cur.command = val;
    else if (tag === 'n') cur.cwd = val;
  }
  return out.filter(p => Number.isInteger(p.pid) && p.cwd);
}

// The real lsof call: every process's working folder. -> { ok, list } or { ok: false, error }. Never rejects.
export function runLsof({ timeout = LSOF_TIMEOUT, bin = 'lsof' } = {}) {
  return new Promise(resolve => {
    execFile(bin, ['-a', '-d', 'cwd', '-FpRcn'], { timeout, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' }, (err, stdout) => {
      if (err && err.killed) return resolve({ ok: false, error: `lsof timed out after ${Math.round(timeout / 1000)} s` });
      if (err && err.code === 'ENOENT') return resolve({ ok: false, error: 'lsof is not installed' });
      const list = parseLsof(stdout);
      // lsof exits 1 when it could not read some other user's processes: the list it did print is still good. No output at all is a failure.
      if (!list.length) return resolve({ ok: false, error: err ? `lsof failed: ${String(err.message).split('\n')[0].slice(0, 160)}` : 'lsof listed no processes' });
      resolve({ ok: true, list });
    });
  });
}

// The processes the scanner should not count: itself, the git and lsof calls it started (their working folder is the scanner's own), and what those started.
// Other children do count: the board's own runs are children of the server and must hold a worktree back.
const TOOLS = /^(git|lsof)$/;
export function scannerPids(list, self = process.pid) {
  const tools = new Set();
  for (const p of list) if (p.ppid === self && TOOLS.test(p.command)) tools.add(p.pid);
  const own = new Set([self, ...tools]);
  for (const p of list) if (tools.has(p.ppid)) own.add(p.pid); // what a tool started, not what the scanner started
  return own;
}

const real = p => { try { return realpathSync(p); } catch { return null; } };
export const insidePath = (cwd, dir) => cwd === dir || cwd.startsWith(dir.endsWith(sep) ? dir : dir + sep); // trailing separator: `foo` never matches `foo-2`

// The processes in `dir`. procs is the result of runLsof (or a test double). -> { ok, users: [{ pid, command }] } or { ok: false, error }.
export function processesIn(dir, procs, self = process.pid) {
  if (!procs || !procs.ok) return { ok: false, error: (procs && procs.error) || 'the process check did not run' };
  const root = real(dir) || dir, own = scannerPids(procs.list, self);
  const users = procs.list.filter(p => !own.has(p.pid) && insidePath(real(p.cwd) || p.cwd, root)).map(p => ({ pid: p.pid, command: p.command || '?' }));
  return { ok: true, users };
}

// Board runs that are running with their folder in `dir`, and registered agents tied to it through a stored worktree link whose terminal is live.
// terminals: the live addresses from hc ls, or null when Herdr is not answering (then only the runs count; the caller says Herdr was unavailable).
export function boardUsersOf(db, dir, { terminals = null } = {}) {
  if (!db) return { runs: [], agents: [] };
  const root = real(dir) || dir, runs = [], agents = [];
  let rows = []; try { rows = db.prepare("SELECT id, profile, cwd FROM agent_runs WHERE status = 'running' AND cwd IS NOT NULL").all(); } catch { rows = []; }
  for (const r of rows) if (insidePath(real(r.cwd) || r.cwd, root)) runs.push({ id: r.id, profile: r.profile || null });
  if (terminals) {
    let links = []; try { links = db.prepare('SELECT path, terminal FROM effort_worktrees WHERE terminal IS NOT NULL').all(); } catch { links = []; }
    const here = new Set(links.filter(l => insidePath(real(l.path) || l.path, root) || insidePath(root, real(l.path) || l.path)).map(l => l.terminal));
    let act = []; try { act = db.prepare("SELECT role, address FROM agents WHERE status = 'active' AND role NOT LIKE 'run:%'").all(); } catch { act = []; }
    for (const a of act) if (here.has(a.address) && terminals.includes(a.address)) agents.push({ role: a.role, address: a.address });
  }
  return { runs, agents };
}

const noun = n => `${n} process${n === 1 ? '' : 'es'}`;
// The plain-words reasons for a folder that is in use, one per signal.
export function inUseReasons({ processes = [], runs = [], agents = [], terminals = [] } = {}) {
  const out = [];
  if (processes.length) out.push(`${noun(processes.length)} running with the working folder inside it: ${processes.slice(0, 5).map(p => `${p.command} (pid ${p.pid})`).join(', ')}${processes.length > 5 ? `, and ${processes.length - 5} more` : ''}`);
  if (runs.length) out.push(`a board run is working in it: ${runs.map(r => r.id).join(', ')}`);
  if (agents.length) out.push(`a registered agent with a live terminal is on it: ${agents.map(a => `${a.role} (${a.address})`).join(', ')}`);
  if (terminals.length) out.push(`a live Herdr terminal is in it: ${terminals.join(', ')}`);
  return out;
}

// The check the guard runs before it removes anything: processes (always) and board runs (when a store is given). Fails closed.
// -> { reasons: [] }: a refusal reason per signal, or one reason saying the check could not run.
export function makeInUse({ db = null, lsof = runLsof, self = process.pid } = {}) {
  return async dir => {
    const procs = processesIn(dir, await lsof(), self);
    if (!procs.ok) return { reasons: [`could not check whether a process is using it (${procs.error}); nothing was removed`] };
    return { reasons: inUseReasons({ processes: procs.users, runs: boardUsersOf(db, dir).runs }) };
  };
}
