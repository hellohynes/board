---
name: board-memory
description: When and how to save a preference, learning, decision or fact to the board's memory, and how to correct one without losing the history.
---

# Board memory

Memory holds small durable facts so a later session does not start from nothing. It is retrieved on demand, never injected wholesale.

## Before writing

- `memory_context` - the areas and kinds that exist, plus the most recent items.
- `memory_search` with a query (and `scope` when you know it) - maybe it is already there, or already superseded.

## Write

`memory_write` with:

- `kind`: `preference`, `learning`, `decision` or `fact`.
- `scope`: `global`, `project`, `stream`, `person` or `tool`.
- `text`: one clear statement ("Joshua prefers X for Y", "FTS5 before embeddings").
- `tags`: comma separated areas, e.g. `board,sqlite`.
- `source`: where it came from (an event id, a file, a session).
- `confidence` (0-1) only when it is inferred, not stated.

Write what the user said or what was proven, not what you guess. A user-stated preference can be active at once; an inferred learning should be low confidence.

## Correct

`memory_supersede` never deletes: the old row is closed with a date and a link to the new one, so "we did X until December, then Z" can still be answered.

- Use it when the user changes their mind or a fact turns out wrong.
- Write the corrected statement in full, not a diff.
- Never write a second active row that contradicts the first without superseding it.
