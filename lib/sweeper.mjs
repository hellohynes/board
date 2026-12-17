// The worktree and branch sweeper: lists every git worktree and local branch the board can find, says which effort each one belongs to (or that it is
// orphaned), and says whether it looks safe to remove. It is read only: it never removes, fetches, pushes or writes the store. Removal is a separate,
// per-item action that goes through the guard (lib/worktree-guard.mjs); see removeItem below.
//
// What it reads, per item: git (worktree list, for-each-ref, status, rev-list), the board's stored PR links (pr_final, the branch ledger, cards with a
// branch), one `gh pr list` per repo (from a neutral folder, see GH_CWD), one `lsof` for every process's working folder, the board's own runs, and `hc ls`
// for live terminals (an extra signal: with Herdr off the others still work). A check that fails is reported as unknown for that item, never guessed.
// Calls are one at a time, each with a timeout, and a scan stops at CALL_CAP git calls.
import { lstatSync, readFileSync, readdirSync, realpathSync, existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { git as gitq } from './gitq.mjs';
import { run as runCmd, hcLs } from './hc.mjs';
import { readSpawnSettings } from './spawnsettings.mjs';
import { readPlacement } from './effortlink.mjs';
import { cardTicketIds } from './placement.mjs';
import { loadAliases, makeResolver } from './effortalias.mjs';
import { executeJob, PROTECTED_BRANCH } from './cleanup.mjs';
import { removeWorktree as guardRemove } from './worktree-guard.mjs';
import { runLsof, processesIn, boardUsersOf, inUseReasons, makeInUse } from './inuse.mjs';
import { createContentChecker, newBudget } from './contentinmain.mjs';
import { APPROVER, effortForPath, recordRemoval } from './removalevent.mjs';
import { makeMergedCheck, prList, runGh } from './mergedcommits.mjs';

export const CALL_CAP = 2500; // git calls per scan; past it an item's facts are unknown
export const GIT_TIMEOUT = 20000;
export const SCAN_EVERY_MS = 10 * 60e3;
export const MERGED_MS = 60000; // per scan, for every merged-PR lookup together (its own budget, apart from the content check's)
const MERGED_NO_TTL = 15 * 60e3; // a scan trusts a "not in a merged PR" answer for 15 minutes (a "yes" never expires)
export const CLASSES = ['safe', 'needs a look', 'unknown'];
// gh from a folder with no git origin: the ~/.local/bin/gh shim swaps in the personal token for any cwd whose origin is a hellohynes repo, and the board lives in one.
const GH_CWD = tmpdir();
const TICKET = /\b[A-Z][A-Z0-9]+-\d+\b/g;

const realOf = p => { try { return realpathSync(p); } catch { return null; } };
const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const inside = (p, root) => p === root || p.startsWith(root + sep);

// ---- finding the repos ----
// The primary repo (as the folder `git -C` should use) of a folder that has a .git, without running git: a clone's .git is a folder, a linked worktree's is a file
// that names <common dir>/worktrees/<name>. Returns { repo } or { error }.
export function repoOf(dir) {
  let st; try { st = lstatSync(join(dir, '.git')); } catch { return { error: 'not a git repository' }; }
  if (st.isDirectory()) return { repo: realOf(dir) || dir };
  let text; try { text = readFileSync(join(dir, '.git'), 'utf8'); } catch { return { error: 'its .git file cannot be read' }; }
  const m = /^gitdir:\s*(.+)$/m.exec(text);
  if (!m) return { error: 'its .git file names no git directory' };
  const gd = resolve(dir, m[1].trim()), i = gd.lastIndexOf(`${sep}worktrees${sep}`);
  if (i <= 0) return { error: 'a git directory that is not a linked worktree' };
  const common = gd.slice(0, i);
  if (!existsSync(common)) return { error: 'its primary clone is gone' };
  return { repo: realOf(basename(common) === '.git' ? dirname(common) : common) || common };
}

const gitDirs = (root, depth) => { // folders under root, up to `depth` levels, that have a .git
  const out = [];
  const walk = (d, left) => {
    let names; try { names = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of names) {
      if (!e.isDirectory() || e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = join(d, e.name);
      if (existsSync(join(p, '.git'))) out.push(p); else if (left > 0) walk(p, left - 1);
    }
  };
  walk(root, depth - 1);
  return out;
};

// The repos to scan: [{ path, from }] (path may be broken; the scan reports it). `extra` adds explicit paths (tests, a settings list).
export function discoverRepos({ db = null, home = homedir(), env = process.env, extra = [] } = {}) {
  const cand = new Map(); // key (real path or the raw path) -> { path, from, error? }
  const add = (path, from) => {
    const r = repoOf(path);
    if (r.repo) { if (!cand.has(r.repo)) cand.set(r.repo, { path: r.repo, from }); return; }
    if (!cand.has(path)) cand.set(path, { path, from, error: r.error });
  };
  const settings = db ? readSpawnSettings(db, { env, home }) : { allowedFolders: [], worktreeRoot: join(home, '.board', 'worktrees') };
  for (const f of settings.allowedFolders) {
    if (!existsSync(f)) { cand.set(f, { path: f, from: 'allowed folder', error: 'the folder does not exist' }); continue; }
    if (existsSync(join(f, '.git'))) add(f, 'allowed folder'); else for (const d of gitDirs(f, 1)) add(d, 'allowed folder');
  }
  for (const d of gitDirs(join(home, 'Projects'), 1)) add(d, '~/Projects');
  // Worktree folders: a worktree whose primary clone lives anywhere is found through its own .git file.
  for (const root of [join(home, '.herdr', 'worktrees'), settings.worktreeRoot]) for (const d of gitDirs(root, 3)) add(d, 'worktree folder');
  if (db) for (const r of db.prepare('SELECT DISTINCT path FROM effort_worktrees').all()) if (existsSync(r.path)) add(r.path, 'effort link');
  for (const p of extra) add(p, 'given');
  return [...cand.values()];
}

// ---- reading what the store knows (links and PRs) ----
// Everything the linker and the PR lookup need, read once per scan. Nothing here is written back.
export function readEvidence(db) {
  const pl = readPlacement(db);
  const resolver = pl.efforts.length ? makeResolver({ efforts: pl.efforts, aliases: loadAliases(db) }) : id => id || null;
  const names = new Map(pl.efforts.map(e => [e.id, e.title || e.id]));
  const taskEffort = id => (pl.placed.get(id) || {}).effortId || null;
  const stored = db.prepare('SELECT effort_id, path, branch FROM effort_worktrees').all().map(r => ({ effort: resolver(r.effort_id) || r.effort_id, path: realOf(r.path) || r.path, branch: r.branch || null }));
  // A card or PR on an effort that names a branch: the card's own branch, the PR's head branch (pr_final), and the branch ledger's effort.
  const branchOwners = []; // { effort, branch, repo (owner/repo or null), alias (ledger name or null), via }
  const prOf = new Map(); // `${repo}#${n}` -> { branch }
  for (const f of db.prepare('SELECT key, value FROM pr_final').all()) prOf.set(f.key, parse(f.value, {}) || {});
  const taskPrs = new Map();
  for (const p of db.prepare('SELECT task_id, repo, n, state FROM prs').all()) { if (!taskPrs.has(p.task_id)) taskPrs.set(p.task_id, []); taskPrs.get(p.task_id).push(p); }
  for (const t of pl.tasks) {
    const effort = taskEffort(t.id); if (!effort) continue;
    for (const p of taskPrs.get(t.id) || []) { const b = (prOf.get(`${p.repo}#${p.n}`) || {}).branch; if (b) branchOwners.push({ effort, branch: b, repo: p.repo, alias: null, via: `PR ${p.repo}#${p.n} on card ${t.id}` }); }
  }
  for (const t of db.prepare("SELECT id, branch FROM tasks WHERE branch IS NOT NULL AND branch != ''").all()) {
    const effort = taskEffort(t.id); if (effort) branchOwners.push({ effort, branch: t.branch, repo: null, alias: null, via: `card ${t.id} names the branch` });
  }
  for (const r of db.prepare("SELECT repo, branch, effort, pr_number, data FROM branches WHERE effort IS NOT NULL AND effort != ''").all()) {
    const effort = resolver(r.effort); if (!effort) continue;
    const url = ((parse(r.data, {}) || {}).pr || {}).url || '';
    const m = /github\.com\/([^/]+\/[^/]+)\/pull\//.exec(url);
    branchOwners.push({ effort, branch: r.branch, repo: m ? m[1] : null, alias: r.repo || null, via: `the branch ledger lists it on ${effort}` });
  }
  // Ticket keys each effort's cards carry (stored placement only, like the Unassigned planner: a suggestion never counts as evidence).
  const ticketEfforts = new Map(); // key -> Set(effort)
  for (const t of pl.tasks) {
    const effort = taskEffort(t.id); if (!effort) continue;
    const card = parse(t.data, {}) || {};
    for (const k of cardTicketIds({ ...card, ref: t.ref || card.ref, title: t.title })) { if (!ticketEfforts.has(k)) ticketEfforts.set(k, new Set()); ticketEfforts.get(k).add(effort); }
  }
  // Stored PR facts per branch, for the PR state column.
  const prs = []; // { repo (owner/repo), branch, n, state }
  for (const [key, v] of prOf) {
    const m = /^(.+)#(\d+)$/.exec(key); if (!m || !v.branch) continue;
    const st = db.prepare('SELECT state FROM pr_final WHERE key = ?').get(key);
    prs.push({ repo: m[1], branch: v.branch, n: Number(m[2]), state: st ? st.state : null, source: 'stored PR' });
  }
  for (const r of db.prepare("SELECT repo, branch, pr_number, pr_state, data FROM branches WHERE pr_number IS NOT NULL").all()) {
    const url = ((parse(r.data, {}) || {}).pr || {}).url || '';
    const m = /github\.com\/([^/]+\/[^/]+)\/pull\//.exec(url);
    prs.push({ repo: m ? m[1] : null, alias: r.repo, branch: r.branch, n: Number(r.pr_number), state: String(r.pr_state || '').toLowerCase() || null, source: 'branch ledger' });
  }
  return { names, stored, branchOwners, ticketEfforts, prs };
}

// ---- linking an item to an effort ----
// item: { path, branch, ownerRepo, repoName }. -> { state: 'linked' | 'orphaned' | 'conflict', suggested, efforts: [{ id, name, via, source }] }.
// source 'stored' is a link an agent wrote with start_effort (effort_worktrees); every other tier (a card or PR naming the branch, a ticket key in the branch name)
// is only a 'suggested' match by name. `suggested` is true when no effort has a stored link, so the page labels the row a suggestion. The sweeper never writes a link.
// Candidates come from every tier; one effort across them is linked, two or more is a conflict (shown, never resolved by a guess), none is orphaned.
export function linkItem(item, ev) {
  const cand = new Map(); // effort -> { via: [], stored: bool }
  const add = (effort, via, stored = false) => { if (!effort) return; if (!cand.has(effort)) cand.set(effort, { via: [], stored: false }); const c = cand.get(effort); if (!c.via.includes(via)) c.via.push(via); if (stored) c.stored = true; };
  for (const s of ev.stored) if (item.path && s.path === item.path) add(s.effort, 'a worktree link the effort stored', true);
  for (const o of ev.branchOwners) {
    if (!item.branch || o.branch !== item.branch) continue;
    if (o.repo && item.ownerRepo && o.repo !== item.ownerRepo) continue;
    if (!o.repo && o.alias && item.repoName && o.alias !== item.repoName) continue;
    add(o.effort, o.via);
  }
  if (item.branch) for (const k of new Set(item.branch.match(TICKET) || [])) for (const e of ev.ticketEfforts.get(k) || []) add(e, `ticket ${k} in the branch name is on a card of this effort`);
  const efforts = [...cand].map(([id, c]) => ({ id, name: ev.names.get(id) || id, via: c.via.join('; '), source: c.stored ? 'stored' : 'suggested' }));
  return { state: efforts.length === 0 ? 'orphaned' : efforts.length === 1 ? 'linked' : 'conflict', suggested: efforts.length > 0 && efforts.every(e => e.source === 'suggested'), efforts };
}

// ---- classifying for removal ----
// item facts: dirty (n | null), unpushed (n | null; commits on no remote that GitHub does not hold in a merged PR, see lib/mergedcommits.mjs), operation (bool | null),
// mergedCommits ({ count, prs } | null), mergedUnchecked (why the merged-PR lookup could not finish | null), terminal ('live' | 'none' | 'unknown'), pr ({ state } | null),
// inUse ({ processCheck: 'ok' | 'unavailable', processes, runs, agents } | absent for a branch).
// safe: clean, nothing unpushed, no operation in progress, nothing using the folder: what the guard would accept. needs a look: any definite reason to hold (a process,
// a board run or a live terminal in the folder is one). unknown: a check could not be made (git failed, the process check could not run) and nothing else holds it.
// Herdr not answering is not a reason by itself: processes and board runs are checked without it. Never safe when dirty or unpushed, whatever the PR says.
export function classify(it) {
  const reasons = [];
  if (it.kind === 'worktree' && it.dirty > 0) reasons.push(`${plural(it.dirty, 'changed path')} not committed`);
  if (it.unpushed > 0) reasons.push(`${plural(it.unpushed, 'commit')} on no remote${it.mergedCommits ? ` (${plural(it.mergedCommits.count, 'other commit')} in merged PR ${prList(it.mergedCommits.prs)}, not counted)` : ''}${it.mergedUnchecked ? ` (could not check merged PRs: ${it.mergedUnchecked})` : ''}${it.pr && it.pr.state === 'merged' ? ' (its PR merged: a squash merge leaves these behind)' : ''}`);
  if (it.operation) reasons.push('a rebase, merge, cherry-pick or revert is in progress');
  if (it.pr && it.pr.state === 'open') reasons.push(`PR #${it.pr.n} is open`);
  if (it.inUse) reasons.push(...inUseReasons(it.inUse));
  if (it.terminal === 'live') reasons.push('a live terminal is in it');
  if (reasons.length) return { class: 'needs a look', reasons };
  const unknown = [];
  if (it.kind === 'worktree' && it.dirty == null) unknown.push('could not read its status');
  if (it.unpushed == null) unknown.push('could not count its unpushed commits');
  if (it.kind === 'worktree' && it.operation == null) unknown.push('could not check for a rebase or merge in progress');
  if (it.inUse && it.inUse.processCheck === 'unavailable') unknown.push(`process check unavailable (${it.inUse.processError || 'lsof did not answer'})`);
  if (unknown.length) return { class: 'unknown', reasons: unknown };
  return { class: 'safe', reasons: [] };
}

// ---- the scan ----
// One git call at a time with a timeout, counted against the cap. Never rejects.
function makeGit({ git = gitq, cap = CALL_CAP, timeout = GIT_TIMEOUT } = {}) {
  const state = { calls: 0, capped: false };
  const run = async (cwd, args, o = {}) => {
    if (state.calls >= cap) { state.capped = true; return { ok: false, timedOut: false, out: '', err: 'the per-scan git call cap was reached' }; }
    state.calls += 1;
    try { return await git(cwd, args, { timeout, ...o }); } catch (e) { return { ok: false, timedOut: false, out: '', err: String((e && e.message) || e) }; }
  };
  return { run, state };
}

function parseWorktrees(text) {
  const out = []; let cur = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('worktree ')) { cur = { path: line.slice(9) }; out.push(cur); }
    else if (cur && line.startsWith('HEAD ')) cur.head = line.slice(5);
    else if (cur && line.startsWith('branch ')) cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
    else if (cur && line === 'detached') cur.detached = true;
    else if (cur && line === 'bare') cur.bare = true;
    else if (cur && line.startsWith('prunable')) cur.prunable = line.slice(9) || true;
  }
  return out;
}
const trackAhead = track => { // %(upstream:track): '', '[ahead 2]', '[behind 1]', '[ahead 2, behind 1]', '[gone]'
  if (track === '[gone]') return { gone: true, ahead: null };
  const m = /ahead (\d+)/.exec(track || ''); return { gone: false, ahead: m ? Number(m[1]) : 0 };
};
const ownerRepoOf = url => { const m = /github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?$/.exec(String(url || '').trim()); return m ? m[1] : null; };

