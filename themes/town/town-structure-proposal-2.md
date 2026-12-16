# Town structure proposal, round 2: a terminal station, one block per effort

**TL;DR: Joshua rejected A, B and C ("Train lines can't intersections like roads because trains may change directions") and then clarified that the station is a terminal: "They dead end into the station and then head back out onto new lines." Layout D does that, measured on the frontier sample's ground:**

- **Station:** three platform tracks and a goods road dead-end at buffer stops in front of a concourse and the depot. One throat of 1:8 turnouts lies north of the platforms. The west, north, east and south lines all curve into the throat through switches. There is no diamond: tracks meet only at turnouts.
- **Town:** each effort gets its own 46 x 36 m block (12 lots). The oldest effort sits nearest the center. Main Street runs east-west past the depot, and the civic square faces the depot across it.
- **Fit:** every effort in all three sample regions has its own block on the center's bank: ada 13 blocks (1 spare), dialpad 14 (0 spare), tools 10 (4 spare). Dialpad's 15th effort would have no block on this ground (question 4).
- **Checks:** the 39 m train was swept in and out of every route and siding. It stays on the track everywhere, with a worst body gap of 0.11 m (on the 60 m curves). The frog and turnout rules hold everywhere. Two things change, both stated below: the station straight is shorter (a terminal has one end), and the river must be square at a new crossing place.

**This is a proposal. Nothing is built, and the rail bridge and rail approaches stay held.**

## What I need from you

1. **Approve layout D.** Recommended: yes. I did not draw a through station (option E); Addendum 10 made it optional, and it does not fit this ground (see "Why no through station").
2. **The station straight.** The trunk rule asked for 153 m of straight track (75 m plus 39 m approaches at each end). A terminal has one end. D keeps 53 m straight: the 45 m platform plus 8 m before the first curve. The loco siding's turnout sits 2 m past the end of P1's platform, on the straight. Recommended: accept 53 m for a terminal. A 39 m approach would add 31 m to the station and cost a row of blocks. A train standing at a platform is wholly on straight track either way.
3. **Square river crossing at a new place.** Today's river is square to the line only between z -105 and z 0, because today's generator shaped it for the frontier line at z -64. D's east line crosses at z -127, where today's river runs 35 degrees off square and is 16.5 m wet. Recommended: the generator applies the approved river rules (square, 5.0 m wet at the bridge, off the rail bed, with its check) at the new crossing. Moving the station 30 m south uses today's square reach instead, but pushes the farthest block from 181 to 302 m.
4. **When a region outgrows its ground.** One block per effort fills the center's bank at about 14 efforts. Recommended: the region's ground grows southward when it is full; no neighborhoods across the river (that needs road bridges). Regrouping by tags (later) does not change this.
5. **Support lots.** Recommended for the first build: the loco shed, because the engine release needs it (below). Later: the carriage shed (dressing) and the goods road and goods shed, when freight deliveries by wagon are animated.
6. **Engine release.** A train that arrives at a terminal leaves its engine trapped at the buffer stops. Recommended: a second engine from the loco shed couples to the throat end and takes the train out; the trapped engine then runs out and backs into the shed. No run-round loop: that needs a crossover near the buffer stops and about 50 m more platform track. Drawn now: the loco siding and shed. Held: the moves themselves (animation, after slice 2a).

## Reading Joshua's words

- **"Think like Paddington Station in London or Amtrak's Penn Station in NYC"** (Addendum 9), then **"here are examples of rail lines going into a station. They dead end into the station and then head back out onto new lines"** (Addendum 10, with the track plan). I read the second as settling the first: a head station, like Paddington and the plan, not a through station like Penn.
- **"everything curls into a train station and then curls back out with switches":** every line joins the throat by a curve and a turnout. In a terminal all lines arrive from one side, so one line has to curl round to reach that side. In D that is the south line: it leaves the west line by a turnout and turns south along the west edge.
- **"Lets see how items grow. Maybe based on tags we could regroup neighborhoods together?":** each effort gets its own block now. The slot rule stays open for regrouping later (below).

## Layout D (drawing to scale on the frontier sample's ground)

`town-structure-D.png`, from `tools/town-plan-2.mjs` and `tools/terminal-geom.mjs`: 336 x 372 m site, 1 px = 0.42 m, north up, off-map ground hatched, ada's 12 efforts shown, inset of the station at 4x.

