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

Every card has a short code like `C-4F2A` (in its drawer header). The user may quote it: "re: C-4F2A". Pass it to `board_task` or `board_search`, read the card, and answer about it in your own terminal, not as a comment on the card. A code works in any case wherever a card id does (`board_event`, `board_reply`, `board_archive_card`...); the board writes under the long id. An unknown code is refused.

## Report facts

`board_event` appends one fact to the ledger; the card writer turns it into card text later.

- Kinds: `pr`, `ticket`, `agent`, `decision`, `note`, `blocked`, `done`.
- One or two plain sentences, one line, no secrets, no ticket keys in the sentence (pass the ticket as the `jira` ref).
- Example: `board_event({ card: "pr-dialtone-1707", kind: "pr", facts: "Opened the PR for the sidebar width, stacked on the Byron PR.", pr: "dialpad/dialtone#1707", stream: "dialtone-kpis" })`.

## Ask a follow-up on a card

A follow-up on an existing decision card is a new round on the same card: `board_ask({ cardId: "decision:2026-12-10/folder", questions: [...] })` (CLI: `node ~/notes/board/bin/ask.mjs <card-id> --questions file.json`). Do not post a new card for a follow-up. New question ids only; optionally a new `summary` (bold lead line, then bullets with bold labels) and `replaceOpen: true` to supersede questions still open. Earlier answers stay in History. For a go-ahead question ("here is the plan, should I go ahead?") send one choice question with `oneClick: true`; its first option is your recommendation and the user answers with one click.

## Reply on a card

`board_reply` writes your answer into the card's thread (`board.json` comments for a hand card, `replies.json` otherwise) and the store.

- Use structured markdown: a bold one-line answer first, then short bullets or numbered steps, a blank line between parts.
- Long replies with no paragraph break, list or heading are refused.
- The card id is the one in the drawer or the inbox record, e.g. `decision:2026-12-02/dm-5-2d-review-3` or `pr-dialtone-1707`.

## Take over a role

A chief of staff or a lead that starts, restarts or is handed a stream registers so the board sends it that role's messages: `board_register({ role: "chief:ada", address: "t30" })` (roles: `chief:dialpad`, `chief:ada`, `lead:<stream id>`; address: your own `hc` terminal). The latest claim wins, and messages held while nobody was live are delivered at once. `board_agents` lists who holds what.

## Rules

- Never impersonate the user: do not write their answers to a decision, or their comments to a chief.
- Do not decide for the user. When something needs their choice, say so in a reply.
- The board is local. Do not paste secrets into events or replies.
