# Ambient buildings: placement proposal

**TL;DR: Ambient buildings get their own fixed ground, which effort buildings never use. That ground is two end lanes beside each town's plat, a back row behind street 2, and the two corners where Main Street meets the end lanes. Their number and kind grow from the town's finished sub-efforts and stage, in a fixed order. Each building takes the next free slot in a fixed slot list and picks its look from a hash of its slot. Adding one never moves another, and the same data always draws the same town. They are scenery only: no markers, cues, smoke, clicks or state.**

## Decided (Joshua, 2026-12-14)

- Thresholds: keep the table below.
- Corners: hotel and saloon at the two ends of Main Street, where it meets the end lanes.
- Back row: houses share it with tents from the railroad stage on.
- Tents (answered 2026-12-14, card town-ambient-buildings): a tent means a spike. An effort is a spike when any of three signals holds: a `spike/` branch, a linked ticket labeled or titled SPIKE, or a `kind: spike` marker the chief of staff sets. See "Tents: what marks a spike" below. Nothing is built yet.

## What I needed from you (answered above)

1. **Thresholds:** keep the table below, or change the counts.
2. **Corners:** "hotel and saloon on corners" and "Main Street lots stay reserved" collide if the corner is a Main Street lot. I propose the corners where Main Street meets the end lanes, outside the effort lots. Say yes, or name other corners.
3. **Back row against tents:** a town that runs out of lots puts tents on the back margin. I propose houses there only from the railroad stage on, with tents keeping their spots. Say yes, or keep the back row for tents only.

## Tents: what marks a spike

Joshua chose "a spike/ branch, or a stream field kind: spike", and added: "It may not be related to a branch. It could be a ticket labeled with a SPIKE in it. Or it could be something I just tell an agent to research."

An effort is a spike, and is drawn as a tent, when **any** of these holds:

| Signal | Rule | Where the board has it today | In the town snapshot today? | Cost to carry |
| --- | --- | --- | --- | --- |
| 1. Spike branch | A branch of the effort whose name starts with `spike/`. A `spike/` branch with no effort stays a digging, as the town already draws branches with no effort. | `branches.branch` and `branches.effort` (2 of 110 branches start with `spike/` today). | **Partly.** The snapshot's `branches` holds only branches with no effort (the sample's `spike/tooltip-radix`). An effort's own branches are not in it. | Small. The board's efforts read works out the flag from rows it already joins. No schema change. |
| 2. Spike ticket | A linked Jira or Linear ticket whose label, or title, contains SPIKE as a whole word, any case (`\bspike\b`). | **Key only.** Tickets reach an effort through its cards' `tasks.ref` (89 cards, 22 efforts). The board stores no ticket title or labels. `events` of kind `ticket` hold free text only. | **No.** | The most. Smallest addition: a `tickets` table (`key`, `title`, `labels`, `fetched_at`), filled for linked keys by the board's existing clients (`lib/briefing/fetch/jira.mjs`, `lib/linear.mjs`) on the board refresh. That is one read per linked ticket, about 90 today, cached. When a ticket can't be read (no login, deleted), the signal is false. It never blocks the others. |
| 3. Marked spike | `kind: spike` set by the chief of staff when Joshua tells an agent to research something. This is not the deprecated `tier`. | **For streams, yes.** Stream ingest keeps every frontmatter key in `effort_streams.frontmatter` (41 rows, none set `kind` today). | **No.** | Small for an effort with its own stream file. Ingest already stores the key, so the efforts read just passes it on. |

An effort with no stream file of its own: every sub-effort today shares its parent's stream (`board-rebuild-1` to `-9` all carry `stream_id = board`, with no file), so a `kind: spike` in the stream file marks only the founding effort. Recommended: add one optional column, `efforts.kind`. The chief sets it on any effort through the board's effort update (MCP or API), and stream ingest copies a stream's `kind: spike` onto its own effort. A sub-effort does not inherit its parent's mark. A spike parent does not make its sub-efforts spikes.

What reaches the town: the board works out one flag per effort and sends `spike: true` and `spikeBy: ['branch' | 'ticket' | 'marked']` on the effort in the snapshot. The town reads only `spike`. The reasons go into the details panel row ("Spike: spike/ branch"). The rule stays in one place, the board, and the town needs no ticket or stream data.

**What the snapshot can carry today:** none of the three as an effort field. Signal 1 is one board-side join away. Signal 3 is a pass-through for efforts with a stream file, plus the `efforts.kind` column for the rest. Signal 2 needs the `tickets` table and a fetch first.

Placement (a recommendation, to settle when this is built): a spike takes its lot by the lot rule as now, so a spike flag that appears or goes away never moves anything. On that lot it is drawn as a tent instead of a storefront. Overflow, when no lot is free, then needs its own look so that a tent always means a spike. Recommended: a wagon camp on the back margin.

