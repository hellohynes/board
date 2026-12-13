// Cleanup jobs that follow an archive: remove the card's worktree (through the guard only), delete its merged branch, stop its review server.
// The jobs table is the queue: one row per job, run one at a time by the rule engine, so a restart loses nothing and the page can show each result.
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';

export const JOB_KINDS = ['worktree', 'branch', 'server'];
export const JOB_STATUSES = ['queued', 'running', 'done', 'refused', 'error'];
// A branch the team keeps for good: never queued for deletion, whatever a card says.
export const PROTECTED_BRANCH = /^(main|master|staging|develop|next|HEAD)$/;

// meta is JSON the job needs when it runs (the primary clone and branch for a branch job).
export function migrateJobs(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, card_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('worktree', 'branch', 'server')), target TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'refused', 'error')),
      detail TEXT, created_at TEXT NOT NULL, finished_at TEXT, meta TEXT
    );
    CREATE INDEX IF NOT EXISTS jobs_card ON jobs(card_id);
    CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status);
  `);
}

const parse = s => { try { return s ? JSON.parse(s) : null; } catch { return null; } };
export const jobOut = r => ({ id: Number(r.id), cardId: r.card_id, kind: r.kind, target: r.target, status: r.status, detail: r.detail || null, createdAt: r.created_at, finishedAt: r.finished_at || null, meta: parse(r.meta) });
export const listJobs = (db, cardId = null) => db.prepare(`SELECT * FROM jobs ${cardId ? 'WHERE card_id = ?' : ''} ORDER BY id`).all(...(cardId ? [cardId] : [])).map(jobOut);
export const getJob = (db, id) => { const r = db.prepare('SELECT * FROM jobs WHERE id = ?').get(Number(id)); return r ? jobOut(r) : null; };

// A job for the same card, kind and target that is still open (or refused, waiting for a retry) is not queued twice.
export function queueJob(db, { cardId, kind, target, meta = null, now = new Date() }) {
  if (!JOB_KINDS.includes(kind)) throw new Error(`unknown job kind ${kind}`);
  const open = db.prepare("SELECT id FROM jobs WHERE card_id = ? AND kind = ? AND target = ? AND status IN ('queued', 'running', 'refused')").get(cardId, kind, target);
  if (open) return null;
  const r = db.prepare('INSERT INTO jobs (card_id, kind, target, status, created_at, meta) VALUES (?, ?, ?, ?, ?, ?)').run(cardId, kind, target, 'queued', now.toISOString(), meta ? JSON.stringify(meta) : null);
  return Number(r.lastInsertRowid);
}
export function finishJob(db, id, { status, detail = null, now = new Date() }) {
  db.prepare('UPDATE jobs SET status = ?, detail = ?, finished_at = ? WHERE id = ?').run(status, detail ? String(detail).slice(0, 600) : null, now.toISOString(), id);
}
export const startJob = (db, id) => db.prepare("UPDATE jobs SET status = 'running', detail = NULL, finished_at = NULL WHERE id = ?").run(id);
// A job that was running when the server stopped may have done half its work: say so and let the user retry it.
export function interruptRunning(db, now = new Date()) {
  return db.prepare("UPDATE jobs SET status = 'error', detail = 'interrupted', finished_at = ? WHERE status = 'running'").run(now.toISOString()).changes;
}
export function requeueJob(db, id) {
  return db.prepare("UPDATE jobs SET status = 'queued', detail = NULL, finished_at = NULL WHERE id = ? AND status IN ('refused', 'error')").run(Number(id)).changes;
}
// The next queued job whose card has no refused worktree job: a refusal holds the card's later jobs until the user retries it.
export function nextJob(db) {
  const r = db.prepare(`SELECT * FROM jobs j WHERE status = 'queued'
    AND NOT EXISTS (SELECT 1 FROM jobs b WHERE b.card_id = j.card_id AND b.kind = 'worktree' AND b.status = 'refused') ORDER BY id LIMIT 1`).get();
  return r ? jobOut(r) : null;
}

// ---- finding what to clean up ----
// The branches a card's PRs came from: what GitHub said (pr_final), the branch ledger, and the card's own branch when it is a plain branch name.
export function cardBranches(db, cardId) {
  const out = new Set();
  const add = b => { const s = String(b || '').trim(); if (s && !/\s/.test(s) && !PROTECTED_BRANCH.test(s)) out.add(s); };
  for (const p of db.prepare('SELECT repo, n FROM prs WHERE task_id = ?').all(cardId)) {
    if (!p.repo) continue;
    const f = db.prepare('SELECT value FROM pr_final WHERE key = ?').get(`${p.repo}#${p.n}`);
    add((parse(f && f.value) || {}).branch);
    for (const b of db.prepare('SELECT branch FROM branches WHERE repo = ? AND pr_number = ?').all(p.repo, p.n)) add(b.branch);
  }
  const t = db.prepare('SELECT branch FROM tasks WHERE id = ?').get(cardId);
  add(t && t.branch);
  return [...out];
}

