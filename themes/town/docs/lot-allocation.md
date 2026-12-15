# Lot allocation rule

> **Version 2 (3D town, 2026-12-14) is at the end of this page and replaces the Main Street and residential districts for /town.** Each top-level effort now founds its own town on a site; its sub-efforts fill that town's lots; a full town merges old finished buildings. The version 1 text below stays as the record of the 2D rule.

**TL;DR: Placement is a pure function of three facts per effort: `id`, `createdAt` and `parentId`. Efforts are sorted by (`createdAt`, `id`); the n-th top-level effort takes the n-th Main Street lot of the plat, and each sub-effort then takes the free house lot nearest its parent. Lifecycle state, stage, PR counts and names are never read, so they cannot move anything. A property test over 400 seeded random towns per property passes, and fails when the rule is broken on purpose.**

## What I need from you

1. **L1. No placement memory, plus four set-once facts on the board.** A pure function means the same data always draws the same town, on any machine, with nothing stored by the skin. It keeps every building in place as long as these four facts never change after an effort is created: its `id`, its `createdAt` (stamped at insert, never back-dated), its town (T2 in the town plan) and its `parentId`, and effort rows are never hard-deleted (closing or aliasing keeps the row). The board meets the first two today: `createdAt` is the insert time, and the backfill stamped all 52 rows with one instant. Recommended: accept, and have the board treat area and parent as set-once. The alternative is a placement ledger the skin writes (effort to lot, first come first served): nothing can ever move, but the town then depends on history, two machines can draw different towns, and the skin starts storing data.

## Inputs

Per effort: `id` (text), `createdAt` (ISO 8601 UTC text), `parentId` (text or null), and its town (from area, per T2). Nothing else.

Aliased efforts: an alias that resolves to another effort is not an effort; the canonical effort keeps its own lot. If two efforts that each already hold a lot are later merged into one, the absorbed one must stay in the input as a closed row (it shows as a closed or garden lot), or later lots in its district shift. This is covered by the "never hard-delete" condition in L1.

## Algorithm

1. **Group by town.** Each town is placed on its own; nothing in one town affects another.
2. **Sort** the town's efforts by `createdAt` ascending, then `id` ascending. Both compare as plain text; board ids are lowercase ASCII, so text order is byte order. Today all 52 efforts share `createdAt` 2026-12-11T18:58:40.632Z (the backfill), so the founding order is by id; every effort created after that sorts after them.
3. **Split.** A sub-effort is an effort whose `parentId` names an effort in the same town. Deeper chains (not expected; nesting is one level) resolve to the topmost ancestor in the town. A parent in another town, or a missing parent, makes the effort top-level.
4. **Pass 1, Main Street.** Walk the top-level efforts in sorted order. The n-th one takes the n-th lot of the Main Street sequence: block 0 far side in increasing `u`, block 0 near side in increasing `u`, then block 1, and so on (`tools/plat.mjs`, `lotSequence`).
5. **Pass 2, residential.** Walk the sub-efforts in sorted order. Each takes the free residential lot that minimizes, in order: the distance along the street between lot centers, `|center u − parent's center u|`; then the smaller center `u`; then the far side before the near side. A lot taken by an earlier sub-effort is not free.
6. **Result.** A map from effort id to lot (district, block, side, `u` range, `v` range, frontage, facing, entrance point).

Pass 1 never reads a sub-effort, and pass 2 reads only Main Street results that come before it, so the two districts are independent.

## Rules the brief asked for

- **Ordering key:** (`createdAt`, `id`). No random numbers. The only hash in the skin picks which art stands on a lot (`town-plan.md`), never which lot.
- **A district is full:** each district is an unbounded row of blocks along the street, capped in code at 64 blocks (about 270 lots per district). Past the cap the function throws and the town shows a "full" marker. With 52 efforts across three towns, the cap is out of reach.
- **An effort's state changes:** nothing happens to its lot. State is not an input; it only changes what the lot shows (`town-plan.md`, "Lots by lifecycle state").
- **Stage upgrades:** the stage is not an input either, and the plat is the same at every stage. A stage change swaps each lot's art for the same family's art at the new stage, on the same footprint.
- **A new effort:** it sorts after every existing effort (its `createdAt` is later), so pass 1 gives it the next unused Main Street lot and pass 2 gives it a lot no earlier effort holds. No existing effort's result changes.

## Cases that would move a building

Each breaks one of the set-once facts in L1. None happens on the board today.

| Case | What moves |
| --- | --- |
| An effort row is hard-deleted | Every later effort in its district shifts back one lot. |
| An effort's town changes (area edited, or an unplaced effort gets an area later) | It moves to the other town and enters that town's order at its old `createdAt`; later efforts in both towns shift. |
| An effort's parent is set, cleared or changed | It switches district; later efforts in both districts shift. |
| `createdAt` is rewritten or back-dated | It re-sorts; efforts between its old and new position shift. |

