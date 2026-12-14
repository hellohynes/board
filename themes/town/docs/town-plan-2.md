# Town plan 2: a region of small towns

**TL;DR: Each area becomes a region: one continuous stretch of country you pan across. Every top-level effort is its own small town, its sub-efforts are the town's buildings, and an effort with no sub-efforts is a cabin or homestead by the trail. Towns sit on a surveyed grid of fixed sites around a region seat, filled in creation order, so a new effort takes the next free site and never moves an existing town. Supporting efforts are joined by roads, or by rail once both are railroad towns, and messages between their agents ride those links as trains. Stale efforts become ghost towns. The lot rule, movement and events carry over; the plat, placement, simulation, sample data and schema change. Nothing is built yet; this replaces `town-plan.md` once approved.**

## What I need from you

**Status: R1 to R8 are decided (2026-12-14). Nothing is open except the board change in R5 (`supports-proposal.md`).**

1. **R1. Drop the separate world map screen.** (Decided 2026-12-14.)
   - **Recommended:** no map screen. A region switcher (three buttons: Ada, Dialpad, my tools) sits in the corner, each showing a vermilion count of efforts that need you.
   - **Inset map:** a small overview of the current region in the other corner, one dot per town. Clicking a dot, or a town itself, pans the camera to center that town. Without zoom, a region of 15 towns is about 10 screens across at the usual scale (7,680 px of art at 1x, shown 720 px at a time at 2x), so the inset is how you get around.
   - **Alternative:** keep the world map only for switching regions. It costs an extra click and a screen that shows less than the inset.
2. **R2. How a town's position is derived.** (Decided 2026-12-14.)
   - **Recommended:** a surveyed grid of square sites, 24 tiles on a side, numbered in rings outward from the region seat at site 0. The region's top-level efforts, sorted by (`createdAt`, `id`) like the lot rule, take sites 1, 2, 3 in order.
   - **Why:** a new effort sorts last, so it takes the next free site and nothing else moves. The oldest towns form the settled core and the frontier grows outward. A surveyed grid is how the real frontier was settled, so the regularity reads as land survey rather than as a bug.
   - **Same conditions as the lot rule (L1):** `id`, `createdAt`, area and `parentId` are set once, and effort rows are never hard-deleted.
   - **Inside each plot:** a small deterministic offset (from the effort id) so the grid does not read as a grid. Terrain is generated around the towns, with rivers and roads routed so towns sit at crossroads and river crossings. None of this moves a site.
   - **Rejected:** a hash of the id picks a spot (scattered, the region has no edge, old and new towns mix), and placing a supporting effort next to the one it supports (that link is added later and changes, so towns would move).
3. **R3. Site size.** (Decided 2026-12-14.)
   - **Recommended:** 24 tiles. A town fills at most two blocks of Main Street, 32 lots, so up to 31 sub-efforts. Today's largest has 9.
   - **Revised by the 3D decision:** street facades face the camera, so streets are one-sided and a 24-tile site holds two streets of 8 lots, 16 lots, 15 sub-efforts (`3d-merge-plan.md`, D2).
   - **Fixed for good:** changing the site size moves every town, so it is part of the plat version. When a town runs out of lots, older finished buildings merge into larger brick blocks; the merge rule is written in `lot-allocation.md`.
   - **Alternative:** 32 tiles, three blocks, 47 sub-efforts, but every region is a third wider to pan across.
4. **R4. A region seat for the board's own machinery.** (Decided 2026-12-14.)
   - **Recommended:** site 0 is the seat. It holds what belongs to no single effort: the chief's town hall, the courthouse (one figure on the steps per open decision), the land office (one rolled map per proposed effort), the telegraph office, the main depot where the scheduled train arrives, and the post office, where cards that have no effort wait as dead letters.
   - **Its stage** is the highest stage of any town in the region, so it only goes up.
   - **Alternative (rejected):** no seat; each town carries its own telegraph and depot, and the chief has no home.
   - **Cards and branches with no effort (confirmed 2026-12-14):** an unassigned card (a card with no effort) is a dead letter at the seat's post office. An orphaned branch (a branch with no effort) is an unregistered digging at the region edge, not the mine. This is better than putting both in a mine at the seat: the seat stays for the board's own machinery, diggings at the edge read as unregistered claims outside the survey, and the region edge never moves a town, so a branch appearing or being claimed changes no site.
