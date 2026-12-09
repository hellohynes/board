#!/usr/bin/env node
// The branch ledger generator: builds branches.json (the snapshot `node bin/db.mjs branches-import --file` reads).
//
// STATUS: not implemented yet. The snapshot is still made outside this repo, so the import is a
// snapshot of someone else's audit. This file is the plan for moving that generator here, where it
// can run on every refresh. Do not fake the output: a wrong ledger sends the wrong batches to the
// Now panel, and a merge batch is a dangerous thing to get wrong.
//
// What it needs, per (repo, worktree):
//   - the worktrees and branches: `git worktree list --porcelain` and `git branch --list` in each repo,
//     plus ahead/behind/dirty from `git status --porcelain=v2 --branch`;
//   - the PR: `gh pr list --head <branch> --json number,state,url,updatedAt,mergedAt,mergeable,reviewDecision`
//     and `gh api graphql` for the review threads (text, resolved, author) so a drafted reply can be attached;
//   - ownership: `hc ls` for the terminals and servers that live in the worktree;
//   - the effort: the stream whose worktree/branch it is, or the branch name's prefix;
//   - the stage and next move, one rule each, from PR state + merge mode + dirty/pushed + close-out proof:
//     approved and clean -> "queue it" (batch queue-approved), merged and provably shipped -> "close out"
//     (batch close-out-merged), merged but not provably shipped -> unshipped, quiet for N days -> keep or drop,
//     a human review thread -> "answer the review" with who = me.
//   - merge_mode from the repo's setting (squash/rebase/merge) and close_out_candidate from the proof the
//     branch's content is on the trunk.
//
// Then: write the rows atomically as branches.json (one array), and the existing import
// (`importBranches` in lib/branches.mjs) upserts them and writes one branch_stage event per change.
// Refresh would call it before `deriveItems`, behind a flag, so a failed run leaves the last ledger.
// A close-out that removes a worktree must go through `bin/remove-worktree.mjs` (it refuses dirty or unpushed ones; no force option).
//
// Run it with no arguments to print this plan.

const plan = `The branch ledger generator is not implemented yet.

It will read git worktrees/branches, gh PR state and review threads, hc ownership and the
stream's effort, derive a stage and next move per branch, and write branches.json for
"node bin/db.mjs branches-import --file branches.json".

The plan and the inputs it needs are in the header of ${new URL(import.meta.url).pathname}.
`;

console.log(plan);
process.exitCode = 1;
