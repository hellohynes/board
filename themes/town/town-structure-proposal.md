# Town structure proposal: the region is the town, efforts are neighborhoods

**TL;DR: Joshua asked for "a north/south and east/west lines placing a train station in town, usually just outside the center of town", and to treat "'Dialpad', 'Ada', etc" as "towns and then efforts more neighborhoods, creating denser views." I recommend option A:**

- **Rail:** two straight lines cross square at a diamond about 90 m from the town center. A union depot in the diamond's angle serves both lines, with one platform on each.
- **Town:** one town per region. Each top-level effort is a neighborhood: half a block (6 lots) for up to 6 buildings, whole 12-lot blocks beyond. The oldest neighborhood sits nearest the center.
- **Fit:** on the frontier sample's generated ground (a region-sized site), all three sample regions fit on the center's bank of the river with blocks to spare. Each line crosses the river at most once, and only the east-west line crosses it, square.

**This is a proposal. Nothing is built, and the rail bridge and rail approaches stay held.**

## What I need from you

1. **Pick the layout.** Recommended: **A** (diamond, union depot in its angle, Main Street along the east-west line). B is a T-town with Main Street running north from the depot. C has no diamond: the north-south line runs north only and joins beside the station.
2. **Neighborhood size.** Most efforts have no sub-efforts: 8 of 12 in ada, 12 of 14 in dialpad, 9 of 10 in tools. So most neighborhoods are one building. Recommended: two small efforts share a block (half each). That is what makes the town dense; packing alone gives about 2 to 3 times today's density (below).
3. **Filler for small neighborhoods?** Recommended: not yet. A house per 10 merged PRs (up to 3 a neighborhood) would add 7 buildings in ada, 4 in dialpad and 3 in tools. Decide after you see the packed town.
4. **Stage of a building.** Recommended: keep f9 as approved. A building's stage is the town's stage on the day it first appears, and the town is now the region. Old neighborhoods then keep their camp-era buildings, and new ones come in at the stage the town has reached. The other choice is each effort's own stage (today's /town rule).
5. **The creek.** On the sample's ground, every option's north-south line crosses today's creek (4.5 to 6.5 m wet). Recommended: the generator brings the creek into the river from the east bank, so no line crosses it. The rule stays one river crossing, on the east-west line.
6. **Where the lines go off the map.** Recommended:
   - **East-west line:** trains to and from the other regions.
   - **North-south line:** the scheduled train and freight from outside.
   - Both run straight past the edge, with curves (90 m preferred) only beyond it.

## Reading Joshua's words (t1's reading, checked)

- **"'Dialpad', 'Ada', etc towns and then efforts more neighborhoods":** I agree with t1. The region is the town, and each top-level effort is a neighborhood of its founding building plus one building per sub-effort.
  - **Caveat:** the data makes most neighborhoods a single building, so density has to come from packing neighborhoods together, not from more buildings per effort (questions 2 and 3).
- **"a north/south and east/west lines placing a train station in town":** Joshua did not say the lines cross. A junction (option C) is also a fair reading. I still recommend the crossing:
  - it gives trains four directions;
  - it reads as both lines from any view;
  - it keeps the station straight free of switches.

## The three layouts (drawings to scale on the frontier sample's ground)

`town-structure-A.png`, `-B.png` and `-C.png`, from `tools/town-plan.mjs`:

- 336 x 372 m site, 1 px = 0.42 m, north up, off-map ground hatched.
- Neighborhoods are the ada sample's 12 efforts (byron's 18 buildings take two whole blocks).
- The site's river and creek are as the sample's own plan generated them today.

| | A: diamond, Main Street along the line | B: diamond, T-town | C: junction, north only |
|---|---|---|---|
| Lines | East-west z -64; north-south x -10; both straight edge to edge | East-west z -64; north-south x 32 | East-west z -64; north-south from the north edge, joining at x 8 on a 60 m curve |
| Station | Union depot in the diamond's southwest angle; platforms 45 m on each line, ends 11 m from the diamond | Depot at the head of Main Street, beside the diamond; platforms on both lines | The frontier sample's depot and platform on the east-west line |
| Center to depot / diamond | 75 m / 91 m | 73 m / 92 m | 48 m / none |
| Curves in the map | None | None | One, 60 m (the junction) |
| Level crossings with streets | Main Street over the north-south line | First Avenue over the north-south line | None |
| River crossing | East-west line at x 94, square (wet 14.5 m today, narrowed to 5.0 m at the bridge per Joshua) | Same | Same |
| Other water | North-south line crosses today's creek (4.5 m) | Creek (6 m); north-south line passes 10 m from today's river bend at z 91 | Creek (6.5 m); north leg runs 6 m from the river at the north edge |
| ada (12 neighborhoods) | All placed; 12 spare blocks; farthest 119 m from the center | All placed; 4 spare; farthest 203 m | All placed; 14 spare; farthest 115 m |
| dialpad (14) / tools (10) | All placed, 13 / 16 spare | All placed, 5 / 7 spare | All placed, 15 / 17 spare |