**The station** (buffer stops at z 60 on x -11, platforms running north):

| Part | What | Measured |
|---|---|---|
| Platform tracks | P1 and P2 share an island platform (tracks 8 m apart). P3 has a side platform, 4.5 m from P2. | Platforms 45 m: 3 m run-out to the buffer stop, the 39 m train, 3 m spare |
| Goods road | G, 8 m east of P3, its buffer stop 10 m further north; the goods shed beside it | Joins P3 in the throat |
| Concourse and depot | Across the heads of the tracks; the depot faces Main Street | Depot footprint 36 x 15 m (asset request) |
| Throat | P1 joins P2, and G joins P3, each by a 1:8 turnout with a 57 m straight between the closure curves. A crossover links P2 and P3 (43.5 m). The west and south line leaves P2 by a turnout; the east line is P3's curve. | 8 turnouts in all. The throat runs from 8 m past the platform ends to 126.5 m from the buffer stops. |
| Lines | West and east: 60 m curves to the edges, other regions beyond. North: straight from P2. South: off the west line by a turnout, a 60 m curve, straight down the west edge. | All straight past the edges. Curves beyond the edge at 90 m, as answered. |
| Sidings | Loco shed: off P1 2 m past its platform, 4.5 m west. Carriage shed: off the loco siding, 4.5 m further west. | Both inside the station's own column of the block lattice |

**Which platform serves which line:**
- P2 reaches all four lines.
- P1 reaches the west, north and south lines.
- P3 and the goods road reach the east line.

All of this is planar: no two tracks cross. The light engine from the loco shed reaches every platform track by reversing in the throat. P3 and the goods road need P2 to be free for one of those moves.

**Rules from the trunk work, and what D does with each:**

| Rule | D | Relaxed? |
|---|---|---|
| Frog 1:8, then 8 m straight | Every turnout | No |
| Points fully on straight track | Every turnout. The P1 join and the west-leg turnout on P2 are back to back, with 2 m between their points. | No |
| 90 m preferred, 60 m regional, 40 m floor in a region | Every curve in the map is 60 m: the four line curves and the turnout closure curves. 90 m does not fit (each line curve needs 30 m more). | No (60 m is the regional rule) |
| Station corridor straight, 153 m | 53 m (question 2) | Yes, by 100 m: 39 m approach to 8 m, and no far end |
| Track spacing 4.5 m | 4.5 m; 8 m across the island and between P3 and the goods road | No |
| River: square, 5.0 m wet, off the rail bed | One crossing, on the east line, at z -127 (question 3) | No; the generator applies it at the new place |
| Full-train sweep | Below | No |

