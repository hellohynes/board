// "Remove with backup": save the work on a worktree that the guard (worktree-guard.mjs) would refuse, then remove it with
// `git worktree remove --force`. The guard stays flag-less on purpose; this is a separate path that only the user can start,
// because the entry point (bin/remove-worktree-backup.mjs) refuses without a real terminal and this module needs a typed answer
// from that terminal. There is deliberately no option here that skips the typed confirmation or the backup checks.
//
// The backup goes to <sessions>/<today>/backups/worktree-commits/<repo>_<name>/:
//   commits.bundle   the commits no remote has (the same range the guard counts)
//   changes.patch    `git diff HEAD --binary`: staged and unstaged edits to tracked files
//   untracked.tar    untracked, non-ignored files up to 5 MB each; SKIPPED.txt lists what was left out and why
// The backup is verified (bundle verify, patch applies to a clean copy of HEAD, tar reads back) before anything is removed.
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { run } from './worktree-guard.mjs';
import { makeInUse } from './inuse.mjs';
import { recordRemoval } from './removalevent.mjs';

export const APPROVED_BY = 'Joshua (hand-run backup mode)';
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_UNTRACKED_PATHS = 500;

const real = p => { try { return realpathSync(p); } catch { return null; } };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const mb = n => (n < 1024 * 1024 ? `${n ? Math.max(1, Math.round(n / 1024)) : 0} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Bytes git prints for a command, without holding them in memory (a large diff would overflow the guard's run buffer).
function streamTo(args, cwd, sink) {
  return new Promise(resolve => {
    const child = spawn('git', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stdout.on('data', c => sink(c));
    child.stderr.on('data', c => { err += c; });
    child.on('error', e => resolve({ ok: false, error: e.message }));
    child.on('close', code => resolve(code === 0 ? { ok: true } : { ok: false, error: err.trim() || `exit ${code}` }));
  });
}

// -> { ok: true, removed, backup, what } | { ok: false, refused: true, reasons, what } | { ok: false, error, what }. Never throws.
// prompt(question) -> Promise<string> is the user's typed answer; the entry point wires it to /dev/tty. Without one nothing runs.
export async function backupAndRemove(path, {
  prompt, say = console.log, run: runner = run, inUse = makeInUse(), db = null, effort = null,
  sessionsDir = join(homedir(), 'notes', 'sessions'), now = new Date(),
} = {}) {
  const what = { path: String(path), branch: null, head: null };
  try {
    if (typeof prompt !== 'function') return { ok: false, refused: true, reasons: ['there is no terminal to ask for the confirmation'], what };
    const git = (cwd, ...args) => runner('git', args, { cwd });
    const dir = real(path);
    if (!dir) return { ok: false, error: `not a worktree: ${path} does not exist`, what };
    const common = await git(dir, 'rev-parse', '--path-format=absolute', '--git-common-dir');
    what.path = dir;
    if (!common.ok) return { ok: false, error: `not a worktree: ${dir} is not inside a git repository`, what };
    const listed = await git(common.stdout.trim(), 'worktree', 'list', '--porcelain');
    if (!listed.ok) return { ok: false, error: `could not list worktrees: ${listed.error}`, what };
    const trees = listed.stdout.split('\n').filter(l => l.startsWith('worktree ')).map(l => real(l.slice(9)) || l.slice(9));
    if (!trees.length || !trees.includes(dir)) return { ok: false, error: `not a worktree: ${dir} is not a registered worktree of its repository`, what };
    const headRef = await git(dir, 'rev-parse', '--short=9', 'HEAD'), branchRef = await git(dir, 'symbolic-ref', '--short', '-q', 'HEAD');
    if (headRef.ok) what.head = headRef.stdout.trim() || null;
    if (branchRef.ok) what.branch = branchRef.stdout.trim() || null;
    if (dir === trees[0]) return { ok: false, refused: true, reasons: [`${dir} is the primary checkout, not a linked worktree`], what };

    // The guard's in-use check, unchanged: a live process or board run in the folder holds it back, and no backup changes that.
    const using = await inUse(dir);
    if (using.reasons.length) return { ok: false, refused: true, reasons: using.reasons, what };

    // The same range the guard counts as unpushed.
    const upstream = await git(dir, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}');
    const range = upstream.ok ? ['@{u}..HEAD'] : ['HEAD', '--not', '--remotes'];
    const subjects = await git(dir, 'log', '--format=%h %s', ...range);
    if (!subjects.ok) return { ok: false, error: `could not list the commits no remote has: ${subjects.error}`, what };
    const commits = subjects.stdout.split('\n').filter(Boolean);
    const status = await git(dir, 'status', '--porcelain=v1', '--untracked-files=all');
    if (!status.ok) return { ok: false, error: `could not read the status: ${status.error}`, what };
    const changed = status.stdout.split('\n').filter(l => l && !l.startsWith('??')).length;
    const others = await git(dir, 'ls-files', '--others', '--exclude-standard', '-z');
    if (!others.ok) return { ok: false, error: `could not list untracked files: ${others.error}`, what };
    const untracked = others.stdout.split('\0').filter(Boolean);
    const take = [], skipped = [];
    let takeBytes = 0;
    for (const f of untracked) {
      let size = 0; try { size = lstatSync(join(dir, f)).size; } catch { skipped.push({ file: f, why: 'could not be read' }); continue; }
      if (size > MAX_FILE_BYTES) skipped.push({ file: f, why: `${mb(size)}, over the ${mb(MAX_FILE_BYTES)} limit` });
      else { take.push(f); takeBytes += size; }
    }
    let patchBytes = 0;
    const counted = await streamTo(['diff', 'HEAD', '--binary'], dir, c => { patchBytes += c.length; });
    if (!counted.ok) return { ok: false, error: `could not read the changes: ${counted.error}`, what };
    const marks = await git(dir, 'rev-parse', '--path-format=absolute', '--git-path', 'rebase-merge', '--git-path', 'rebase-apply', '--git-path', 'MERGE_HEAD', '--git-path', 'CHERRY_PICK_HEAD', '--git-path', 'REVERT_HEAD');
    const midOperation = marks.ok && marks.stdout.split('\n').filter(Boolean).some(existsSync);

    say(`Worktree: ${dir}`);
    say(`Branch:   ${what.branch || '(detached HEAD)'} at ${what.head || '?'}`);
    say(`Commits no remote has: ${commits.length}${commits.length ? '' : ' (nothing to bundle)'}`);
    for (const c of commits.slice(0, 20)) say(`  ${c}`);
    if (commits.length > 20) say(`  ...and ${commits.length - 20} more`);
    say(`Changed tracked paths: ${changed} (patch ${mb(patchBytes)})`);
    say(`Untracked files: ${untracked.length}, saving ${take.length} (${mb(takeBytes)})`);
    if (skipped.length) say(`Skipped, too big or unreadable: ${skipped.length} (listed in SKIPPED.txt)`);
    say('Not saved: files git ignores (such as node_modules), stashes are untouched, and the folder itself.');
    if (midOperation) say('Warning: a rebase, merge, cherry-pick or revert is in progress; that state is not saved.');

    let saveUntracked = true;
    if (untracked.length > MAX_UNTRACKED_PATHS) {
      const tops = new Map();
      for (const f of untracked) { const t = f.includes('/') ? `${f.split('/')[0]}/` : '(top level)'; tops.set(t, (tops.get(t) || 0) + 1); }
      say(`There are ${untracked.length} untracked files, more than ${MAX_UNTRACKED_PATHS}, so they will not be archived. Top-level folders:`);
      for (const [t, n] of [...tops].sort((a, b) => b[1] - a[1]).slice(0, 15)) say(`  ${t}  ${plural(n, 'file')}`);
      const go = String(await prompt('Continue and remove without saving the untracked files? [y/N] ')).trim().toLowerCase();
      if (go !== 'y' && go !== 'yes') return { ok: false, refused: true, reasons: [`declined: ${untracked.length} untracked files would not be saved`], what };
      saveUntracked = false;
    }

    const folder = basename(dir);
    const typed = String(await prompt(`Type the folder name (${folder}) to back up and remove it: `)).trim();
    if (typed !== folder) return { ok: false, refused: true, reasons: ['the folder name was not typed, so nothing was removed'], what };

    // The backup folder is never reused: an earlier backup of the same name stays as it is.
    const dayDir = join(sessionsDir, today(now), 'backups', 'worktree-commits');
    const stem = `${basename(trees[0])}_${folder}`.replace(/[^\w.-]+/g, '-');
    let backup = join(dayDir, stem);
    for (let i = 2; existsSync(backup); i++) backup = join(dayDir, `${stem}-${i}`);
    mkdirSync(backup, { recursive: true });
    const fail = (error) => ({ ok: false, error: `${error}. Nothing was removed; what was saved so far is in ${backup}`, what });

    if (commits.length) {
      const ref = what.branch || 'HEAD';
      const bundleRange = upstream.ok ? [`@{u}..${ref}`] : [ref, '--not', '--remotes'];
      const made = await git(dir, 'bundle', 'create', join(backup, 'commits.bundle'), ...bundleRange);
      if (!made.ok) return fail(`could not write the bundle: ${made.error}`);
      const ok = await git(dir, 'bundle', 'verify', join(backup, 'commits.bundle'));
      if (!ok.ok) return fail(`the bundle did not verify: ${ok.error}`);
      // `bundle verify` passes a bundle cut down to its header (0 refs), so also require the branch tip inside it.
      const tip = await git(dir, 'rev-parse', ref), heads = await git(dir, 'bundle', 'list-heads', join(backup, 'commits.bundle'));
      if (!tip.ok || !heads.ok || !heads.stdout.includes(tip.stdout.trim())) return fail('the bundle did not verify: it does not hold the branch tip');
    }
    if (patchBytes) {
      const patch = join(backup, 'changes.patch');
      const out = [];
      const wrote = await streamTo(['diff', 'HEAD', '--binary'], dir, c => out.push(c));
      if (!wrote.ok) return fail(`could not write the patch: ${wrote.error}`);
      writeFileSync(patch, Buffer.concat(out));
      // Applies cleanly to a plain copy of HEAD, made without touching the repository.
      const scratch = mkdtempSync(join(tmpdir(), 'wt-backup-check-'));
      try {
        const headTar = join(scratch, '.head.tar'), copy = join(scratch, 'copy');
        mkdirSync(copy);
        const arch = await git(dir, 'archive', '--format=tar', '-o', headTar, 'HEAD');
        const open = arch.ok ? await runner('tar', ['-xf', headTar, '-C', copy], { cwd: scratch, timeout: 600000 }) : arch;
        if (!open.ok) return fail(`could not make a clean copy of HEAD to check the patch: ${open.error}`);
        const check = await runner('git', ['apply', '--check', patch], { cwd: copy });
        if (!check.ok) return fail(`the patch does not apply to a clean copy of HEAD: ${check.error}`);
      } finally { rmSync(scratch, { recursive: true, force: true }); }
    }
    if (saveUntracked && take.length) {
      const list = join(backup, '.untracked-list');
      writeFileSync(list, take.join('\0') + '\0');
      const tar = join(backup, 'untracked.tar');
      const packed = await runner('tar', ['-cf', tar, '-C', dir, '--null', '-T', list], { cwd: dir, timeout: 600000 });
      rmSync(list, { force: true });
      if (!packed.ok) return fail(`could not archive the untracked files: ${packed.error}`);
      const back = await runner('tar', ['-tf', tar], { cwd: dir, timeout: 600000 });
      if (!back.ok || back.stdout.split('\n').filter(Boolean).length < take.length) return fail('the untracked archive did not read back');
    }
    if (skipped.length) writeFileSync(join(backup, 'SKIPPED.txt'), skipped.map(s => `${s.file}\t${s.why}`).join('\n') + '\n');
    say(`Backup verified: ${backup}`);

    // Last look at the folder before the destructive step.
    const again = await inUse(dir);
    if (again.reasons.length) return { ok: false, refused: true, reasons: again.reasons, what };
    const removed = await runner('git', ['worktree', 'remove', '--force', dir], { cwd: trees[0], timeout: 600000 });
    if (!removed.ok) return { ok: false, refused: true, reasons: [`git refused to remove it: ${removed.error}`], what };

    // A long mixed-case path can look like a credential to the event writer, which then drops the event; retry with just the backup folder's name.
    const write = extra => recordRemoval(db, { kind: 'worktree', what, via: 'cli', approvedBy: APPROVED_BY, outcome: 'removed', effort, extra });
    let ev = write({ backup });
    if (!ev.ok) ev = write({ backup: basename(backup) });
    return { ok: true, removed: dir, backup, what, event: ev };
  } catch (e) { return { ok: false, error: String((e && e.message) || e).slice(0, 200), what }; }
}