## Where they go

Today a town's effort buildings fill 16 lots: street 1 (Main Street) first, then street 2. Merges free frontage, and tents go on the back margin when no lot is free. The plat's side margins hold only street ends and the siding. Ambient ground is outside all of that:

| Ground | Where (plat tiles) | Holds |
| --- | --- | --- |
| End lanes | a lane at each end of the plat (u 0 to 3 and 21 to 24), v 1 to 17, stopping short of the siding | houses, boarding house (homes on back streets); livery at the lane nearer the station |
| Main Street corners | where each end lane meets Main Street (u 0 to 3 and 21 to 24, v 9.5 to 12) | hotel (west corner), saloon (east corner) |
| Lane front, by Main Street | the next slot along each end lane from the corner | general store, church, school, opera house |
| Back row | behind street 2 (v 1.4 to 2.8), from the railroad stage on | houses only. Tents no longer go here: a tent is a spike on its own lot (above), and overflow is a wagon camp on the back margin, west of the houses |

Main Street and street 2 lots stay effort-only. Ambient slots are fixed for every town (like `platLots`), so they never depend on how many efforts a town has.

## Thresholds

`n` = finished sub-efforts (closed and shipped), as `stageOf` counts them. The stage is `stageOf`'s: camp, railroad town at 3 closed or 20 PRs, city at 10 closed or 80 PRs.

| Building | Appears when |
| --- | --- |
| Houses | 1 per finished sub-effort: up to 2 in camp, 6 at railroad town, 12 at city |
| Hotel | railroad town |
| Saloon | railroad town and n at least 4 |
| General store | n at least 5 |
| Livery | railroad town and n at least 6 |
| Boarding house | n at least 7 |
| Church | n at least 8 |
| School | n at least 9 |
| Opera house | city |

## Determinism and "new buildings never move old ones"

- **Fixed slot list per town**, built from plat constants only, in one fixed order per kind of ground. The k-th house always takes house slot k; the hotel always takes the west corner.
- **Append-only:** a building is added by taking the next slot of its kind. Nothing is re-packed, so building k never moves when building k+1 arrives.
- **Look from a stable seed per slot:** model variant, quarter turn and trim color come from `hash32(townId + slotId)`, not from a shared random sequence. Adding a building changes no other building's look.
- **Removal from the end only:** if a sub-effort reopens and `n` drops, the last-added building of that kind goes away. The rest stay where they are.
- **Effort placement never reads ambient slots**, and ambient slots never overlap effort lots, routes or the siding. Merges and new efforts cannot push them.
- **Check (to add when built):** for each sample region, build the town at n and at n+1. The first n ambient buildings must be identical: position, kind and look. The clearance check (0 penetrations, 0 unsupported) covers overlaps.

## Lanes and yards (round 5 item 12)

Joshua: "Ambient buildings need lanes and yards. In the asset scene a cabin and a frame house sit loose in the meadow. Put them on back streets per the placement rules, with a path to the street." No building stands loose in the meadow:

- **Back streets:** each end lane and the back row get a real lane: a dirt street on a graded bed, like the town streets (round 5 item 5).
  - An end lane runs along u 1.5 (west) or u 22.5 (east), from Main Street to street 2.
  - The back lane runs behind street 2 at about v 1.0, joining both end lanes. The overflow wagon camp sits beside it, so no spike tent fronts the back lane.
  - A lane is drawn only as far as its last built slot, and always joins Main Street or street 2 at one end, so no lane ends in grass.
- **Lots, not points:** every ambient slot becomes a fixed lot fronting its lane: the building at the front, a yard behind or beside it, and room for a privy, woodpile or washing line as dressing.
  - The yard gets the existing fence rule: a closed run with a gate on the lane side.
  - Lot sizes come from plat constants, like the slots, so nothing moves when a building is added.
- **A path to the street:** a short straight path, dirt in camps and planks from the railroad stage on, from the building's door to the lane's edge.
  - It ends at the door at one end and the lane at the other (the item 5 rule: every path ends at something real).
  - The hotel and saloon corners front Main Street directly: their path meets the boardwalk end step.
- **Check (to add when built):** every ambient building has a lot inside its lane's fronting strip. Its path starts within 0.5 m of the door and ends on a lane. Every lane joins Main Street or street 2. The clearance check covers fences and paths against effort lots and routes.
- Night lamplight (see `construction-and-events-proposal.md`, section 3) uses the same `hash32(townId + slotId)` as the look, so a lit house stays lit.

## Scenery only

- No marker, telegram, cue color or state overlay. The existing cue check already fails on an ambient object with a cue color.
- No pick box: clicking one does nothing.
- No chimney smoke: smoke means a run is running.
- They may get the round 2 building actors (a sweeper at the door): townsfolk are ambient too.

Not built: this is a proposal only.
