---
name: board-streams
description: The stream file shape the board reads, and the audit rules every active stream must pass.
---

# Stream files

A stream is one ongoing area of effort: `~/notes/memory/streams/<slug>.md`. The board reads these files live (never writes them).

## Shape

```markdown
---
type: stream
name: board
status: active
next: one line, 140 characters at most, owner first
---

## Now
- t1y2 (lead-board): building the SQLite write path

## Queue
- DLT-1234 | Stage editor in Settings | feature | needs the API

## Waiting on
- Joshua: which stage colors to keep

## Where it stands
Short state of the work.

## Ticket order
What to do first, and why.
```

- `status` is `active`, `blocked`, `paused` or `done`.
- `next` is one line, 140 characters at most, and names the owner first.
- Now lines: `- <terminal> (<name>): <what it is doing>`, or `Nothing running (checked <date>).`
- Queue lines: `- <TICKET or no ticket> | <title> | <feature|bug|follow-on|decision|chore> | <blocked by or needs>`, or one reason line such as `- Stream complete`.
- Waiting on lines name who you are waiting for.
- Heading names are case-insensitive; a section ends at the next heading.
- A stream may live for months: keep Now short (the current two or three things) and move finished items out.

## Audit

Run `node bin/streams-audit.mjs` (from the board folder). It exits 1 when a Dialpad stream is missing Next, Now or Queue, has a `next` over 140 characters, has an empty Queue with no reason line, or was updated more than 14 days ago. Streams named `ada-*` are listed but not enforced.