// Linked worktrees under `root` (<root>/<repo name>/<folder>) whose checked-out branch is one of `branches`.
// Only folders under root are ever returned, so a card can never point cleanup at a checkout elsewhere.
export async function findWorktrees({ root, repoNames, branches, run }) {
  const found = [];
  if (!branches.length) return found;
  for (const name of repoNames) {
    const base = join(root, name);
    let dirs = []; try { dirs = readdirSync(base); } catch { continue; }
    for (const d of dirs) {
      const dir = join(base, d);
      if (!existsSync(join(dir, '.git'))) continue;
      const head = await run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir });
      const branch = head.ok ? head.stdout.trim() : '';
      if (!branches.includes(branch)) continue;
      const common = await run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: dir });
      const cd = common.ok ? common.stdout.trim() : '';
      let path; try { path = realpathSync(dir); } catch { continue; }
      let rootReal; try { rootReal = realpathSync(root); } catch { continue; }
      if (!path.startsWith(rootReal + sep)) continue;
      found.push({ path, branch, primary: cd ? (basename(cd) === '.git' ? dirname(cd) : cd) : null });
    }
  }
  return found;
}

// ---- running one job ----
// Never rejects: every outcome is a { status, detail }. `deps`: removeWorktree (the guard), run (execFile), hc ({ get, kill }).
// A job that removed something, or was refused or failed on it, also carries `what` ({ path, branch, head }) for the removal event; one that found the
// thing already gone has none (nothing was removed by this job).
export async function executeJob(job, { removeWorktree, run, hc }) {
  try {
    if (job.kind === 'worktree') {
      const r = await removeWorktree(job.target);
      const what = r.what || { path: job.target, branch: null, head: null };
      if (r.ok) return { status: 'done', detail: `removed ${r.removed}`, what };
      if (r.refused) return { status: 'refused', detail: r.reasons.join('; '), what };
      if (/does not exist/.test(r.error || '')) return { status: 'done', detail: 'already removed' };
      return { status: 'error', detail: r.error || 'the worktree could not be removed', what };
    }
    if (job.kind === 'branch') {
      const { primary } = job.meta || {};
      if (!primary || !existsSync(primary)) return { status: 'error', detail: 'the primary clone is not on disk', what: { path: null, branch: job.target, head: null } };
      const tip = await run('git', ['rev-parse', '--short=9', `refs/heads/${job.target}`], { cwd: primary }); // read before the branch is deleted
      const what = { path: null, branch: job.target, head: tip.ok ? String(tip.stdout || '').trim() || null : null };
      const r = await run('git', ['branch', '-d', job.target], { cwd: primary });
      if (r.ok) return { status: 'done', detail: `deleted branch ${job.target}`, what };
      const why = (r.stderr || r.error || '').trim().split('\n')[0];
      if (/not found/i.test(why)) return { status: 'done', detail: 'branch already gone' };
      // -d only deletes a merged branch. A squash merge leaves the branch looking unmerged: that is a refusal to show, never a force.
      if (/not fully merged/i.test(why)) return { status: 'refused', detail: `${why} (a squash merge leaves it for you to delete)`, what };
      return { status: 'error', detail: why || 'git branch -d failed', what };
    }
    if (job.kind === 'server') {
      const got = await hc.get(job.target);
      if (!got.ok) return /not[ _]found|no terminal|no such|unknown terminal/i.test(got.error || '') ? { status: 'done', detail: 'terminal already gone' } : { status: 'error', detail: got.error };
      if (!/^srv-/.test(got.term.name || '')) return { status: 'done', detail: 'no longer a review server; left running' };
      const k = await hc.kill(job.target);
      return k.ok ? { status: 'done', detail: `stopped ${got.term.name}` } : { status: 'error', detail: k.error || 'hc kill failed' };
    }
    return { status: 'error', detail: `unknown job kind ${job.kind}` };
  } catch (e) { return { status: 'error', detail: String((e && e.message) || e).slice(0, 300) }; }
}