The prototype will warn in the console when a refresh would move any building, by comparing with the previous layout held in memory for the session.

## Worked example

Founding batch at 2026-12-11T18:58:40.632Z, plus two later efforts:

| Effort | Created | Parent | Lot | Tiles |
| --- | --- | --- | --- | --- |
| delta | founding | | main-street:0:far:0 | u 8 to 10, frontage 2, front |
| echo | founding | | main-street:0:far:1 | u 10 to 13, frontage 3, front |
| echo-step-1 | founding | echo | residential:0:far:1 | u 10 to 12, nearest to echo's center 11.5 (distance 0.5; ties with near:2, smaller u wins) |
| echo-step-2 | founding | echo | residential:0:near:2 | u 11 to 13 (distance 0.5) |
| golf | founding | | main-street:0:far:2 | u 13 to 14, frontage 1, front |
| hotel | 2026-12-12 09:15 | | main-street:0:far:3 | u 14 to 16, frontage 2, front |
| india | 2026-12-13 10:02 | | main-street:0:near:0 | u 8 to 11, frontage 3, back |

(Printed by `placeTown` in `tools/lots.mjs` with the same inputs.)

## Property test

`node --test tools/lots.test.mjs` (5 tests; the four properties each run 400 random towns from seeds 1 to 400; a failure names its seed).

Random towns copy the real board's shape: half the efforts in a founding batch with one shared `createdAt`, the rest created later one at a time, about one in five a sub-effort of an earlier top-level effort, up to 59 efforts, ids drawn from a small word list so they collide in prefix.

| Property | Checks |
| --- | --- |
| Same data, same town | Shuffling the input order gives the identical placement. |
| A new effort never moves an existing one | Add one effort with a later `createdAt`, top-level or a sub-effort of a random parent: every existing effort keeps its lot. |
| State and stage never move a building | Rewrite every effort's state, town stage and merged-PR count: identical placement. |
| One lot each, in the right district | Every effort is placed, no two share a lot, top-level on Main Street, sub-efforts in residential. |
| Plat shape | Every block side is 8 tiles of 1 to 3 tile lots, 2 deep, edge to edge, for all 64 blocks of both districts. |

Results, 2026-12-13: 5 of 5 pass in 0.4s. To check the test can fail, I ran it against a copy of the allocator with `createdAt` removed from the key (id order only): "a new effort never moves an existing one" fails, the other four pass.

## Version 2: sites, town lots and the merge rule (3D town, decisions 2, 5 and 7)

**TL;DR: Same idea, new shape. Top-level efforts sorted by (`createdAt`, `id`) take sites in rings around the region seat. Inside a town, the founding effort takes lot 0 and its sub-efforts take lots 1 to 11 in (`createdAt`, `id`) order. When all 12 lots are taken, the oldest pair of neighboring finished buildings becomes one block, standing where the pair's left building stood, and the freed frontage at the pair's right end goes to the new effort. Nothing ever moves. Code: `town/engine/region.js`; tests: `town/checks/region.test.mjs`.**

### What I need from you

1. **L2. `closedAt` becomes a set-once fact on the board.** The merge rule reads when each effort finished, so the same data draws the same town on every machine only if the board stamps `closedAt` once, when an effort first closes as shipped, and never clears or rewrites it. The board has no `closedAt` today; the sample data carries one. Recommended: add it with that rule. A reopened and closed-again effort keeps its first `closedAt`. Without it, the alternative is a placement ledger the page writes, which L1 already turned down.

### Sites (decision 7)

- The seat is site 0. Ring k (k = 1, 2, ...) holds 8k sites, starting at (k, 0) and going around through (k, k), (-k, k), (-k, -k) and (k, -k).
- Top-level efforts sorted by (`createdAt`, `id`) take sites 1, 2, 3 and on. A new effort sorts last, so it takes the next free site and no town moves.
- A site is 24 tiles square (decision 5). Each plot gets a small offset from a hash of the region seed and the site number, in half-tile steps: u from -1 to 1, v from -0.5 to 0.5. It never depends on the efforts, so it never changes. Towns stay at least 4 tiles apart (measured minimum: 4 tiles over 400 seeds).

### Lots inside a town (decision 2)

