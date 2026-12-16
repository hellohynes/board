# Proposal: `supports` on efforts

**TL;DR: Add an optional `supports` list (effort ids) to the board's `start_effort` tool, stored in a small link table and returned on each effort by the read API. The town skin needs it to draw a road or rail between an effort and each effort it supports. This is a board change, not a skin change: the skin never adds data, and until you approve it the skin uses sample data only.**

## What I need from you

1. **Approve the change** (or say no, and the skin keeps sample-only links).
2. **Storage:** a link table (recommended) or a column. Reasons below.
3. **Editing after start:** on a join, `start_effort` only adds links; removing one is a separate small call (`set_supports`, replaces the list). Say if you would rather have no removal call yet.
4. **Sub-efforts:** may a sub-effort support something? Recommended: yes, and the skin draws the road from its parent town.

## Why the board needs it

The skin draws a road between an effort and each effort it supports. Rail replaces the road when both towns are railroad towns or cities. Messages between the two efforts' agents travel those links: by train on rail, by stagecoach on a road.

The board has no such fact today. Stream records may carry `serves` (a text column on `streams`), but 0 of 41 stream files set it, and an effort started by an agent has no stream at all (`start_effort` inserts it with `stream_id` null). So the fact has to live on the effort.

## Design

- **Contract:** `start_effort` gains `supports`, an optional list of effort ids or aliases. It is read where `parent` is read in `startEffort` (`lib/contract.mjs`), and declared in the tool's input schema in `lib/mcp.mjs` and in `openapi.yaml`.
- **Storage, recommended: a link table,** `effort_supports(effort_id, supports_id, created_at)`, primary key on the pair, both columns referencing `efforts(id)`. It is created in `lib/contractschema.mjs` next to `effort_worktrees`, the same way (safe to run again).
  - **Why not a column:** a list in one text column cannot carry foreign keys, so a deleted or renamed id would leave a dangling link, and "which efforts support this one" would need a scan that parses every row. `efforts` already grows by `ALTER TABLE` for facts with one value each (`parent_id`, `area`); a list is a different shape.
  - **Why this fits:** the repo already keeps one-to-many facts about an effort in their own tables (`effort_worktrees`, `effort_aliases`).
- **Editing later:** a link is a row, so it can appear and go away at any time. Nothing in the town moves when it does: sites come from creation order and area, never from links. Only roads and rail change.
- **Validation** (a refused call writes nothing, as `startEffort` does for a bad `parent`):
  - Every id (or alias) must resolve to an existing effort. Stored as the canonical id.
  - No self link.
  - Duplicates are dropped.
  - Same area is not required: Ada efforts may support Dialpad efforts and the reverse.
  - Cycles are allowed (A supports B and B supports A is one road).
  - Cap of 20 ids per call, so a bad call cannot write a hairball.
- **Read API:** each effort in the `efforts` payload gets `supports: [ids]` (what it supports, sorted). A sub-effort nested under its parent carries it too. The skin builds the reverse direction itself.
- **Event:** a new effort logs its links in the existing "Effort started" event line; an edit logs one effort-level event, as `effortEvent` does today.

## Sample

Call:

```json
{
  "effort": "Billing cleanup",
  "role": "lead",
  "address": "t19b",
  "supports": ["ada-config-agent", "dialtone"]
}
```

Reply gains `supports`:

```json
{ "ok": true, "effortId": "billing-cleanup", "created": true, "supports": ["ada-config-agent", "dialtone"] }
```

Stored rows in `effort_supports`:

| effort_id | supports_id | created_at |
| --- | --- | --- |
| billing-cleanup | ada-config-agent | 2026-12-14T15:02:11.000Z |
| billing-cleanup | dialtone | 2026-12-14T15:02:11.000Z |

Read API, one effort: `{ "id": "billing-cleanup", "name": "Billing cleanup", "supports": ["ada-config-agent", "dialtone"], ... }`.

## Out of scope

No board code is touched until you approve. The skin reads `supports` when present, ignores it when absent, and never writes it.