- **A** keeps the frontier sample's tested parts: a Main Street parallel to the line, the depot street and the station straight. It adds the north-south line one block east of the center.
- **B** reads more like a classic T-town, but it uses room poorly on this valley: fewer spare blocks, a neighborhood 203 m out, and a line close to the river bend.
- **C** is the simplest for trains (one station track, no diamond) and the most compact. But the north-south line stops at the junction (no south), puts a 60 m curve in town, and on this seed would need the valley moved about 20 m east.

## What changes (large) and what stays

**Large changes**

- **Region layout.** Retired: the spiral of one site per effort (`siteAt`, 56 x 62 m sites, open country between towns), the row-0 trunk and the branch towns. In their place:
  - one town plan per region: its center, the two lines and the diamond, from the region's seed;
  - a lattice of 46 x 36 m blocks on 10 m streets, anchored on the center.
- **Neighborhood slots.** Neighborhoods take slots oldest first, nearest the center. A new effort takes the next free slot, so no neighborhood ever moves. Growth past a half block takes the other half if it is free, otherwise a second parcel nearby, still without moving a building.
- **Rail.** Two lines and a diamond in place of the trunk and branches. New rules:
  - the diamond at 90 degrees;
  - no switch within the station corridor or near the diamond;
  - a stopped train clears the diamond (platform ends 11 m from it);
  - one train on the diamond at a time.
- **The frontier sample** becomes the first region town. Under A:
  - Main Street moves 26 m south (z -20 to +6) to make room for the north-south platform.
  - The depot moves to the diamond's angle.
  - The passing siding moves west of the diamond, so it does not cross the north-south line.
  - The 10 effort storefronts on Main Street become the founding buildings of the neighborhoods that front it. The rest sit on the blocks behind.
- **Events.**
  - Messages between two efforts in the same region no longer travel by train: today those are trains between towns. Inside one town they go by runner or delivery wagon along the streets.
  - Trains carry what crosses region lines, plus the scheduled train, and arrive at the union depot from any of four directions (three under C).
  - A delivery is a train arrival, then a wagon or runner from the depot to the neighborhood.
- **Terrain plan.** The river crosses only the east-west line, square, and leaves by the east edge as approved. The creek comes in from the east bank. The room-to-rail rule and its check now cover both lines.

**What stays**

- **River and bridge rules from the trunk work:**
  - square crossing, wet span 5.0 m or less, centered;
  - straight track from each bank to the nearest curve, measured and reported;
  - exit by the east edge;
  - the generator keeps the river off the rail bed, with a check.
- **Turnout rules** for the siding and yard: frog 1:8, then an 8 m straight, points fully on straight track, turnouts outside the station corridor.
- **Curves:** 90 m preferred, 60 m for regional curves, a 40 m floor for any curve inside a region (the 22 m spur minimum is retired).
- **Full-train checks:**
  - the 39 m consist swept through every curve and switch, with body gaps between neighboring cars;
  - trains continuous past each edge until the last car clears (60 m of straight drawn off-map).
- **The station corridor:** 153 m straight and level (75 m plus 39 m approaches), now on each line. The diamond sits inside both approaches, which is allowed for a crossing and not for a switch.
- **The rest:**
  - the lot rule and its merges, inside each neighborhood;
  - the stage rule (`stageOf`) and the f9 ledger;
  - models never scaled; the verified package;
  - square bridges, roads at 8% or less, the clearance audit, check-frontier's parts;
  - the draw-call bake and the f11 run from slice 2a.

## Frame budget (density)

**Today's sample:** 51 buildings, about 430 draws a frame. In the f11 run, GPU time is 8 ms mean and 10 to 11 ms p95, with 1.3 to 3.0 M triangles; CPU is 2.6 ms.

**A region town under A:**

- **Buildings:** ada has 35 effort buildings (12 founding plus 23 sub-efforts), plus civic, ambient, station and yard: 60 to 70 in all.
- **Spread:** they sit in about 240 x 200 m instead of today's spread of separate sites. Today's /town places ada's 12 effort towns on 56 x 62 m sites with open country between them. Packed blocks put about 2 to 3 times as many buildings in the default view.

**My estimate:**

- **Triangles in view:** about +30 to 50%.
- **GPU p95:** to 12 to 14 ms, still under 16.7 but with less headroom.
- **Draws:** they scale with looks and cells, not with buildings (about +100).
- **CPU:** barely moves.

**Gate:** check-f11 on the rebuilt sample. If it misses, the first fallback is the asset agent's lighter models, already on the dependency list (the draft horse at 23 k triangles, the engine at 20 k, general stores at 13 to 14 k). Then shadow casting for small buildings at the default zoom.

## Not covered

- Night lighting at the new density (the night rig is not built).
- How the three region towns sit relative to one another off the map (question 6 gives the direction only).
- Branch or spur tracks into neighborhoods: none are proposed.

## How it was measured

`tools/town-plan.mjs <port> <out dir> [region]` loads the frontier sample page (my test server on 4192) and reads its generated ground. For each layout:

- it walks each line every 0.5 m for water (crossings named river or creek by the nearest centerline) and for the nearest water elsewhere;
- it intersects streets with lines for level crossings;
- it places neighborhoods on the lattice with these clearances: 12 m from lines, 8 m from water, 6 m from the map edge, a street's width from reserved ground;
- it ranks a slot across the river from the center after every slot on the center's bank.

Results are in `town-plan-results.json` (ada); dialpad and tools come from the same run with the region argument.
