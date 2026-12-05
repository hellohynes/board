---
name: board-triage
description: How to read the board's columns and owners, and what to do with a card in each.
---

# Triage

Each card sits in a stage (a column) and has an owner: who owes the next move. The column says where it is; the owner says whose turn it is.

## Stages and their kinds

- Waiting on you (`waiting`): a decision or an option to answer. Owner: you.
- Ready to merge (`ready`): approved and clean. Owner: you.
- Responding (`responding`) and With chief (`chief`): you sent something and the chief owes a reply. They share one kind.
- Building (`building`): an agent or terminal is working.
- In review (`review`): an open PR with no decision yet.
- Needs changes (`needs`): changes requested, conflicts or failing checks.
- Blocked (`blocked`): a terminal or an event says it is stuck.
- Idle (`idle`) and Done (`done`): no action.

A stage has a hidden `kind` so automation can still target it when you rename or reorder columns. A card's badge is its status; it is left off when it would only repeat the column's title.

## What to do

1. `board_tasks({ owner: "you" })` - what is actually waiting on the user. Surface it, do not answer it for them.
2. `board_tasks({ stage: "needs" })` - PRs that need work. Open the task, read its PRs and replies.
3. `board_tasks({ stage: "blocked" })` - find out what blocks it from the card's events before acting.
4. `board_task({ id })` - the full card before any change: PRs, decisions, replies, the last events.

Do not move a card by hand: columns are derived from evidence (PR state, terminal state). Report a fact with `board_event` instead, and the board follows.
