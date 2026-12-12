// Where an unattended run may work. A headless claude skips the "trust this folder" prompt, so the folder rule is the user's, decided in advance:
//  - the configured worktree root (BOARD_WORKTREES or the setting; a run's folder must be strictly inside it),
//  - folders the user listed in the board settings (the folder itself or anything inside it),
//  - ~/.herdr/worktrees, only while it still holds at least one worktree (checked now, so once the cleanup empties it, it is no longer allowed).
// The folder must itself be the top level of a git repo or worktree, which rules out "a parent of a repo" too. The user's home folder, and any
// folder above it, is never allowed. Every path is resolved with realpath first, so a symlink cannot lead out.
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { git } from './gitq.mjs';

export const realOf = p => { try { return realpathSync(p); } catch { return null; } };
const under = (p, root, { strict = false } = {}) => (p === root ? !strict : p.startsWith(root === sep ? sep : root + sep));
// True when p is the home folder or contains it. Compared on realpaths where they exist, so a symlinked home cannot slip through.
export function isHomeOrAncestor(p, home = homedir()) {
  const path = realOf(p) || resolve(String(p)), h = realOf(home) || resolve(home);
  return path === h || under(h, path);
}

// A worktree here is a linked worktree: a folder whose .git is a FILE (git worktree add writes one), as opposed to a clone, whose .git is a folder.
// Looked for a few levels down (<repo>/<folder>, folders may nest).
export function holdsWorktree(root, depth = 4) {
  if (depth < 0) return false;
  let names; try { names = readdirSync(root, { withFileTypes: true }); } catch { return false; }
  for (const d of names) {
    if (!d.isDirectory() || d.name === 'node_modules') continue;
    const p = join(root, d.name);
    let linked = false; try { linked = lstatSync(join(p, '.git')).isFile(); } catch { /* no .git here */ }
    if (linked || holdsWorktree(p, depth - 1)) return true;
  }
  return false;
}

// -> { ok: true, path, via: 'root' | 'listed' | 'herdr' } or { ok: false, error }. settings: { worktreeRoot, allowedFolders }.
export async function checkRunFolder(folder, { settings, home = homedir(), herdrRoot = join(home, '.herdr', 'worktrees') } = {}) {
  if (folder && !isAbsolute(String(folder))) return { ok: false, error: `${String(folder).slice(0, 200)} is not a full path` };
  const path = realOf(String(folder || ''));
  if (!path) return { ok: false, error: `${String(folder || '(none)').slice(0, 200)} does not exist` };
  if (isHomeOrAncestor(path, home)) return { ok: false, error: `${path} is your home folder or a folder above it: an unattended agent never runs there` };
  const top = await git(path, ['rev-parse', '--show-toplevel']);
  if (!top.ok || realOf(top.out) !== path) return { ok: false, error: `${path} is not the top folder of a git repo or worktree: an unattended agent only runs at the top of one` };
  const root = realOf(settings.worktreeRoot);
  if (root && under(path, root, { strict: true })) return { ok: true, path, via: 'root' };
  for (const listed of settings.allowedFolders || []) {
    const l = realOf(listed);
    if (l && !isHomeOrAncestor(l, home) && under(path, l)) return { ok: true, path, via: 'listed' };
  }
  const herdr = realOf(herdrRoot);
  if (herdr && under(path, herdr, { strict: true })) {
    if (holdsWorktree(herdr)) return { ok: true, path, via: 'herdr' };
    return { ok: false, error: `${path} is in ${herdr}, which no longer holds a worktree and is no longer an allowed folder. Add it under allowed folders in the board settings, or use the worktree folder` };
  }
  return { ok: false, error: `${path} is not in an allowed folder. Allowed: the worktree folder ${settings.worktreeRoot}${(settings.allowedFolders || []).length ? `, ${(settings.allowedFolders || []).join(', ')}` : ''}. Add a folder in the board settings, or give repo and branch so the board creates the worktree for you` };
}
