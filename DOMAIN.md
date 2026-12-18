# The board's domain

One page for what the words mean. `SPEC.md` has the exact UI behavior; `lib/db.mjs` has the schema.

## The shape of work

- **Stream**: an ongoing area of effort (a team, a project, a product area). It has an id, a name, a status (`active`, `blocked`, `paused`, `done`), a `next` line, and usually a lead terminal. Each stream file in `~/notes/memory/streams` is ingested into the database as the effort's stream record (`effort_streams`); the board reads the database copy, and the file stays an input written through the `remember` script. It may also carry an `area`, a `window` (`live`, `today`, `paused`; null means not said), a deprecated `tier` (`focus`, `supporting`, `spike`, `side`, `paused`) and `serves` (the stream it supports): these rank efforts and are never seeded. The window ranks an effort now; tier no longer does.
- **Effort**: the unit of work, one record that cards and sub-efforts hang off (`efforts` table). Each stream is promoted to an effort whose id is the stream's id, so there is one id per effort; where two ids named one effort, one is canonical and the other is an **alias** (`effort_aliases`) that resolves to it wherever an effort id is read or written. Round ids (`-r2`, `-round3`) are never efforts: a round is a folded card under its effort. The effort row, its `parent_id` (a sub-effort nests one level) and the card link (`tasks.effort_id`) are stored identity; its status is derived from facts and never set by an agent. Name, area, window and tier are still read through the stream. Who writes a link: the human (assign, accept a suggestion) and an agent through `start_effort` (a new effort never links cards by itself). A card whose own stream names an effort counts as linked. The sweeper and ingestion only **propose** a link (a ticket key, PR or branch name): a proposal is an unassigned card with a suggested effort, never a stored link, and the human accepts it. A card on no effort is **Unassigned**: you assign it, accept its suggestion, or archive it from the Efforts tab, singly or in batches. Before the backfill (`bin/efforts-backfill.mjs`) the table is empty and each stream is listed as an effort.
- **Umbrella card**: one card that stands for a whole effort and carries many of its PRs (`umbrella: true`, or at least 5 PRs on the card whose id is the effort id or the slug of its name). It is the effort's index, not a task to review: it stays off the board columns and the Now queue and is listed on the Efforts tab.
- **Task**: the unit of work. It is what the page draws as a **card**. A task has a title, a stream (and effort), a stage, a status, an owner, a summary, and optionally PRs, a terminal, decisions, replies and attachments.
- **Branch**: one git branch of one repo, from the branch ledger (`branches` table). It carries the org, effort, stage, the next move and who owes it, its PR (number, state, review threads), merge mode, dirty/pushed, worktree, ownership and whether it is a close-out candidate. A branch whose next move is the user's (`who = me`) becomes a Now item: the batches ("Merge N approved PRs", "Close out N merged branches", "Keep or drop N quiet branches", "Unshipped work") are one item each with the branches in the payload, while each PR review thread is its own item with its drafted reply.
- **Stage**: the column a task sits in; there are five. Each has a **kind** that automation targets, plus a free name, order and color. `todo` (To Do): nobody is working on it (Parked, Needs a next step). `progress` (In Progress): an agent is working, the chief is replying to an answer, a branch is being built, local review, checks failing, conflicts or changes requested (the work is on the author). `blocked` (Blocked): waiting on you (label Needs decision) or blocked on something else (label Blocked). `review` (Review): a PR is open and waiting for review or approval, including approved and mergeable (label Ready to merge). `done` (Done): merged or finished. The five built-in stages cannot be removed; you can rename and reorder them and add custom stages of these kinds. A PR or terminal still lands in the stage of the right kind. The stored stage of a task (`tasks.stage_id`) is always the stage the board drew it in. The eleven ids used before (`idle`, `building`, `responding`, `chief`, `local-review`, `needs`, `waiting`, `ready`, ...) are read as the stage they became.
- **Status**: the card's label, the detail inside a stage: Working, Chief replying, Needs decision, Needs a next step, Checks failing, Changes requested, Ready to merge, Blocked, Parked, and PR details such as "Approved, checks running". A label that would only repeat the stage's name is left off the badge. **Activity** (`working`, `chief-replying`) is separate from the stage: an agent working on an approved, clean PR leaves the card in Review, label Ready to merge, activity working.
- **Owner**: who owes the next move: `you`, `chief`, `ada-chief`, `lead`, `worker`, `reviewer`, `agent`, `external`, or nobody.

