// The local ref watcher: notices a branch moving in a local checkout without a git hook.
//
// Every scan runs one read-only `git for-each-ref` per repo (never a fetch, never a write) and
// compares branch tips with the last scan. A branch whose local tip or origin tip moved, or that
// is new, is reported once through onMoved(slug, branch, kind). A push or a `git fetch` moves
// refs/remotes/origin/<b>; a commit moves refs/heads/<b>; either one is enough.
//
// Worktrees of one repo share refs, so a repo is scanned once, through its git common dir.
// The first scan of a repo is a baseline and fires nothing. A repo that fails to scan is
// recorded and skipped: it never blocks the others and never fires from a half-read snapshot.

export const REF_SCAN_MS = 12e3;        // how often a scan runs (10-15 s keeps a push visible within seconds)
export const REF_DEBOUNCE_MS = 10e3;    // a branch is reported at most this often
export const REPO_REFRESH_MS = 5 * 60e3; // how often the list of checkouts is rebuilt
export const REF_CONCURRENCY = 4;
const GIT_TIMEOUT_MS = 10e3;

// owner/repo from a git remote URL: https, https with credentials, scp-like ssh and ssh://.
// Credentials are dropped. Only GitHub hosts count (a host with "github" in it covers ssh aliases).
export function parseSlug(url) {
  let s = String(url || '').trim();
  if (!s) return null;
  let host, path;
  const scheme = /^[a-z][a-z0-9+.-]*:\/\/([^/]*)\/(.*)$/i.exec(s);
  if (scheme) {
    host = scheme[1].replace(/^[^@]*@/, '').replace(/:\d*$/, ''); // credentials and port
    path = scheme[2];
  } else {
    const scp = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(s); // git@github.com:o/r.git
    if (!scp) return null;
    host = scp[1]; path = scp[2];
  }
  if (!/github/i.test(host)) return null;
  const parts = path.replace(/\.git\/?$/, '').replace(/\/+$/, '').split('/').filter(Boolean);
  if (parts.length !== 2) return null;
  return `${parts[0]}/${parts[1]}`;
}

// `git for-each-ref --format='%(refname) %(objectname)'` output as branch -> { head, remote }.
// Only local branches and origin's remote-tracking branches count; HEAD aliases, tags and other remotes are ignored.
export function parseRefs(stdout) {
  const out = new Map();
  for (const line of String(stdout || '').split('\n')) {
    const m = /^(\S+) ([0-9a-f]{7,64})$/.exec(line.trim());
    if (!m) continue;
    const [, ref, sha] = m;
    let side, branch;
    if (ref.startsWith('refs/heads/')) { side = 'head'; branch = ref.slice('refs/heads/'.length); }
    else if (ref.startsWith('refs/remotes/origin/')) { side = 'remote'; branch = ref.slice('refs/remotes/origin/'.length); }
    else continue;
    if (!branch || branch === 'HEAD') continue;
    const e = out.get(branch) || {};
    e[side] = sha;
    out.set(branch, e);
  }
  return out;
}

// Branches in `now` that are new or whose local or origin tip changed since `prev`. A ref that
// disappeared is not a move.
export function movedBranches(prev, now) {
  const moved = [];
  for (const [branch, cur] of now) {
    const old = prev.get(branch);
    if (!old) { moved.push({ branch, kind: 'new' }); continue; }
    const head = cur.head !== undefined && cur.head !== old.head;
    const remote = cur.remote !== undefined && cur.remote !== old.remote;
    if (head) moved.push({ branch, kind: 'head' });
    else if (remote) moved.push({ branch, kind: 'remote' });
  }
  return moved;
}

