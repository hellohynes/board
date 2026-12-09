#!/usr/bin/env node
// Remove one git worktree, only if it is clean and everything on it is pushed:
//   node ~/notes/board/bin/remove-worktree.mjs <path>
// Exit 0 = removed, 2 = refused (reasons printed, nothing removed), 1 = usage or not a worktree.
// There is no force option; any flag is rejected.
import { removeWorktree } from '../lib/worktree-guard.mjs';

const args = process.argv.slice(2);
if (args.some(a => a.startsWith('-'))) { console.error('refused: there is no force option and no flags. Commit and push the work, or ask the user. Nothing was removed.'); process.exit(2); }
if (args.length !== 1) { console.error('usage: remove-worktree.mjs <path>'); process.exit(1); }
const r = await removeWorktree(args[0]);
if (r.ok) { console.log(`removed: ${r.removed}`); process.exit(0); }
if (r.refused) {
  for (const reason of r.reasons) console.error(`refused: ${reason}`);
  console.error('Nothing was removed. Commit and push the work, or ask the user; do not work around this.');
  process.exit(2);
}
console.error(`error: ${r.error}`);
process.exit(1);
