# Town plan

**TL;DR: Each area is one town on a fixed plat: parallel streets run upper left to lower right, the mine sits at the upper-left end, and the town grows block by block toward the lower right. Top-level efforts take Main Street lots, sub-efforts take houses on the street behind, and civic row, the rail yard and the park hold fixed buildings that show the board's machinery (chief, inbox, decisions, runs). A lot never changes once given; stages only change the art, the street surfaces and which fixed buildings exist.**

## What I need from you

1. **T1. District meaning.** Recommended: Main Street = top-level efforts; residential = sub-efforts, near their parent; civic row, rail and industry, and the park = fixed buildings that show board machinery, never efforts; mine edge = work with no effort (branches and cards nobody has assigned). The alternative, districts by kind of work, needs a fact the board does not have: an effort's kind is not stored, and the repo of its first PR arrives after the lot must already exist.
2. **T2. Which town an effort belongs to.** The board has no area on any effort today: 41 of 41 stream records have no `area`; they carry a `project` label instead, and agent-started efforts have no stream at all. Recommended: the board stores `area` (Ada, Dialpad, my own tools) on the effort row when the effort is created, and never changes it. Until it does, the skin maps project to town with one fixed table the board owns; a sub-effort with no project takes its parent's town. An effort with neither waits as a tent at the world-map crossroads and gets no lot.
3. **T3. Stage thresholds.** Recommended, per town: camp at 0 to 4 counted closed efforts, railroad town at 5 to 14, city at 15 or more. Today's board has 52 efforts in total, 1 marked done, so every town starts as a camp and the first railroad arrives after five finishes.
4. **T4. An effort closed without ever shipping.** "Closed efforts become permanent buildings", but some efforts are dropped. Recommended: its lot becomes a fenced garden (it keeps the lot, so nothing moves), and it does not count toward the stage, so the skyline shows only finished work. Alternative: it becomes a building like any other.
5. **T5. Lifecycle states.** Your list has 8 states (proposed, active, needs you, with agents, shipped, stale, closed, paused). The board's own design list has orphaned instead of paused, and the board does not derive any of them yet. Recommended: use your 8; paused comes from the stream's `paused` status; orphaned is not an effort state in the skin (an orphaned branch shows as a claim at the mine edge); the skin reads one derived state per effort from the board and never computes it, and the prototype uses states written in its sample file. The visual for each state is in the table under "Lots by lifecycle state".
6. **T6. What building size means.** Lot frontage (1 to 3 tiles) comes from the plat, so it cannot carry meaning without moving buildings (see the lot rule). Recommended: height carries size. Storeys = 1 for 0 or 1 merged PRs, 2 for 2 to 4, 3 for 5 to 9, 4 for 10 or more, capped at 1 in a camp, 2 in a railroad town, 4 in a city. Which design of the right size stands on a lot is picked by a hash of the effort id and carries no meaning (variety only).

## Facts the skin reads

The skin reads these and nothing else. Every visual below names one of them.

| Fact | Used for |
| --- | --- |
| Effort `id`, `createdAt`, `parentId` | Lot (see `lot-allocation.md`). |
| Effort area (or project, until T2) | Town. |
| Effort lifecycle state (derived by the board) | What the lot shows. |
| Count of merged PRs linked to the effort | Storeys; crates delivered. |
| Count of closed efforts in the town (per T4) | Town stage. |
| Agent registrations (role chief, lead or worker; effort) | Figures and where they stand. |
| Runs (status running, finished, failed, stopped, blocked; effort) | Workers arriving, working, stuck, leaving; foundry fire. |
| Inbox records (created, delivered) | Telegraph clicks, mail trains or riders. |
| Cards with an open decision; answers sent | Courthouse queue; needs-you telegram. |
| Branches with no effort; cards with no effort | Claims at the mine edge. |
| Completed live refreshes | The scheduled train (see `movement.md`). |

## World map

- One map, fixed layout. Each town is a pin at a fixed spot, one per area: Dialpad in the middle, Ada to the upper left, my own tools to the lower right. A new area takes the next free spot on a ring.
- Each pin shows the town's stage art (tents, frame town, brick city), a pennant in the state-cue color when any effort there is in needs-you, and chimney smoke when any run there is running.
- Towns are joined by a wagon road; a rail line joins two towns once both are railroad towns.
- Efforts with no town (T2) wait as tents at the crossroads in the middle.
- Click a pin to enter its town. A back control returns to the map. No zoom.

## Camera

- Fixed 2:1 isometric, pan only (drag or arrow keys), clamped to the town's drawn area plus two tiles.
- Integer scale chosen once from the window height (1× below 720px, 2× to 1440px, 3× above), never a zoom control, so pixels stay square.
- Fog and forest fill everything outside the plat: two tiles of forest, then fog fading out over four tiles.

