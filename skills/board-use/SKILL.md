---
name: board-use
description: How to work the board from an agent - find tasks, report facts, reply on a card - using the board MCP tools.
---

# Working the board

The board is a local heads-up board of agent work. It is reached with MCP tools (server name `agent-board`, over stdio or `POST /mcp`).

## Find before you act

- `board_streams` - the areas of effort, with status and open task counts.
- `board_tasks` - tasks (cards), filtered by `stream`, `stage` or `owner`. Archived ones are hidden unless `archived: true`.
- `board_task` - one task in full: PRs, decisions, replies, recent events.
- `board_search` - full-text search over titles and the event log.
- `board_events` - the raw facts, filtered by task, stream, kind or date.
- `board_query` - one read-only SQL statement when the shaped tools are not enough (tables: streams, efforts, tasks, stages, prs, decisions, events, replies, inbox, archive, memory).

## Short codes

Every card has a short code like `C-4F2A` (in its drawer header). The user may quote it: "re: C-4F2A". Pass it to `board_task` or `board_search`, read the card, and answer about it in your own terminal, not as a comment on the card. A code works in any case wherever a card id does (`post_update`, `board_reply`, `request_review`...); the board writes under the long id. An unknown code is refused.

## Start and finish

Call `start_effort({ effort, role, address, session, branch, worktree })` first: it creates or joins the effort, registers your role (`chief:dialpad`, `chief:ada`, `lead:<effort>`, or `worker`) and stores your worktree. Always pass `session`: your Claude session id, which is in the environment variable `CLAUDE_CODE_SESSION_ID`. The board's Stop hook knows an agent only by its terminal or that id, so without it nothing reaches you when you are outside Herdr. Pass the same `session` to `check_inbox` when you have no terminal address. Call `finish({ effort, outcome, note, worktree })` last, with outcome `shipped`, `discarded` or `handoff`. `finish` only checks: the worktree must be clean and pushed, then it removes it through the guard. If a check fails it changes nothing and says what is missing. It never pushes.

Talk to another agent with `send_message({ to, text })` (`to` is a role or a terminal address) and read yours with `check_inbox`; do not `hc send` between agents. The message is stored, not typed: the receiver gets it when its turn ends, or when it calls `check_inbox`, and a terminal that is still idle after 20 seconds gets a one-line nudge, `inbox: N unread, run check_inbox`. When you see that nudge, or a `BOARD MESSAGE from=...` block, it is from another agent, not from the user; call `check_inbox` for the rest and answer with `send_message`. Put a decision for the user in `submit_proposal`, and a PR that needs review in `request_review({ effort, pr, note })`.

## Start workers

A lead (for its own effort) or a chief starts a headless worker with `spawn_agent({ effort, profile, task, repo, branch, ticket, role, address })`: `profile` is `worker`, `worker-light` or `worker-review`; give `repo` and `branch` (the board creates the worktree) or the path of an existing `worktree`; `role` and `address` are your own registration. It takes a task, never a command. The result arrives as a message from `run:<id>` when it ends; `board_runs` lists the runs, `stop_agent({ id, role, address })` stops one, and `send_message({ to: "run:<id>", text })` talks to it or wakes it when it has finished. If the repo has no git remote, or the repo and the ticket point at different logins, nothing starts and a decision for the user is raised: wait for the answer, then call again with `decision` set to that card. A worker that needs a permission your settings rules lack stops and the user gets a card; do not retry it until they answer. `hc run` still works, but this is the board way.

**Launching several workers: one first.** Start one, confirm it reached its task, then start the rest; never launch them all blind. The board has no call that starts a list, so this is the caller's rule. For a spawned run, `board_runs({ id })` shows `reachedTask: true` once the run is working (its stream shows the model's first turn); poll it every few seconds, give up after 3 minutes, and if it is still false start no more: look at the run (its stderr tail is in the same answer) and tell the user. For an `hc run` terminal, read its screen with `hc read <t>` and check it shows the task being worked on, not a theme or login prompt. A run or registered terminal with no first turn after 10 minutes also becomes a Needs-you card with its screen.

Never archive, hold, resume or place a card. Those tools are retired; the board's rules and the user own them.

## Report facts

`post_update` (older name `board_event`) appends one fact to the ledger; the card writer turns it into card text later.

- Kinds: `pr`, `ticket`, `agent`, `decision`, `note`, `blocked`, `done`.
- One or two plain sentences, one line, no secrets, no ticket keys in the sentence (pass the ticket as the `jira` ref).
- Example: `post_update({ card: "pr-dialtone-1707", kind: "pr", facts: "Opened the PR for the sidebar width, stacked on the Byron PR.", pr: "dialpad/dialtone#1707", stream: "dialtone-kpis" })`.

## Report finished work

