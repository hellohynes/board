# Roadmap

Where the board work stands. One active slice per track; the tracks can run in parallel when they touch different parts.

Status: `done`, `next` (the slice to do now), `later` (identified, not started), `parked` (waiting on something outside).

## A. Page and card design `next`
- Done: the card redesign from Figma (title area, capped PRs, question progress bar, badge right), column radius, centered handles, toasts bottom left, the archive button, board-level CSS properties.
- Next: the panel overlay (organize what came off the card), and the empty states.
- Later: a final pass on density and on the dark theme.

## B. Store (SQLite) `next`
- Done: schema with stages and kinds, owner, events with FTS, memory with history, replies, archive, inbox, attachments; import, export, prune; the server reads and writes the store; every writer uses `board.db` when it exists.
- Next: drop the re-import bridge once nothing writes files; handle deleted cards in store mode; attachments as blobs with rows.
- Later: efforts grouping (`efforts` rows and `tasks.effort_id`).

## C. MCP surface `done` (extending later)
- Done: the official v2 SDK, stdio and `/mcp` in the board server, 12 tools (read and write), four board skills through the Skills extension.
- Later: resources for cards and streams, prompts for board workflows, and auth in front of `/mcp` if it is ever reached remotely.

## D. Memory `next`
- Done: the `memory` table with supersession, `memory_search` and `memory_context`, import of `~/notes/memory` (62 notes).
- Next: agents actually write memory (the pre-prompt fetch and post-turn capture hooks).
- Done separately: day-start and the session-notes hooks retired, `com.hynes.day-start` and `com.hynes.day-wrap` unloaded.

## E. Items and the Now panel `in progress`
- The idea: items are transient signals (a message, an invite, an approval, a follow-up); tasks are durable work; an item can be promoted into a task.
- Done: the `items` table and derivation (decisions, unreplied sends, recent events), ranking, `GET/POST /api/items`, the Now panel on the left (Needs you / Changed / Rest, open, seen, pause, dismiss), and paused cards in their own group (not archive). The panel redesign: the since line, the pinned top, the ranked list, the review session, Later routing. A newer round supersedes an older one. One review item per PR, and the batches are always today.
- Next: the branch ledger generator in this repo (`bin/branches-ledger.mjs` holds the plan; the snapshot is still made outside), promoting an item into a task; source connectors (Slack, calendar, meetings, Linear); agent cleanup of worktrees and servers; the always-on chief agent that keeps the feed filled.

## F. One agent surface `later`
- The board as the main place agents run and talk: headless agents started and stopped from the page, their messages as items, your reply delivered back, live terminal output only when you watch one.
- Builds on C and E.

## G. Phone access `next`
- Small version: Cloudflare Tunnel to 4177 plus Cloudflare Access (email one-time code or SSO) for authentication. Needs a board change: an allowed public origin and a real session check, because the current Origin/Host guard expects the local address.
- Later: a read-only mirror on D1/R2 for the phone when the laptop is off, Workers AI for summaries and embeddings, Vectorize for memory search.

## H. Housekeeping `done`
- Done: git, the private GitHub repo, README with a screenshot, SPEC, DOMAIN, OpenAPI, AGENTS.md, the test suites.
- Later: the stale `need` text on Done cards, the backup litter, the playground card markup.

## I. Dialtone next branch `parked`
- Waiting on the `next` branch to be updated with the latest Dialtone. Then the board migrates on a work branch, Badge first.