## Layout

Tile coordinates: `u` runs along the street axis (+32,+16) px; `v` runs along the depth axis (−32,+16) px. Screen position of tile corner (u, v) is x = 32(u − v), y = 16(u + v). Bands run the whole length of the town; listed far (upper right) to near (lower left):

| v | Band | Notes |
| --- | --- | --- |
| −4 to 2 | Forest, then fog | |
| 2 to 4 | Residential lots, far side | Front facing, entrances on Back Street. |
| 4 to 6 | Back Street | Walkers only, two lanes. |
| 6 to 8 | Residential lots, near side | Back facing. |
| 8 to 10 | Main Street lots, far side | Front facing. The showcase row. |
| 10 to 11 | Boardwalk | Walkers. |
| 11 to 13 | Main Street road | Wagons, one lane each way. |
| 13 to 14 | Boardwalk | Walkers. |
| 14 to 16 | Main Street lots, near side | Back facing. |
| 16 to 18 | Civic row lots; the park block | Front facing. |
| 18 to 20 | Civic walk | Walkers only. |
| 20 to 22 | Rail and industry lots | Front facing, entrances toward the platform. |
| 22 to 23 | Platform and freight walk | At least six tiles of platform in front of the depot. |
| 23 to 24 | Track | Rail on v 23.5, gauge half a tile. |
| 24 to 27 | River | |
| 27 to 31 | Forest, then fog | |

- **Blocks.** Along `u`, the mine edge takes u 0 to 8. Block `b` starts at u = 8 + 10b: 8 tiles of lots, then a 2-tile cross street. Cross streets run from Back Street (v 4) to the platform (v 23) and carry walkers and wagons; no lot faces a cross street, because every front faces along the street axis.
- **Lots.** Every lot is 2 tiles deep. Each block side is cut into four lots of 1 to 3 tiles that sum to 8: Main Street far [2,3,1,2], near [3,2,2,1]; residential far [2,2,1,3], near [2,1,2,3]; block `b` rotates its pattern left by `b mod 4` so the street does not repeat.
- **Fixed lots.** Civic block 0: town hall (3 tiles), courthouse (2), land office (1), telegraph office (2). Civic block 1: the park, with a 2 × 2 bandstand in the middle. Rail block 0: depot (4), water tower (1), foundry (3). Rail block 1: freight shed (3) and open yard. Mine edge: the mine head at u 1 to 5, v 2 to 6, and claim plots on the rest.
- The plat is code (`tools/plat.mjs`, plat version 1.0.0). Changing it moves buildings, so it is versioned and changed only with your approval, like the schema.

Size: one block is 320px across the screen. A town of six blocks with the mine edge is about 3,300 × 1,650px at 1×.

## Districts