- One-sided streets: buildings stand on the far side of each street, facing the camera. The near side holds only low pieces (hitching rails, troughs, corral fence, wagons, crates).
- Street 1 (front) has two 8-tile blocks; street 2 opens behind it. Each block is cut into four 2-tile lots, so 16 lots: lot 0 for the founding building and 15 for sub-efforts. The largest effort on the board today has 9.
- Changed 2026-12-14 (round 6, 2 m tile): a tile is 2 m and a site 28 x 31 tiles (56 x 62 m), so the default view comes about 1.2 times closer. Lots are 3 tiles (6 m, the models' frontage), three to a block, so 12 lots: lot 0 and 11 sub-effort slots (the largest effort on the board has 9). A merged block is one storefront (3 tiles) per two efforts, and a merge must free at least one storefront's frontage. Street 1 lots are 6 deep (12 m), street 2 lots 4.5 (9 m). Code: `PLAT`, `LOT_W`, `blockWidth` in `town/engine/region.js`, plat version 3.0.0.
- Changed 2026-12-14 (round 5, real models): lots are 2 tiles wide, the storefront models' frontage (was 2, 3, 1, 2). Street 1 lots are 4 deep (the bank is 2 x 4), street 2 lots 3 deep (every other storefront is 2 x 3), and street 2 is a 3.6 m back street at v 6.65 (was 9 m at 7.25), so the plat and the 4-tile gap between towns stay the same size. No bank on a street 2 lot. The seat's town hall and courthouse take 3 tiles each (3 x 3 city models), its three offices 2. The plat table above (line 77) describes the separate prototype in tools/lots.mjs, which is unchanged.
- Lots are taken in order: street 1 block 0, street 1 block 1, street 2 block 0, street 2 block 1.

### When a town is full: the merge rule (decision 5)

When an effort arrives and no lot is free:

1. **Find pairs.** Two buildings form a pair when they stand side by side on the same street and block, every effort in both is closed and shipped, and every one closed at or before the new effort's `createdAt`. A dropped effort (closed, never shipped) is a garden and never merges.
2. **Check the room.** The brick block is 1 tile wide per effort it holds. The pair must free at least 1 tile.
3. **Pick the oldest.** Among the pairs that fit, take the one whose oldest effort sorts first by (`createdAt`, `id`); ties go to the pair further left.
4. **Build.** The block stands at the pair's left edge. The freed tiles at the pair's right end become a new lot for the new effort.
5. **No pair yet.** The new effort gets a tent on the town's far margin, in the next tent spot (12 per row). A tent never moves; it is drawn in camp style and opens its card like any building.

Why nothing moves:

- A neighbor's lot is never touched: the block and the freed lot both stay inside the pair's own frontage.
- The pair's efforts stay in their own frontage too: they become the block, on the ground their buildings stood on.
- The rule only runs when a new effort arrives and reads only facts that are fixed by then (`createdAt`, `id`, shipped and `closedAt`), so a later arrival cannot change an earlier merge.

There is no "full" marker (decision 5). A town that has no pair to merge keeps adding tents.

### What can still move a building

The L1 table above still applies (hard delete, area change, parent change, rewritten `createdAt`), plus one more case:

| Case | What moves |
| --- | --- |
| `closedAt` is cleared or rewritten | A merge that read it can come out differently, so a block and the freed lot can change. |

### Property test, version 2

`node --test town/checks/region.test.mjs` (5 tests; the lot properties run 400 random towns each; a failure names its seed).

Random towns copy the board's shape: a founding batch with one shared `createdAt`, the rest created one at a time, up to 44 sub-efforts, some closed and shipped with a `closedAt` within about an hour of creation, some dropped, some open. That is enough to fill towns and force merges.

| Property | Checks |
| --- | --- |
| Same data, same town | Shuffling the input order gives the identical placement. |
| A new effort never moves a building; a merge never moves a neighbor | Add one effort with a later `createdAt`: every building that stands keeps its lot, and every effort that joined a block keeps to its old frontage. |
| State, PR counts and staleness never move a building | Rewrite every state outside closed, every PR count and the founding effort's staleness: identical placement (`closedAt` set once). |
| Every effort placed, no overlap, no full marker | Every effort is in exactly one building, block or tent; buildings do not overlap; blocks are one storefront per two efforts and every lot is at least a storefront wide; 12 lots and 11 sub-effort slots. |
| Site rule | Ring order; same data same sites; a new effort never moves a town; sites follow creation order even when ids sort the other way; towns at least 4 tiles apart. |

Results, 2026-12-14: 5 of 5 pass in 0.4 s. The shuffle cases ran 66 merges and placed 18 tents.

To check the tests can fail, I broke the code three ways and ran them; each break failed a test:

| Break | Failed |
| --- | --- |
| Block stands at the pair's right edge (on top of the freed lot) | Every effort placed, no overlap |
| Sub-efforts taken in input order, not sorted | Same data, same town |
| Sites sorted by id, not creation time | Site rule (after I changed the test's late effort to an id that sorts first; the first version of the test missed this break) |