async function pool(items, limit, fn) {
  let i = 0;
  const worker = async () => { while (i < items.length) { const item = items[i++]; await fn(item); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

// run(cmd, args, { cwd, timeout }) -> { ok, stdout, error }; repos() -> [{ dir, slug }] (sync or async).
export function createRefWatch({ run, repos, onMoved, now = Date.now, debounceMs = REF_DEBOUNCE_MS, concurrency = REF_CONCURRENCY }) {
  const snaps = new Map();   // dir -> branch -> { head, remote }
  const lastFired = new Map(); // slug + branch -> ms
  const pending = new Map();   // slug + branch -> { slug, branch, kind }: moved, waiting out the debounce
  let running = null;
  let state = { ok: true, at: null, repos: 0, error: null };

  async function scanRepo(repo, errors) {
    const r = await run('git', ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes'], { cwd: repo.dir, timeout: GIT_TIMEOUT_MS });
    if (!r || !r.ok) { errors.push(`${repo.slug}: ${(r && r.error) || 'git for-each-ref failed'}`); return; }
    const next = parseRefs(r.stdout);
    const prev = snaps.get(repo.dir);
    snaps.set(repo.dir, next);
    if (!prev) return; // baseline
    for (const m of movedBranches(prev, next)) {
      const key = `${repo.slug}\0${m.branch}`;
      pending.set(key, { slug: repo.slug, branch: m.branch, kind: pending.get(key)?.kind || m.kind });
    }
  }

  async function runScan() {
    const list = (await repos()) || [];
    const errors = [], fired = [];
    const known = new Set(list.map(r => r.dir));
    for (const dir of [...snaps.keys()]) if (!known.has(dir)) snaps.delete(dir); // a checkout that went away
    await pool(list, concurrency, repo => scanRepo(repo, errors).catch(e => errors.push(`${repo.slug}: ${e && e.message ? e.message : e}`)));
    const t = now();
    const due = [];
    for (const [key, m] of pending) {
      if (t - (lastFired.get(key) ?? -Infinity) < debounceMs) continue; // fires on a later scan, once the window passes
      pending.delete(key); lastFired.set(key, t); due.push(m);
    }
    for (const [key, at] of lastFired) if (t - at > debounceMs * 6) lastFired.delete(key);
    await pool(due, concurrency, async m => {
      try { await onMoved(m.slug, m.branch, m.kind); fired.push(m); }
      catch (e) { errors.push(`${m.slug} ${m.branch}: ${e && e.message ? e.message : e}`); }
    });
    state = { ok: !errors.length, at: new Date(now()).toISOString(), repos: list.length, error: errors.length ? errors.slice(0, 3).join('; ') : null };
    return { repos: list.length, moved: fired, errors };
  }

  // One scan; a scan already running is joined, never overlapped.
  function scan() {
    if (!running) running = runScan().finally(() => { running = null; });
    return running;
  }
  return { scan, state: () => state };
}

// The list of checkouts to scan, from the directories the board knows (ledger worktrees, live
// terminal folders). Each directory resolves to its git common dir, so a repo with many worktrees
// is one entry. Resolutions are cached; a directory that no longer exists drops out, and the whole
// list is rebuilt at most every `ttl`, so a new worktree is picked up within minutes.
export function createRepoFinder({ run, dirs, exists, now = Date.now, ttl = REPO_REFRESH_MS }) {
  const resolved = new Map(); // dir -> { dir: commonDir, slug } (only successes are cached)
  let list = [], builtAt = -Infinity;

  async function resolve(dir) {
    const c = await run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: dir, timeout: GIT_TIMEOUT_MS });
    if (!c || !c.ok || !c.stdout.trim()) return null;
    const o = await run('git', ['config', '--get', 'remote.origin.url'], { cwd: dir, timeout: GIT_TIMEOUT_MS });
    const slug = o && o.ok ? parseSlug(o.stdout) : null;
    return slug ? { dir: c.stdout.trim(), slug } : null;
  }

  async function build() {
    const want = [...new Set((await dirs()).filter(Boolean))].filter(d => exists(d));
    for (const d of [...resolved.keys()]) if (!want.includes(d)) resolved.delete(d);
    await pool(want.filter(d => !resolved.has(d)), REF_CONCURRENCY, async d => { try { const r = await resolve(d); if (r) resolved.set(d, r); } catch (e) { /* not a usable checkout */ } });
    const byCommon = new Map();
    for (const d of want) { const r = resolved.get(d); if (r && !byCommon.has(r.dir)) byCommon.set(r.dir, r); }
    return [...byCommon.values()];
  }

  return async function repos() {
    if (now() - builtAt >= ttl) { list = await build(); builtAt = now(); }
    return list;
  };
}