| District | Holds | Board fact |
| --- | --- | --- |
| Main Street | One lot per top-level effort, in order of creation. Far side of block 0 first, then its near side, then block 1. | Effort with no parent in this town. |
| Residential | One house lot per sub-effort, as close along the street as possible to its parent's lot. | Effort with a parent in this town. |
| Civic row | Town hall: the chief's home. Courthouse: a figure waits on its steps for each open decision. Land office: one rolled map in the window per proposed effort. Telegraph office: clicks when an inbox record is created. | Chief registration; open decisions; proposed efforts; inbox records. |
| Rail and industry | Depot: workers arrive and leave by train. Foundry: furnace lit while any run in this town is running (the sample's `active` state), dark when none is (`idle`). Water tower, freight shed: crates for merged PRs wait here. | Runs; merged PRs. |
| Park | Bandstand: plays when an effort ships. Benches: agents registered in this town with no current effort sit here. | Shipped transitions; idle registrations. |
| Mine edge | The mine head, and one claim stake per branch or card with no effort (up to 12, then one larger tailings heap with the count on hover). | Branches and cards with no effort. |

## How a town grows

1. A new effort takes the next lot in plat order (`lot-allocation.md`); a lot never changes after that.
2. The town draws every block up to the last one holding an effort, plus one empty surveyed block at the frontier (stakes and string lines), so growth reads block by block.
3. Residential blocks are drawn as far as Main Street's.
4. The street grid never moves: new blocks extend the lower-right end. Each district can hold 64 blocks (about 270 lots); past that the town shows a "full" marker. Not reachable with today's 52 efforts.

## Stages

The stage follows the count of closed efforts in the town (T3, T4). It only goes up, because that count only grows.

| | Camp | Railroad town | City |
| --- | --- | --- | --- |
| Streets | Dirt tracks, no boardwalks | Plank boardwalks, graded road | Brick walks, cobble road, gas lamps |
| Effort buildings | Tents, shacks; 1 storey | Frame buildings; up to 2 storeys | Brick; up to 4 storeys |
| Civic | HQ tent (town hall), notice board (courthouse), surveyor's tent (land office) | Frame town hall, courthouse, land office, telegraph office | Brick versions |
| Rail | None: riders and wagons use the mine road | Track, depot, water tower, freight shed | Same, in brick, longer platform |
| Foundry | Open-air forge | The sample foundry | Brick works |

On a stage change, every building swaps to its family's art for the new stage on the same lot. Nothing moves. The beat is in `choreography.md`.

## Lots by lifecycle state

| State (from the board) | Lot shows | Asset state and overlays |
| --- | --- | --- |
| proposed | Survey stakes, string lines and a surveyor's tent; a rolled map appears in the land office window. | lot `staked` (shared asset) |
| active | Construction site: foundation and scaffold up to the current storey count. Workers only when a run is running. | `construction` |
| needs you | The site, plus a flag at the lot front with a vermilion tip, and the lead at the front holding a telegram with a vermilion seal, its turquoise eye blinking. | `construction` + `needs-you-telegram` |
| with agents | The site with the crew hammering; telegram gone. | `construction` |
| shipped | Finished building, bunting and a pennant above the eaves. | `shipped` |
| stale | Unfinished: the site with weeds across the approach. Finished but still open: crossboards over the door and weeds (the style guide's stale). | `construction` + `weeds`, or `stale` |
| closed | Finished building, calm: dark openings, clear threshold. Permanent. Under T4, a never-shipped effort shows a fenced garden instead. | `idle`; garden is a shared lot asset |
| paused | A low gate across the entrance and a folded tarp, roof silhouette visible. | `paused`, or `construction` + `paused-gate` |

Three state-cue colors in `palette.json` carry meaning and are used for nothing else: vermilion `#fa4b15` means needs you (telegram seal, flag tip), amber `#ffcf05` means work is happening (furnace core, a lit site lamp while a run is running), turquoise `#12dcce` means an agent is here (the automaton eye). Bunting and pennants use paint colors, not cue colors. Ordinary window light is `#e2b77f`. Everything else uses material colors.

## Terrain shapes

Water, rivers and tailings are drawn by the engine, not from tiles. Each is an outline in tiles, its edge roughened by noise at pixel resolution. Every pixel takes its color from a ramp by its distance to the shore, measured on the ground (1 tile = 32 px), so a band is equally wide on every shore. Each shape has an inside ramp (deep to shallow water, tailings core to edge) and an outside ramp (wet bank, tailings rim). Ramp colors are snapped to `palette.json` when they load, so no off-palette pixel can be painted. Corner tiles still draw small ground edges, such as lot to street.

- Where shapes go: the river stays in the river band (top shore below the track, v 24.4 or more; the bottom shore wanders into the near forest), tailings fan out below the mine head inside the mine edge (u 0 to 7.8, v 6 to 10), and each town gets a pond in the far forest. The plat and every lot are unchanged.
- Until the asset agent's ramps arrive, the ramps are gray placeholders. The ramp file format is part of the 1.1.0 proposal (`schema/README.md`).
- Measured: 0 off-palette pixels and 0 pixels on lots, streets or track in all three sample towns; painting a town takes 118 to 172 ms, once per town open or stage change.

## Which art stands on a lot

1. Eligible families: `kind` building, the lot's district in `lotRules.districts`, `frontageTiles` equal to the lot's frontage, `facing` and `streetSide` matching the lot.
2. Pick the family whose hash of `effortId + "|" + family` (FNV-1a, 32 bit, over the UTF-8 bytes) is highest. Adding a family to the pool changes the pick for only the lots where the new family wins, about 1 in N; nothing moves either way.
3. Use that family's variant for the town's stage and the effort's storeys (T6). If the variant is missing, use the nearest lower storey count, then the previous stage; if nothing fits, draw a gray box generated from the lot's footprint and the ruler.

## What the asset agent needs, at minimum

To cover every lot with real art, one family per frontage (1, 2, 3) and facing (front, back) per stage: for Main Street 6 families × storey variants (camp 1, railroad town 2, city 4) = 42 building variants; houses capped at 2 storeys add 30 more. Plus institutions (10), shared lot assets (staked, garden, claim, tailings), the worker, lead and chief figures, wagon, locomotive and two car types. Movers carry every direction they use as drawn art: four walk directions per figure and four rendered wagon directions, two rendered directions per train car; the engine never flips a sprite (see `movement.md`, "Directions"). Gray boxes stand in for anything missing, so the asset agent can deliver in any order after each batch sample is approved.