5. **R5. What joins towns, and the fact it needs.** (Decided 2026-12-14; the board change goes through `supports-proposal.md`.)
   - **Trails (no meaning):** every town gets a dirt trail to the nearest occupied site one ring further in, so every town connects to the seat. A trail never changes once drawn.
   - **Roads (supporting):** a graded road with fence posts joins an effort to each effort it supports. Rail replaces the road when both towns are railroad towns or cities.
   - **New board fact needed:** the board has no supporting link on efforts today. Stream records may carry `serves`, but 0 of 41 stream files set it, and efforts started by agents have no stream. Recommended, and written up in `supports-proposal.md`: the board stores `supports` on the effort (a list of effort ids), added through an optional `supports` parameter on `start_effort`. Roads and rail can appear or go away at any time without moving any town.
   - **Until then:** only the sample data has links.
6. **R6. Town stage.** (Decided 2026-12-14: thresholds 3, 20, 10 and 80.)
   - **Recommended:** camp to start; railroad town at 3 closed sub-efforts or 20 merged PRs; city at 10 closed sub-efforts or 80 merged PRs. Merged PRs count the effort's own and its sub-efforts'. Closed means shipped and then closed; a dropped sub-effort is a fenced garden and does not count (T4).
   - **Only goes up,** because both counts only grow.
7. **R7. Cabins, homesteads, ghost towns and closed towns.** (Decided 2026-12-14.)
   - **Cabin or homestead:** an effort with no sub-efforts is one cabin by the trail at 0 to 4 merged PRs, and a homestead (house, barn, fenced field) at 5 or more. Its lifecycle state shows on the cabin as it would on a lot.
   - **Cabin to town:** when its first sub-effort appears, the cabin becomes the town's founding building where it stands, and the sub-effort takes the next lot. Nothing moves.
   - **Ghost town:** when the top-level effort is stale, every building shows the stale look (boards, weeds), lamps and smoke go out, and grass grows over its trail. It comes back the moment the effort is no longer stale; nothing moves and the stage stays.
   - **Closed town:** finished and kept. Calm, fences and fields kept up, no construction. Ghost means abandoned; closed means done.
8. **R8. Messages between towns.** (Decided 2026-12-14: train, coach, runner.)
   - **Recommended:** a message from an agent on one effort to an agent on another travels between their towns: by train when rail joins them, by stagecoach on a road or trail otherwise. The 20 s coalescing window (M3) holds per pair of towns.
   - **Your answers and comments** leave from the seat's telegraph office toward the effort's town.
   - **Within one town** a runner carries it, as before.

## What carries over unchanged

| Part | Status |
| --- | --- |
| Lot rule (`lot-allocation.md`) | Same pure function and ordering key, now inside one town: the n-th sub-effort takes the n-th lot of the town plat. The residential pass goes away, because a town has only one level of buildings. |
| Lots by lifecycle state, cue colors, storeys (T5, T6) | Unchanged. Storeys follow the sub-effort's own merged PRs. |
| Which art stands on a lot | Unchanged hash pick by effort id and family. |
| Movement inside a town (`movement.md`) | One-way lanes, half-tile cell reservations, crossings, entrance columns, stuck guard, speeds, draw order: unchanged. Lanes are built from the town plat instead of the area plat. |
| Events and beats (`choreography.md`) | Unchanged per lot. M2 and M3 keep their meaning; their trains now run across the region (R4, R8). |
| Data source interface, camera rules | Sample and live sources unchanged. Pan only, no zoom, clamped to the region. |
| Area per effort (T2) | Still needed; 2 of 52 efforts have one today. |