// The PR for a branch: stored facts and gh facts together; an open PR wins, then merged, then closed.
function prFor({ ownerRepo, repoName, branch, stored, gh }) {
  const found = [];
  for (const p of stored) if (p.branch === branch && ((p.repo && p.repo === ownerRepo) || (!p.repo && p.alias && p.alias === repoName))) found.push({ n: p.n, state: p.state, source: p.source });
  for (const p of (gh && gh.get(branch)) || []) found.push(p);
  const known = found.filter(p => ['open', 'merged', 'closed'].includes(p.state));
  if (!known.length) return null;
  const rank = { open: 0, merged: 1, closed: 2 };
  return known.sort((a, b) => rank[a.state] - rank[b.state] || b.n - a.n)[0];
}

async function ghPrs(ownerRepo, gh) { // branch -> [{ n, state, source: 'gh' }], or null when gh could not answer
  if (!gh || !ownerRepo) return null;
  const r = await gh(['pr', 'list', '--repo', ownerRepo, '--state', 'all', '--limit', '500', '--json', 'number,state,headRefName']);
  if (!r.ok) return null;
  let rows; try { rows = JSON.parse(r.stdout); } catch { return null; }
  const map = new Map();
  for (const p of rows) { if (!map.has(p.headRefName)) map.set(p.headRefName, []); map.get(p.headRefName).push({ n: p.number, state: String(p.state || '').toLowerCase(), source: 'gh' }); }
  return map;
}

