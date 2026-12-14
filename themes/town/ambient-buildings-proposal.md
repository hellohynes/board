# Ambient buildings: placement proposal

**TL;DR: Ambient buildings get their own fixed ground, which effort buildings never use. That ground is two end lanes beside each town's plat, a back row behind street 2, and the two corners where Main Street meets the end lanes. Their number and kind grow from the town's finished sub-efforts and stage, in a fixed order. Each building takes the next free slot in a fixed slot list and picks its look from a hash of its slot. Adding one never moves another, and the same data always draws the same town. They are scenery only: no markers, cues, smoke, clicks or state.**

## Decided (Joshua, 2026-12-14)

- Thresholds: keep the table below.
- Corners: hotel and saloon at the two ends of Main Street, where it meets the end lanes.
- Back row: houses share it with tents from the railroad stage on.
- Open: what a tent means in an established town. The rule that tents keep their spots may change. Nothing is built until that is answered.

## What I needed from you (answered above)

1. **Thresholds:** keep the table below, or change the counts.
2. **Corners:** "hotel and saloon on corners" and "Main Street lots stay reserved" collide if the corner is a Main Street lot. I propose the corners where Main Street meets the end lanes, outside the effort lots. Say yes, or name other corners.
3. **Back row against tents:** a town that runs out of lots puts tents on the back margin. I propose houses there only from the railroad stage on, with tents keeping their spots. Say yes, or keep the back row for tents only.

## Where they go

Today a town's effort buildings fill 16 lots: street 1 (Main Street) first, then street 2. Merges free frontage, and tents go on the back margin when no lot is free. The plat's side margins hold only street ends and the siding. Ambient ground is outside all of that:

| Ground | Where (plat tiles) | Holds |
| --- | --- | --- |
| End lanes | a lane at each end of the plat (u 0 to 3 and 21 to 24), v 1 to 17, stopping short of the siding | houses, boarding house (homes on back streets); livery at the lane nearer the station |
| Main Street corners | where each end lane meets Main Street (u 0 to 3 and 21 to 24, v 9.5 to 12) | hotel (west corner), saloon (east corner) |
| Lane front, by Main Street | the next slot along each end lane from the corner | general store, church, school, opera house |
| Back row | behind street 2 (v 1.4 to 2.8), from the railroad stage on | houses only |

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

## Scenery only

- No marker, telegram, cue color or state overlay. The existing cue check already fails on an ambient object with a cue color.
- No pick box: clicking one does nothing.
- No chimney smoke: smoke means a run is running.
- They may get the round 2 building actors (a sweeper at the door): townsfolk are ambient too.

Not built: this is a proposal only.