## Runs

- **Run**: one `claude -p` process the board started for a worker (`agent_runs` table), with a status (`running`, `finished`, `failed`, `stopped`, `blocked`), the login it ran as, who started it (`spawned_by`, a role) and a folder under `<board dir>/runs/<id>/` with its task, output, error log and exit code. A **wake** of a finished run is a new run with `parent_run` set and the same session. A run is not an agent registration: leads and chiefs register at a terminal; workers the board starts are known by their session.
- **Login**: `dialpad` (`~/.claude`) or `ada` (`~/.claude-ada`), chosen from the git remote org of the repo the run is in. An effort's **area** is a label from the same source and never decides a login.
- **Blocked**: a run whose final result lists permissions it was denied. It is a card for the user, and the same denied permission counted across runs is how the board proposes a settings rule.

## The log

- **Event**: one immutable fact, appended to `events.jsonl` and the `events` table. Kinds: `pr`, `ticket`, `agent`, `decision`, `note`, `blocked`, `done`, `progress` (`progress` stays in the log: it never reaches the items or the feed), plus the card lifecycle kinds the board writes itself: `card_opened` (a decision card's drawer was opened), `card_answered` (a send with at least one real answer), `card_needs_info` (a send whose every answer was "I need more information") and `card_resolved` (a decision card answered, stale or archived), and `branch_stage` (a branch's stage changed on a ledger import; its stream ref is the branch's effort). An event names a card and may carry refs (a PR, a ticket, a terminal, a stream).
  `waiting_on_me` is not a column of an event: it is a consumer's reading of the log. Set it true only for `card_opened` (an open card waits on the user); the other card kinds are outcomes, not asks.
- **Decision**: a question on a card (`choice`, `multi`, `toggle`, `text`; `scale` and `rank` are read-only), made by the decision-surface skill in `~/notes/sessions/<date>/decisions/<folder>/`. Answers are written beside it in `board-answers.json`, never into `decisions.json`.
- **Reply**: a message from the chief on a card, written by `bin/reply.mjs` into `board.json` comments (hand cards) or `replies.json` (everything else).
- **Notification latency**: one `notification_log` row per PR change a GitHub notification or the paced reconcile caught: GitHub's event time, when the targeted refetch reflected it, the gap, and `caught_by` (`notification` or `reconcile`). A change the poll missed appears as a reconcile row. Read the 24-hour measurement with `node bin/db.mjs notifications-report`.
- **Inbox record**: one send from the page (`inbox/<id>.json`) with its attachments, its delivery target and status. An agent-to-agent **message** is also an inbox record (kind `message`); it has a role or address, `read_at` and `nudged_at`, and is never typed into a terminal in full. A hook delivery only offers it; the next hook call from the same agent confirms it.
- **Memory**: a preference, learning, decision or fact (`memory` table), with a scope, tags, a source, and history: a corrected memory closes the old row (`valid_to`, `superseded_by`) and never deletes it.

## Who writes what

- Agents start with `start_effort`, append events and replies (`bin/event.mjs`, `bin/reply.mjs`, or the MCP tools), message each other with `send_message`, and end with `finish`. A message is stored in the inbox and handed over when the receiver's turn ends (a Stop hook), by `check_inbox`, or after 20 seconds unread by a one-line `hc` nudge that carries no text. They never archive, hold or place a card: that belongs to the board's rules and the user. Every call is logged in `mcp_calls`.
- The card writer (`bin/scribe.mjs`) turns events and live PR/stream state into card text. It never sets the column of a card with a PR.
- The server derives columns from evidence (PR state, terminal state), keeps the live cache, and delivers sends to the chief's terminal.
- The page sends answers, comments and chats; it never writes the files directly, and nothing else should: go through the page, the MCP tools or the bin scripts.

## Sending

1. You answer, comment, or start a new effort on the page.
2. The server writes an inbox record and types one line into the chief's terminal: `BOARD ANSWER|COMMENT|CHAT ...` ending with `reply-on-board: node .../bin/reply.mjs <id> "<your reply>"`.
3. The chief does the work and replies with `reply.mjs`, which lands on the card.

Routing picks a **role**, `chief:dialpad` or `chief:ada`, by stream (`ada-*`), terminal parent chain, or card id; a stream's lead is `lead:<stream id>`. An **agent** registers at an `hc` terminal address to hold a role (one active holder per role, latest claim wins); the board resolves the role to the holder when it sends, and keeps a send as `held` while nobody is live.

## Linear (shadow)

- **Access**: the Linear API key for the Ada workspace lives in the macOS keychain under the service name `board-linear` (`security find-generic-password -s board-linear -w`). The board server reads it in memory; it is never written to a file or a record, and with no key the Linear source is simply unavailable.
- **Scope**: issues assigned to or created by the user in the AGI and LOOP teams, plus any issue a card, branch or PR names. One paginated list call per refresh.
- **Stale check (live)**: an `AGI-`/`LOOP-` ticket on a card resolves through `live.linear`. A card whose linked tickets are all Done or Canceled is stale, like a merged PR. An unknown ticket never finishes a card.
- **Shadow events**: `issue_assigned`, `issue_status` and `issue_comment_mention`, in the `events` table with `source = 'linear'` and `shadow = 1`. They stay out of the panel, the since-line and a normal export; `node bin/db.mjs export --shadow --dir now-feed-sample-v5` includes them.
- **Join**: a shadow event takes the effort of its ticket (from a card's stream, a branch row's effort, or the card that names a PR); otherwise the effort of its Linear project. The project map is `linearProjects` in board.json: `{ "<project id or name>": "<stream id>" }`. An unjoined event keeps effort null.

## Effort states (designed, not built)

The lifecycle an effort will derive from facts (build step 7). Nothing here is stored or shown yet; today an effort has only the stored `status` text. Agents trigger these through facts and contract calls; they never set a state.

1. **Proposed**: a proposal was sent and is not approved.
2. **Active**: an agent posted an update within N days.
3. **Needs you**: an open required question, a proposal or a review request.
4. **With agents**: you answered and the agent has not yet replied.
5. **Shipped**: every linked PR is merged or the ticket is done.
6. **Stale**: no activity for N days, or the work is done but the effort is still open.
7. **Orphaned**: a branch or worktree with no effort, set by the sweeper.
8. **Closed**: you closed it, or `finish` ran and the worktrees were removed.

Transitions: Proposed > Active; Active > Needs you > With agents > Active; Active > Shipped > Closed; Active > Stale > Closed; Orphaned > Closed.

## Where it lives

- `board.db` is the source of truth (streams, efforts, tasks, stages, events, decisions, replies, inbox, archive, attachments, memory, branches, notification_log, the live cache). Every writer writes it first: the server, the MCP tools, `bin/event.mjs`, `bin/reply.mjs`, `bin/ask.mjs` and `bin/db.mjs`.
- `board.json`, `cards/*.json`, `events.jsonl`, `inbox/`, `replies.json`, `archive.json` and each decision folder's `decisions.json`, `decisions.prev.json`, `state.json` and `board-answers.json` are read-only copies written from the database (`lib/mirrors.mjs`). A hand edit to one is not picked up. Two inputs still come from files, each taken in by content hash and then read from the database: decision folders an outside tool writes, and the stream markdown (an effort's stream record; the `remember` script keeps writing it, and the board changes nothing under `~/notes/memory`).
- The derived live state is one row in the `live_cache` table; `live.json` is written only when the board runs without a store.
- Attachment bytes stay on disk; the database keeps their row (path, hash, size, type).