**Full-train sweep** (the 39 m consist: engine, tender, freight car, coach, freight car, coach):
- **Every route:** each of the 9 routes from a platform track or the goods road to a line, swept two ways. Arriving head first, it stops 3 m short of the buffer stop. Leaving, a new engine leads from the throat end. Off track 0 times, worst overhang 0.06 m, worst coupler offset 0.06 m, worst body gap 0.11 m (on the 60 m curves, as in the trunk work's 60 m test).
- **Both sidings:** worst body gap 0.14 m, couplers 0.10 m.
- **Neighboring tracks, with a train standing on one and another passing on the next:**
  - P2 and P3 (4.5 m apart): 1.5 m body to body.
  - Across the island, and between P3 and the goods road: 5.0 m.
  - Widest car body to the platform edge: 1.0 m.

**Water and streets** (on today's ground):
- **The river:** the east line crosses it once (above).
- **Today's creek:** the north line crosses it (4 m). That goes when the creek joins the river from the east bank, as answered. The drawing shows the creek's proposed course, joining at z -84, south of the east line, so no line crosses it.
- **Level crossings:** none. Main Street stops short of the south line.

## The town

| Region | Efforts | Buildings | Blocks used | Spare (center's bank) | Farthest block from the center |
|---|---|---|---|---|---|
| ada | 12 | 35 | 13 (byron's 18 buildings take 2) | 1 | 181 m |
| dialpad | 14 | 18 | 14 | 0 | 196 m |
| tools | 10 | 14 | 10 | 4 | 148 m |

- **The lattice:**
  - 46 x 36 m blocks on 10 m streets, in rows along Main Street.
  - The columns are set so the station, its head building and the support lots fill one column of their own. The blocks beside it keep 12 m from every track.
  - Blocks also keep 8 m from the river, 6 m from the map edge, and a street's width from reserved ground.
  - Today's creek is set aside for the blocks, since it moves.
- **Stage:** each effort's own stage (today's /town rule), recorded once in the ledger when its first building appears, as answered. This replaces the region-stage idea from round 1.
- **Slot rule, open for tags:**
  - A block is named by its lattice place (for example `S2:0`, the second row south of Main Street, first column), and the ledger records which effort holds which block. An effort keeps its block for good.
  - A new effort takes the nearest free block, oldest first. An effort past 12 buildings takes the free block nearest its first.
  - A later tag rule can set aside a group of neighboring blocks for a tag, for efforts not yet placed, without moving anything already placed.
- **Density:** one block per effort is less dense than round 1's shared half blocks. Most efforts are one building, so most blocks hold 1 of 12 lots until filler houses (later, as answered). Ada's 35 effort buildings sit on 13 blocks in a 214 x 224 m area (round 1 A: about 240 x 200 m).

## Why no through station (option E)

- **Ground needed:** a through station needs a throat at each end (71.5 m each, as measured here), the platforms, and a 60 m curve at each end for the lines that arrive from the side. That is about 325 m along one axis.
- **East-west:** the site has 263 m between the west edge and the river, which is too short.
- **North-south:** it fits only if the east-west line curls in at both ends, using the full height and leaving the town two thin strips.
- **Recommendation:** not a real alternative on this ground, so not drawn.

## What changes from today's /town and the frontier sample

- **Region layout:** one town per region in place of the spiral of one site per effort. The trunk and branch towns retire.
- **Rail:** a terminal with one throat in place of the frontier's through station and passing siding.
  - The frontier sample's depot and platform become the terminal's head and platforms.
  - Its Main Street moves to run past the head building.
- **Events:**
  - Trains carry what crosses region lines, plus the scheduled train.
  - Every train ends at the buffer stops. Leaving means a second engine (question 6).
  - Inside a town, deliveries go from the depot or goods shed by wagon or runner along the streets.
- **Assets:** two new requests in `asset-dependency-list.md` (items 7 and 8):
  - the Victorian head building Joshua sent (about 36 x 15 m);
  - buffer stops, iron and glass platform canopies, a loco shed and a carriage shed.

## Frame budget

**Estimate, not measured:** the town is not built, so check-f11 cannot run yet.

- **Today's sample:** 51 buildings, about 430 draws a frame. GPU 8 ms mean and 10 to 11 ms p95; CPU 2.6 ms.
- **A region town under D:**
  - **Buildings:** ada has 35 effort buildings, plus the head building, the loco shed, civic and ambient buildings: 60 to 70 in all, spread over about 214 x 224 m.
  - **Track:** about 1.4 km inside the map in the first build (1.5 km with the goods road and carriage siding). Track is baked per look per 64 m cell, so it adds cells, not buildings: about +40 to +80 draws.
  - **Estimate:** about 500 to 550 draws. GPU p95 about 12 to 14 ms: under 16.7 ms, with less headroom. CPU barely moves.
- **Gate:** check-f11 on the rebuilt sample. If it misses:
  - First fallback: the lighter models already on the dependency list.
  - Then: no shadow casting for small buildings at the default zoom.

## Not covered

- Night lighting (the night rig is not built).
- How the regions sit relative to one another off the map: the east and west lines say only the direction.
- The engine release moves and train timetables (animation, held).

## How it was measured

- **Track and sweep:** `tools/terminal-geom.mjs` builds every route from the trunk work's path builder and turnout: frog 1:8, 8 m straight, 60 m closure curves. `tools/town-plan-2.mjs` sweeps the consist through every route and siding with `trunk-geom.mjs`.
- **Ground and fit:** `town-plan-2.mjs` then loads the frontier sample page on my test server (4192) and reads its generated ground. It:
  - finds the water each line crosses, and the river's direction at the crossing;
  - finds level crossings;
  - places one block per effort on the lattice, with a 2 m distance field to every track.
- **Run:** `node tools/town-plan-2.mjs 4192 . ada dialpad tools`. Results: `town-plan-2-results.json`. The drawing shows ada. Set `ZB=90` to move the station 30 m south (question 3).
