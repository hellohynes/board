// The settings for agents the board starts (GET/POST /api/spawn/settings): what the form shows and what it sends back.
// The server validates and refuses a folder that is the home folder or above it; this file only converts between the form's text and the API's values.

export const FIELDS = ['worktreeRoot', 'allowedFolders', 'maxRuns', 'runMinutes', 'path', 'claudeBin'];

// The API's settings -> the form: every field is text, the allowed folders one per line.
export function formFromSettings(s) {
  return { worktreeRoot: s.worktreeRoot || '', allowedFolders: (s.allowedFolders || []).join('\n'), maxRuns: String(s.maxRuns ?? ''), runMinutes: String(s.runMinutes ?? ''), path: s.path || '', claudeBin: s.claudeBin || '' };
}

// The form -> a patch with only what changed from `saved`, or { error } for a number field that is not a whole number.
// A field the environment sets (BOARD_WORKTREES, CLAUDE_BIN) is never sent: the server would take the environment over it anyway.
export function patchFromForm(form, saved) {
  const was = formFromSettings(saved), patch = {};
  const locked = { worktreeRoot: saved.worktreeRootSource === 'env', claudeBin: saved.claudeBinSource === 'env' };
  const changed = k => String(form[k] ?? '').trim() !== String(was[k]).trim() && !locked[k];
  if (changed('worktreeRoot')) patch.worktree_root = form.worktreeRoot.trim();
  if (changed('allowedFolders')) patch.allowed_folders = form.allowedFolders.split('\n').map(x => x.trim()).filter(Boolean);
  for (const [k, key, name] of [['maxRuns', 'max_runs', 'Most agents at once'], ['runMinutes', 'run_minutes', 'Time limit']]) {
    if (!changed(k)) continue;
    const t = String(form[k]).trim();
    if (!/^\d+$/.test(t)) return { error: `${name} must be a whole number.` };
    patch[key] = Number(t);
  }
  if (changed('path')) patch.path = form.path.trim();
  if (changed('claudeBin')) patch.claude_bin = form.claudeBin.trim();
  return { patch };
}