// One repo: its worktrees and the local branches that have none. -> { repo, items, error? }
async function scanRepo(repoPath, ctx) {
  const { g, ev, terminals, now, procs, db, contentCheck, mergedCheck, mergedUntil } = ctx;
  const listed = await g.run(repoPath, ['worktree', 'list', '--porcelain']);
  if (!listed.ok) return { repo: { path: repoPath, error: listed.err.split('\n')[0] || 'git worktree list failed' }, items: [] };
  const trees = parseWorktrees(listed.out);
  const refsOut = await g.run(repoPath, ['for-each-ref', 'refs/heads', '--format=%(refname:lstrip=2)\t%(objectname:short)\t%(upstream:short)\t%(upstream:track)\t%(committerdate:unix)\t%(worktreepath)']);
  const refs = new Map();
  if (refsOut.ok) for (const line of refsOut.out.split('\n').filter(Boolean)) { const [name, sha, up, track, at, wt] = line.split('\t'); refs.set(name, { sha, up, track, at: Number(at) || null, wt: wt || null }); }
  const originUrl = await g.run(repoPath, ['config', '--get', 'remote.origin.url']);
  const ownerRepo = originUrl.ok ? ownerRepoOf(originUrl.out) : null;
  const repoName = ownerRepo ? ownerRepo.split('/')[1] : basename(repoPath);
  // The base branch: what origin/HEAD points to, else the first of the usual names that exists on origin.
  let base = null;
  const head = await g.run(repoPath, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
  if (head.ok && head.out) base = head.out;
  else for (const b of ['main', 'master', 'staging', 'develop']) if ((await g.run(repoPath, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${b}`])).ok) { base = `origin/${b}`; break; }
  const ghMap = await ghPrs(ownerRepo, ctx.gh);
  const content = contentCheck ? contentCheck(base) : null; // a checker bound to this repo's base branch; null when there is none

  const items = [];
  const unpushedOf = async (cwd, ref, rev) => { // what the guard counts: ahead of the upstream, else on no remote at all
    const t = ref && ref.up ? trackAhead(ref.track) : null;
    if (t && !t.gone) return t.ahead;
    const r = await g.run(cwd, ['rev-list', '--count', rev, '--not', '--remotes']);
    const n = parseInt(r.out, 10); return r.ok && !Number.isNaN(n) ? n : null;
  };
  // Of the commits the guard counts as unpushed, the ones GitHub holds in a merged PR of this repo. Only items that have unpushed commits are asked about, within the scan's
  // own time budget (branches may use the first half, so a long branch list cannot starve the worktrees). -> { proven, prs, reason } or null when nothing was asked.
  const mergedOf = async (kind, cwd, ref, rev, count) => {
    if (!mergedCheck || !ownerRepo || !(count > 0)) return null;
    const t = ref && ref.up ? trackAhead(ref.track) : null;
    const listed = await g.run(cwd, ['rev-list', ...(t && !t.gone ? [`${rev}@{u}..${rev}`] : [rev, '--not', '--remotes'])]);
    if (!listed.ok) return { proven: [], prs: [], reason: 'could not list the commits' };
    const until = kind === 'branch' ? mergedUntil.start + (mergedUntil.until - mergedUntil.start) / 2 : mergedUntil.until;
    return mergedCheck({ ownerRepo, shas: listed.out.split('\n').map(l => l.trim()).filter(Boolean), deadline: until });
  };
  const aheadOf = async (cwd, rev) => {
    if (!base) return null;
    const r = await g.run(cwd, ['rev-list', '--count', `${base}..${rev}`]);
    const n = parseInt(r.out, 10); return r.ok && !Number.isNaN(n) ? n : null;
  };
  const build = async ({ kind, path, branch, sha, ref, cwd, rev, dirty, operation, lastCommit }) => {
    let unpushed = await unpushedOf(cwd, ref, rev), mergedCommits = null, mergedUnchecked = null;
    const proof = await mergedOf(kind, cwd, ref, rev, unpushed);
    if (proof) {
      if (proof.proven.length) { mergedCommits = { count: proof.proven.length, prs: proof.prs.slice(0, 5) }; unpushed -= proof.proven.length; }
      if (proof.reason && unpushed > 0) mergedUnchecked = proof.reason;
    }
    const aheadOfBase = await aheadOf(cwd, rev);
    const pr = prFor({ ownerRepo, repoName, branch, stored: ev.prs, gh: ghMap });
    const merged = (aheadOfBase === 0 && !!base) || (pr && pr.state === 'merged') || false;
    const live = terminals.ok ? (path ? terminals.list.filter(t => t.cwd === path || t.cwd.startsWith(path + sep)).map(t => t.address) : []) : null;
    let inUse = null; // what is using the folder, from signals that do not need Herdr: processes (one lsof for the scan), board runs, agents on a live terminal
    if (kind === 'worktree' && path) {
      const p = processesIn(path, procs), b = boardUsersOf(db, path, { terminals: terminals.ok ? terminals.list.map(t => t.address) : null });
      inUse = { processCheck: p.ok ? 'ok' : 'unavailable', processError: p.ok ? null : p.error, processes: p.ok ? p.users : [], runs: b.runs, agents: b.agents };
    }
    const it = {
      id: `${kind}:${repoPath}:${path || branch}`, kind, repo: ownerRepo || repoName, ownerRepo, repoPath, path: path || null, branch: branch || null, head: sha || null,
      dirty, unpushed, mergedCommits, mergedUnchecked, aheadOfBase, base, operation, merged,
      pr: pr ? { n: pr.n, state: pr.state, source: pr.source } : null,
      lastCommitAt: lastCommit ? new Date(lastCommit * 1000).toISOString() : null,
      ageDays: lastCommit ? Math.max(0, Math.floor((now - lastCommit * 1000) / 86400e3)) : null,
      terminal: live === null ? 'unknown' : live.length ? 'live' : 'none', terminals: live || [], inUse,
      contentInMain: null,
    };
    Object.assign(it, classify(it), { link: linkItem({ path: it.path, branch: it.branch, ownerRepo, repoName }, ev) });
    // A label with evidence, only for a branch with commits origin/<base> lacks. It is set after the class: it never changes it.
    if (content && aheadOfBase > 0) it.contentInMain = await content({ cwd, rev, kind });
    return it;
  };

  const onBranch = new Set();
  for (const [i, w] of trees.entries()) {
    if (w.branch) onBranch.add(w.branch);
    if (i === 0 || w.bare) continue; // the primary checkout is not a linked worktree: nothing here removes it
    const path = realOf(w.path) || w.path;
    const ref = w.branch ? refs.get(w.branch) : null;
    if (w.prunable || !existsSync(w.path)) { // git still lists a folder that is gone
      items.push({ id: `worktree:${repoPath}:${path}`, kind: 'worktree', repo: ownerRepo || repoName, ownerRepo, repoPath, path, branch: w.branch || null, head: (w.head || '').slice(0, 9) || null, dirty: null, unpushed: null, mergedCommits: null, mergedUnchecked: null, aheadOfBase: null, base, operation: null, merged: false, pr: null, lastCommitAt: null, ageDays: null, terminal: 'none', terminals: [], inUse: null, contentInMain: null, missing: true, class: 'needs a look', reasons: ['the folder is gone; git still lists it (git worktree prune clears it)'], link: linkItem({ path, branch: w.branch, ownerRepo, repoName }, ev) });
      continue;
    }
    const st = await g.run(path, ['status', '--porcelain=v1', '--untracked-files=all']);
    const dirty = st.ok ? st.out.split('\n').filter(Boolean).length : null;
    const marks = await g.run(path, ['rev-parse', '--path-format=absolute', '--git-path', 'rebase-merge', '--git-path', 'rebase-apply', '--git-path', 'MERGE_HEAD', '--git-path', 'CHERRY_PICK_HEAD', '--git-path', 'REVERT_HEAD']);
    const operation = marks.ok ? marks.out.split('\n').filter(Boolean).some(existsSync) : null;
    let lastCommit = ref && ref.at;
    if (!lastCommit) { const l = await g.run(path, ['log', '-1', '--format=%ct', 'HEAD']); lastCommit = l.ok ? Number(l.out) || null : null; }
    items.push(await build({ kind: 'worktree', path, branch: w.branch || null, sha: ref ? ref.sha : (w.head || '').slice(0, 9), ref, cwd: path, rev: 'HEAD', dirty, operation, lastCommit }));
  }
  // Branches no worktree holds (the primary's own branch counts as held). A protected branch is never listed.
  for (const [name, ref] of refs) {
    if (onBranch.has(name) || ref.wt || PROTECTED_BRANCH.test(name)) continue;
    items.push(await build({ kind: 'branch', path: null, branch: name, sha: ref.sha, ref, cwd: repoPath, rev: name, dirty: null, operation: false, lastCommit: ref.at }));
  }
  return { repo: { path: repoPath, name: repoName, ok: true, base, worktrees: Math.max(0, trees.length - 1), branches: refs.size, ghChecked: !!ghMap }, items };
}

const sortItems = items => {
  const rank = it => (it.link.state === 'orphaned' ? 0 : it.link.state === 'conflict' ? 1 : 2) * 10 + (it.class === 'safe' ? 0 : it.class === 'unknown' ? 2 : 1) * 3 + (it.kind === 'worktree' ? 0 : 1);
  return items.sort((a, b) => rank(a) - rank(b) || String(a.repo).localeCompare(String(b.repo)) || String(a.branch || a.path).localeCompare(String(b.branch || b.path)));
};
export function countItems(items) {
  const n = { total: items.length, worktrees: 0, branches: 0, orphaned: 0, linked: 0, suggested: 0, conflict: 0, safe: 0, needsLook: 0, unknown: 0, safeOrphans: 0 };
  for (const it of items) {
    n[it.kind === 'worktree' ? 'worktrees' : 'branches'] += 1;
    n[it.link.state === 'orphaned' ? 'orphaned' : it.link.state === 'conflict' ? 'conflict' : it.link.suggested ? 'suggested' : 'linked'] += 1;
    n[it.class === 'safe' ? 'safe' : it.class === 'unknown' ? 'unknown' : 'needsLook'] += 1;
    if (it.class === 'safe' && it.link.state === 'orphaned') n.safeOrphans += 1;
  }
  return n;
}

// One scan. opts: db (the store: links, PR facts, settings), repos (explicit paths, in addition to discovery; { only: true } skips discovery), gh (an async (args) -> { ok, stdout }
// or false for none; default: the gh binary from a neutral folder), hc (an async () -> { ok, terminals }; default hcLs), procs (an async () -> { ok, list }; default one lsof,
// time capped at 10 s: when it fails every worktree is "unknown", never safe), git (test double), cap, timeout, now, home, env, contentMs (the whole-scan budget for the
// content-in-main check), merged (the gh runner for the merged-PR lookup, (args, { cwd, timeout }) -> { ok, stdout, ... }; false for none; by default the real gh from a neutral folder,
// but off when `gh` was given as false or a test double, so a test never reaches the network), mergedMs (that lookup's budget for the whole scan).
// -> { at, durationMs, calls, capped, repos: [{ path, ok, error? }], terminals: { ok, error? }, processes: { ok, error? }, items, counts }. One repo failing never stops the others.
export async function scanWorktrees({ db = null, repos: extra = [], only = false, gh, merged, hc = hcLs, procs = runLsof, git, cap, timeout, now = Date.now(), home, env, onlyRepo = null, contentMs, mergedMs = MERGED_MS } = {}) {
  const started = Date.now();
  const g = makeGit({ git, cap, timeout });
  const ghRun = gh === false ? null : gh || (async args => { const r = await runCmd('gh', args, { cwd: GH_CWD, timeout: 60000 }); return { ok: r.ok, stdout: r.stdout }; });
  let ev;
  try { ev = db ? readEvidence(db) : { names: new Map(), stored: [], branchOwners: [], ticketEfforts: new Map(), prs: [] }; }
  catch (e) { ev = { names: new Map(), stored: [], branchOwners: [], ticketEfforts: new Map(), prs: [] }; }
  const t = await hc().catch(e => ({ ok: false, error: String((e && e.message) || e) }));
  const terminals = t && t.ok ? { ok: true, list: (t.terminals || []).filter(x => x.state === 'live' && x.cwd).map(x => ({ address: x.address, cwd: realOf(x.cwd) || x.cwd })) } : { ok: false, error: (t && t.error) || 'hc did not answer' };
  const procList = await Promise.resolve().then(() => procs()).catch(e => ({ ok: false, error: String((e && e.message) || e) })); // one lsof for the whole scan
  // The 60 s for the content check is for the whole scan, not per repo. Worktrees and branches get a budget each, so a long branch list never starves the worktrees.
  const budgets = { worktree: newBudget(contentMs || undefined), branch: newBudget(contentMs || undefined) };
  const contentCheck = base => contentRouter({ run: g.run, base, budgets });
  const mergedGh = merged === false ? null : merged || (gh === undefined ? runGh : null);
  const mergedCheck = mergedGh ? makeMergedCheck({ gh: mergedGh, noTtlMs: MERGED_NO_TTL }) : null;
  const mergedUntil = { start: Date.now(), until: Date.now() + mergedMs };
  const found = onlyRepo ? [{ path: onlyRepo, from: 'rescan' }] : only ? extra.map(p => { const r = repoOf(p); return r.repo ? { path: r.repo, from: 'given' } : { path: p, from: 'given', error: r.error }; }) : discoverRepos({ db, home, env, extra });
  const repoOut = [], items = [];
  for (const c of found) {
    if (c.error) { repoOut.push({ path: c.path, ok: false, error: c.error }); continue; }
    try {
      const r = await scanRepo(c.path, { g, ev, terminals, gh: ghRun, now, procs: procList, db, contentCheck, mergedCheck, mergedUntil });
      repoOut.push(r.repo.error ? { ...r.repo, ok: false } : r.repo); items.push(...r.items);
    } catch (e) { repoOut.push({ path: c.path, ok: false, error: String((e && e.message) || e).slice(0, 200) }); }
  }
  sortItems(items);
  return { at: new Date().toISOString(), durationMs: Date.now() - started, calls: g.state.calls, capped: g.state.capped, repos: repoOut, terminals: terminals.ok ? { ok: true } : { ok: false, error: terminals.error }, processes: procList && procList.ok ? { ok: true } : { ok: false, error: (procList && procList.error) || 'the process check did not run' }, items, counts: countItems(items) };
}

// One content checker per kind, so a long branch list cannot use up the budget the worktrees need. -> ({ cwd, rev, kind }) -> label, or null without a base.
export function contentRouter({ run, base, budgets }) {
  if (!base) return null;
  const by = { worktree: createContentChecker({ run, base, budget: budgets.worktree }), branch: createContentChecker({ run, base, budget: budgets.branch }) };
  return ({ cwd, rev, kind }) => by[kind === 'worktree' ? 'worktree' : 'branch']({ cwd, rev });
}

// ---- the cached scanner the server holds ----
// One scan at a time (a second request while one runs gets the same result). `last` is what the page shows with its "last checked" time.
export function createSweeper({ db, scan = scanWorktrees, scanOpts = {}, guard = guardRemove, run = runCmd, log = () => {}, every = SCAN_EVERY_MS } = {}) {
  let last = null, running = null, timer = null, first = null;
  const doScan = (opts = {}) => {
    if (running) return running;
    running = (async () => {
      try { const r = await scan({ db, ...scanOpts, ...opts }); if (opts.onlyRepo) last = merge(last, r, opts.onlyRepo); else last = r; return last; }
      catch (e) { log('sweeper scan failed:', e.message); return last; }
      finally { running = null; }
    })();
    return running;
  };
  // A one-repo rescan replaces that repo's items and keeps the rest of the last scan.
  const merge = (prev, r, repoPath) => {
    if (!prev) return r;
    const items = sortItems([...prev.items.filter(i => i.repoPath !== repoPath), ...r.items]);
    return { ...prev, repos: [...prev.repos.filter(x => x.path !== repoPath), ...r.repos], items, counts: countItems(items), calls: prev.calls + r.calls, capped: prev.capped || r.capped };
  };
  const get = () => last;
  // The guard with the store-aware in-use check (board runs as well as processes). A test double passed as `guard` just gets the path.
  const guardOne = path => guard(path, { inUse: makeInUse({ db }) });
  const itemById = id => (last ? last.items.find(i => i.id === id) : null) || null;
  // Remove one listed item. The path always comes from the last scan, never from the request. A worktree goes through the guard only (no force); a branch with no worktree goes
  // through the same `git branch -d` job the archive cleanup uses (merged branches only). Every removal, and every refusal, writes one event (what, via page, approved by the
  // page click); a branch deleted along with its worktree is its own event. An event that cannot be written never blocks the removal: its error comes back as `eventError`.
  // -> { ok, ... } or { ok: false, refused, reasons }.
  async function remove(id) {
    const it = itemById(id);
    if (!it) return { ok: false, status: 404, error: 'that item is not in the last scan; scan again' };
    const effort = (db && it.path && effortForPath(db, it.path)) || (it.link.state === 'linked' ? it.link.efforts[0].id : null); // read before the stored link is dropped
    const eventErrors = [];
    const note = (kind, what, outcome, reasons) => {
      if (!db) return;
      const ev = recordRemoval(db, { kind, what, via: 'page', approvedBy: APPROVER.page, outcome, reasons, repo: it.repo, effort });
      if (!ev.ok) { eventErrors.push(ev.error); log('removal event not written:', ev.error); }
    };
    const refuse = (kind, what, reasons) => { note(kind, what, 'refused', reasons); return { ok: false, status: 409, refused: true, reasons, ...(eventErrors.length ? { eventError: eventErrors.join('; ') } : {}) }; };
    let removedPath = null, branchNote = null, deleted = null;
    if (it.kind === 'worktree') {
      const r = await guardOne(it.path);
      const what = r.what || { path: it.path, branch: it.branch, head: it.head };
      if (!r.ok) return refuse('worktree', what, r.refused ? r.reasons : [r.error || 'the worktree could not be removed']);
      removedPath = r.removed;
      note('worktree', what, 'removed', []);
      if (it.branch && !PROTECTED_BRANCH.test(it.branch) && (it.merged || (it.pr && it.pr.state === 'merged'))) {
        const j = await executeJob({ kind: 'branch', target: it.branch, meta: { primary: it.repoPath } }, { removeWorktree: guardOne, run, hc: null });
        deleted = j.status === 'done' ? it.branch : null;
        branchNote = j.status === 'done' ? `deleted the merged branch ${it.branch}` : `kept the branch ${it.branch}: ${j.detail}`;
        if (j.what && j.status === 'done') note('branch', j.what, 'removed', []);
      } else if (it.branch) branchNote = `kept the branch ${it.branch}`;
      if (db) db.prepare('DELETE FROM effort_worktrees WHERE path = ?').run(removedPath);
    } else {
      const what = { path: null, branch: it.branch, head: it.head };
      if (PROTECTED_BRANCH.test(it.branch || '')) return refuse('branch', what, [`${it.branch} is a protected branch`]);
      const j = await executeJob({ kind: 'branch', target: it.branch, meta: { primary: it.repoPath } }, { removeWorktree: guardOne, run, hc: null });
      if (j.status !== 'done') return refuse('branch', j.what || what, [j.detail || 'the branch could not be deleted']);
      note('branch', j.what || what, 'removed', []);
      deleted = it.branch;
    }
    if (last) { const items = last.items.filter(i => i.id !== it.id); last = { ...last, items, counts: countItems(items) }; } // the row is gone at once; the repo rescan below fills in what is left (the kept branch)
    await doScan({ onlyRepo: it.repoPath });
    return { ok: true, removed: removedPath, deletedBranch: deleted, note: branchNote, ...(eventErrors.length ? { eventError: eventErrors.join('; ') } : {}) };
  }
  function start({ firstMs = 45e3 } = {}) {
    first = setTimeout(() => doScan(), firstMs); first.unref();
    timer = setInterval(() => doScan(), every); timer.unref();
  }
  const stop = () => { clearTimeout(first); clearInterval(timer); };
  return { scan: doScan, get, itemById, remove, start, stop, running: () => !!running, idle: () => running || Promise.resolve() };
}