## What changes

| Part | Change |
| --- | --- |
| Plat | The single long town plat (plat 1.0.0) is replaced by plat 2.0.0: the site grid (R2, R3) and a small town plat used at each site. |
| Placement | New site rule (R2) on top of the lot rule. Trails are derived from site numbers; roads and rail from `supports` and stage. |
| Districts | Civic row, rail yard and park leave the towns and move to the seat (R4); the mine edge becomes the unregistered diggings at the region edge. A town is Main Street, its founding building and, at railroad stage, a siding with a depot. |
| Simulation | Adds a region network: trails and roads with one-way lanes on the same cell rule, single-track rail with one train per section between stations, and movers that travel between towns. Movers off screen still advance by time and are drawn when in view. Mover cap stays 40 per town, plus a region cap for travelers between towns. |
| Camera | Clamped to the occupied sites plus one ring of open country. A click on a town or inset dot pans to center it (instant under reduced motion). |
| Sample data | Regenerated: about 15 efforts per region, mostly cabins and homesteads, three towns per region at different stages including one city, one ghost town, one closed town, four to six supporting links, cross-town messages, and script steps where a cabin gets its first sub-effort and a town goes stale and comes back. |
| Asset schema | New districts (founding, town lot, homestead, seat), trail, road and field pieces, and a ghost look. I will write these into a 1.2.0 proposal after the 3D decision, because a move to 3D rewrites the art half of the schema anyway. 1.0.0 stays valid. |
| Board facts | New: `supports` on efforts (R5). The board must also derive stale (already in its design, not derived yet). |

## Today's board, by these rules

- 52 efforts: 43 top-level, 9 sub-efforts, all 9 under one effort (1 done, 1 active, 7 planned).
- So today a region is mostly cabins: 42 cabins and one camp with 9 buildings. That matches "most efforts will be small", and the open country fills the rest.
- 43 towns take sites 1 to 43. If one region held them all, that is rings 1 to 3 (48 sites), 168 tiles across. Split three ways, a region of about 15 towns is rings 1 and 2, 120 tiles across.

## Site rule

1. **Grid.** Sites are 24 by 24 tiles. Site (i, j) covers u from 24i to 24i + 24 and v from 24j to 24j + 24, in region tiles, with the seat at (0, 0).
2. **Ring order.** Ring 0 is the seat. Ring k has 8k sites, numbered starting at (k, 0) and going the same way round each ring: for ring 1, (1, 0), (1, 1), (0, 1), (−1, 1), (−1, 0), (−1, −1), (0, −1), (1, −1).
3. **Assignment.** Sort the region's top-level efforts by (`createdAt`, `id`); the n-th takes site n.
4. **Inside a site.** The town plat is centered, with Main Street along u, so it has the same facing as every lot. It is 18 tiles long (two 8-tile blocks and a 2-tile cross street) and up to 20 deep (16 for lots, streets and back streets, 4 for the depot siding), leaving at least 2 tiles of open country on every side, so neighboring towns are at least 4 tiles apart with room for a trail or road between them. The open country holds fields, fences and trees, varied by a hash of the site's effort id. That variety never moves a building.
5. **Worked example.** Founding batch delta, echo, golf (shared `createdAt`), then hotel later: delta takes site 1 (1, 0), echo site 2 (1, 1), golf site 3 (0, 1), hotel site 4 (−1, 1). Echo's trail runs to the nearest occupied ring 0 site, the seat. A later effort india takes site 5; none of the four moves.

## Checks I will add when building (each prints numbers)

- **Site rule:** shuffled input gives identical sites; a new effort never moves a town; changing state, stage or `supports` never moves a town; no two towns' drawn areas come within 4 tiles.
- **Lot rule inside a town:** the existing five property tests, adapted to the town plat.
- **Lanes:** shared cells and closest same-lane gap on the region network, as now inside a town.
- **Camera:** scale never changes and a pinch never moves the view. A click on a town centers it to within one pixel.