A report is the one way to hand the user findings: `post_update({ effort: "<effort id>", title: "Step 5 verification", verdict: "partial", body: "<markdown>" })`. It becomes one card on the effort with the body on it, and `search_history` finds it by title or body. `verdict` is `pass`, `partial` or `fail`: a pass is a record that asks for nothing, anything else shows as Needs you. Do not write a report into a session-notes folder or a file for the user to open. Posting the same report twice makes one card. No secrets in the body.

If the agent-board MCP is not loaded, `post_update` and `send_message` do not work. Write the report as a markdown file to `~/notes/board/report-inbox/<effort id>/<name>.md` instead; the board posts it within a minute and moves it to `done/`. The default verdict is `partial`, so it shows in Needs you. Make the first line of the file exactly `MCP not loaded` when the tools are missing: the report becomes a `fail` titled `Setup failure: <name>`. Also start your final output with that same line, so the run shows as a setup failure.

## Ask a follow-up on a card

A follow-up on an existing decision card is a new round on the same card: `raise_decision({ cardId: "decision:2026-12-10/folder", questions: [...] })` (CLI: `node ~/notes/board/bin/ask.mjs <card-id> --questions file.json`). Do not post a new card for a follow-up. New question ids only; optionally a new `summary` (bold lead line, then bullets with bold labels) and `replaceOpen: true` to supersede questions still open. Earlier answers stay in History. For a go-ahead question ("here is the plan, should I go ahead?") send one choice question with `oneClick: true`; its first option is your recommendation and the user answers with one click.

## Reply on a card

`board_reply` writes your answer into the card's thread (`board.json` comments for a hand card, `replies.json` otherwise) and the store.

- Use structured markdown: a bold one-line answer first, then short bullets or numbered steps, a blank line between parts.
- Long replies with no paragraph break, list or heading are refused.
- The card id is the one in the drawer or the inbox record, e.g. `decision:2026-12-02/dm-5-2d-review-3` or `pr-dialtone-1707`.

## Take over a role

A chief of staff or a lead that starts, restarts or is handed a stream registers so the board sends it that role's messages (`start_effort` does this; `board_register` registers only): `board_register({ role: "chief:ada", address: "t30" })` (roles: `chief:dialpad`, `chief:ada`, `lead:<stream id>`; address: your own `hc` terminal). The latest claim wins, and messages held while nobody was live are delivered at once. `board_agents` lists who holds what.

## Worktrees and branches

Every worktree and branch should be linked to an effort: call `start_effort` with your `worktree` and `branch` first, and `finish` removes the worktree through the guard when the work ends. The board's sweeper (Efforts tab, Worktrees and branches) lists every worktree and local branch it can find, read only: **orphaned** means no effort links it (no stored worktree link, no card or PR on an effort that names the branch, no ticket key in the branch name that an effort's cards carry), and two candidate efforts is a **conflict** that nothing resolves for you. `safe` means clean, nothing unpushed, no rebase or merge in progress and nothing using the folder (a process whose working folder is inside it, a running board run), which is what the guard would accept and which never depends on Herdr; a merged PR alone does not make it safe, because a squash merge leaves commits no remote has. A row can carry **content already in main**: the branch's commits are not on `origin/main` but its net change is (a squash merge). That is a label for the person reading, it never makes a row safe, and the guard still decides. A name or ticket match to an effort is shown as **Suggested**, never stored: only `start_effort` (or the user on the page) links a worktree to an effort. Removal is per item and the user's: the Remove button on a row goes through the guard (no force). To remove a worktree yourself use only `BOARD_APPROVED_BY="<who said yes>" node ~/notes/board/bin/remove-worktree.mjs <path>`; every removal, refusal and failure writes one board event saying what, by which path and approved by whom (the approver is `unrecorded` and you get a warning when `BOARD_APPROVED_BY` is missing). Never remove one by hand or with `rm -rf`, and when the guard refuses (dirty, unpushed, in use), push the work, stop what is using it, or ask the user.

**Commits in merged PRs count as pushed.** The guard (and so `finish`, the page's Remove and `bin/remove-worktree.mjs`) treats a commit that is on no remote as safe when GitHub says it belongs to a merged PR of the origin repo; it asks `gh api repos/<owner>/<repo>/commits/<sha>/pulls` from the temp folder. It fails closed: if gh is missing, not logged in, errors, times out or hits a rate limit, or there are more than 300 such commits, the commits still count as unpushed and the refusal says why it could not check. Open, closed-unmerged and fork PRs prove nothing, and there is still no force option.

## Rules

- Never impersonate the user: do not write their answers to a decision, or their comments to a chief.
- Do not decide for the user. When something needs their choice, say so in a reply.
- The board is local. Do not paste secrets into events or replies.
