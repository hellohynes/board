# Town structure proposal, round 4: layout D3

## TL;DR

- **Station:** option B, as Joshua chose. The buffer stops are at z 140, 80 m south of round 2 and 50 m south of D2. The full 153 m straight, the sheds, the turntable and the throat are unchanged. The whole station moved as one piece.
- **East rail bridge:** it is in the map again, at (111, -146), 40 m inside the north edge. On today's river it fails the bridge rule: 14.9 m wet, where the rule allows 5 m, and 4.8 degrees off square, where it allows 2. In the crossing window from Addendum 11 it passes: 4.5 m wet, 0 degrees off square, one wet run, 3 m dry banks. The bridge is legal under the existing rules once the generator builds the window. No rule was relaxed.
- **Creek:** moved again. Round 3's creek crossed the D3 east line, which gave the bridge a second wet run. It now comes in from the east edge south of the line and joins the river at z -98, 50 m from the crossing and outside the window's 45 m reach.
- **Engine release:** all 28 moves, for the first and second engines, re-measure the same as D2. Every clearance holds: beside standing trains, platform edge, shed walls and turntable.
- **Town:** 4 blocks are lost on the center's bank, so 13 blocks now pass, down from 17:
  - 2 on the south rows;
  - 1 to the civic square, which had to move;
  - 1 on the east column to the river bend.

  ada (13) and tools (10) still fit. **dialpad does not: 13 of 14.** `dp-tests` (1 building) is short. Far-bank blocks are held, as asked.
- **Two forced changes, not asked for:**
  - **Civic square:** it no longer fits south of Main Street, because that ground is off the map. It moves one block west of the depot, north of Main Street.
  - **Goods lane:** only Main Street crosses the railway now, and freight may not use the depot forecourt. A 6 m goods lane, curbed off on Main Street's south side, takes deliveries past the depot to the west half of town.
- **Road bridges:** three pass the rule and are drawn. Two are on the river's square stretch (z -18 and z -64, 31 m and 32 m). The third, at z -156, is 21 m long and passes only because the crossing window narrows the river there.
- **Walk and delivery:** every occupied lot in all three regions has both. The longest walk to the square is 401 m (was 347 m), and the longest delivery is 476 m (was 508 m).

Drawing: `town-structure-D3.png`. D3 and D2 side by side: http://127.0.0.1:4195/structure-4.html

## What I need from you

1. **dialpad is one block short on the center's bank.** It has 14 efforts, and 13 blocks pass. Recommended: answer 3's own trigger applies, because "hold the far-bank blocks until a region fills the center's bank" and dialpad fills it at once. So `dp-tests` takes far-bank block FN2 (206 m from the square), reached over the road bridges and the bank lane. Measured: dialpad then fits 14 of 14 with every lot reachable. The other option is to let two one-building efforts share a block, which breaks "each effort its own block" (Addendum 10). I have not done that.
2. **Goods lane past the forecourt (new).** Recommended: take it. It is 6 m wide, curbed off on Main Street's south side from x -31 to x 13, and runs between the street and the map edge. Without it, all 10 blocks west of the station fail delivery: the railway splits the town, and Main Street's forecourt is the only crossing. The other options are a road bridge over the throat (it needs ramps of about 100 m each side) or a second goods shed on the west side.
3. **The crossing window is a generator edit.** Recommended: take it, as in Addendum 11. Over 90 m it narrows the river from 14.9 m to 4.5 m at the bridge, moves the channel up to 6.9 m off today's centerline, and has its tightest bend at a 12.6 m radius. Building it bumps `GEN_VERSION`. Until it is built, the generator's river fails the bridge rule at this crossing.
4. **Civic square beside the depot (new).** Recommended: take it. The square is one block west of the station on Main Street's north side, across the side street from the depot, at the same z as before. The only other place is off the map.

## What changed since D2

| | D2 (round 3) | D3 (round 4) | Why |
|---|---|---|---|
| Buffer stops | z 90 (30 m south of round 2) | z 140 (80 m south) | Addendum 13 answer 1 |
| Straight, throat, sheds, crossover | 153 m straight; throat 153 to 224.5 m | the same, 50 m south | follows the station |
| Main Street | z 118, x -146 to 45 | z 168, x -146 to 75.5, ends dry with a turnaround | follows the station |
| Civic square | south of Main Street, center (-8.8, 143) | north of Main Street, one block west of the station, center (-64.8, 143) | south of Main Street is now off the map |
| West and east lines | out across the north edge at x -29 and x 20 | west line out the west edge at z -155; east line out the east edge at z -146 | follows the station |
| South line | out the north edge, back in at (-156, -186), down the west edge | from z -93 down the west edge (x -156) | follows the station |
| East rail bridge | not in the map | at (111.1, -146.3) in the crossing window: 4.5 m wet, 0 degrees, passes | answer 1 |
| Moved creek | joins the east bank at z -131 | joins at z -98, south of the east line, 49.8 m from the crossing | round 3's creek crossed the D3 east line |
| Goods access to the west half | round the station's south end | goods lane past the forecourt (6 m) | new, question 2 |
| Blocks passing, center's bank | 17 | 13 | answer 1 cost, below |
| Blocks passing, far bank | 3 (FN2, FN3, FN4) | 2 (FN2, FN5), held | answer 3 |
| Road bridges that pass | z 24, -22, -68 (32.5, 31, 32 m) | z -18, -64, -156 (31, 32, 21 m) | the cross streets moved with Main Street |
| Turnarounds | 36 | 43 | more street ends inside the map |
| Asset requests | 8 items | item 9 added: the 12 m turntable. Item 8: carriage shed 8 x 26 m, first build (was 8 x 22 m, later) | answer 2 |

## The east crossing (the hard part)

The crossing is measured on the frontier sample's ground at 1 m. It is the same check as the trunk bridge: one wet run on the line, at most 5 m, centered within 0.25 m, the river within 2 degrees of square, and every other track point 3 m from water.

| | Today's river | Crossing window | Rule |
|---|---|---|---|
| Where | (111.1, -146.3), 39.7 m inside the north edge | the same | |
| Wet runs on the east line | 1 | 1 | 1 |
| Wet width on the line | 14.9 m | 4.5 m | 5 m or less |
| Center error | 0.12 m | 0.02 m | 0.25 m or less |
| Off square | 4.76 degrees | 0 degrees | 2 or less |
| Water within 3 m of the line off the bridge | none | none | none |
| **Passes** | **no** (width, angle) | **yes** | |

- **Window shape:** 89.7 m of river (10 m core each side, 35 m ease). The channel moves at most 6.9 m, and its tightest bend has a 12.6 m radius. The river is 4.6 m wide through the core.
- **Round 3's creek on the D3 line:** it crossed the line east of the river, so the line had two wet runs and failed. The creek now joins south of the line. With round 3's creek, the test `town-d3.test.mjs` fails with 2 wet runs; with the new creek, it passes.
- **Other lines in the map:** no water on the north, west or south lines, or on either siding (on today's water: the north line, 1 wet run, on the old creek).
- **Formation, held to 1.5%:** the worst cut is 11.5 m (south and east lines; was 14.4 m on the south line), and the worst fill is 9.1 m (north line; was 5.9 m). The sheds' sidings now sit on up to 7.6 m of fill (was 1.6 m), because the north end of the straight crosses lower ground.

## Re-measured after the move

The station, the sheds and the turntable moved together, 50 m south. Every clearance was measured again on D3.

| Clearance | D2 | D3 |
|---|---|---|
| Train sweeps, every route in and out (13) | 0 off track, worst body gap 0.11 m, overhang 0.06 m | the same |
| Moving train beside a standing one | P1 and P2 5 m, P2 and P3 1.5 m, P3 and G 5 m | the same |
| Train to platform edge | 1 m | 1 m |
| Siding points beyond a standing train's tail | 18 m | 18 m |
| Loco siding fouling point | 32 m along, at (-22.5, -1.8) | 32 m along, at (-22.5, 48.2) |
| Shed walls (engine in the shed) | 1 m (E2 leaving), 1.03 m (E1 arriving) | the same |
| Turntable | at (-27, -78), 1.83 m clear of a car on P1 | at (-27, -28), 1.83 m clear of a car on P1 |
| Engine release, all 28 moves | ok | ok, every number the same (table below) |
| Farthest claimed block from the square | 240.6 m (ada, dialpad), 196.2 m (tools) | 255.8 m (ada, dialpad), 192.3 m (tools) |
| Longest walk to the square, longest delivery | 347 m, 508 m | 401 m, 476 m |

## Engine release: all 28 moves on D3

The second engine (E2) waits in the loco shed. It is turned on the turntable to face out, takes the stock out engine first, and the arriving engine (E1) runs to the shed. Every other track holds a standing train in each case. "vs D2" compares each number with D2's.

**P1** (E2 0 reversals, E1 0)

| # | Engine | Move | m | Off track | Body gap m | Nearest standing m | Shed wall m | vs D2 |
|---|---|---|---|---|---|---|---|---|
| 1 | E2 | out of the shed, tender first, down the siding and south on P1 to the stock; couples | 110 | 0 | 0.1 | 5.38 | 1 | same |
| 2 | E2 | and the stock leave P1, engine first | 575 | 0 | 0.14 | 5 | - | same |
| 3 | E1 | north, tender first, from P1 into the siding and the shed | 149 | 0 | 0.1 | 5 | 1.03 | same |

**P2** (E2 1 reversals, E1 2)

| # | Engine | Move | m | Off track | Body gap m | Nearest standing m | Shed wall m | vs D2 |
|---|---|---|---|---|---|---|---|---|
| 4 | E2 | out of the shed, tender first, down the siding onto P1, stops wholly south of the siding points | 101.5 | 0 | 0.1 | 8.53 | 1 | same |
| 5 | E2 | north on P1, engine first, through the throat onto P2's line past the P1 points | 175 | 0 | - | 8.47 | - | same |
| 6 | E2 | south, tender first, onto P2; couples | 183 | 0 | 0.19 | 1.88 | - | same |
| 7 | E2 | and the stock leave P2, engine first | 574.5 | 0 | 0.25 | 1.5 | - | same |
| 8 | E1 | north out of P2, tender first, past the P1 points | 222 | 0 | 0.19 | 1.5 | - | same |
| 9 | E1 | south onto P1, engine first, wholly south of the siding points | 175 | 0 | - | 8.5 | - | same |
| 10 | E1 | north, tender first, into the siding and the shed | 101.5 | 0 | 0.1 | 8.5 | 1.03 | same |

**P3** (E2 1 reversals, E1 2)

| # | Engine | Move | m | Off track | Body gap m | Nearest standing m | Shed wall m | vs D2 |
|---|---|---|---|---|---|---|---|---|
| 11 | E2 | out of the shed, tender first, down the siding onto P1, stops wholly south of the siding points | 101.5 | 0 | 0.1 | 8.53 | 1 | same |
| 12 | E2 | north on P1, engine first, through the throat onto P2's line past the P1 points | 175 | 0 | - | 8.47 | - | same |
| 13 | E2 | south, tender first, onto P3; couples | 183.5 | 0 | 0.1 | 1.88 | - | same |
| 14 | E2 | and the stock leave P3, engine first | 575 | 0 | 0.14 | 1.5 | - | same |
| 15 | E1 | north out of P3, tender first, past the P1 points | 222.5 | 0 | 0.1 | 1.5 | - | same |
| 16 | E1 | south onto P1, engine first, wholly south of the siding points | 175 | 0 | - | 8.5 | - | same |
| 17 | E1 | north, tender first, into the siding and the shed | 101.5 | 0 | 0.1 | 8.5 | 1.03 | same |

**G** (E2 3 reversals, E1 4)

| # | Engine | Move | m | Off track | Body gap m | Nearest standing m | Shed wall m | vs D2 |
|---|---|---|---|---|---|---|---|---|
| 18 | E2 | out of the shed, tender first, down the siding onto P1, stops wholly south of the siding points | 101.5 | 0 | 0.1 | 8.53 | 1 | same |
| 19 | E2 | north on P1, engine first, through the throat onto P2's line past the P1 points | 175 | 0 | - | 8.47 | - | same |
| 20 | E2 | south, tender first, through the crossover onto P3, stops wholly south of its points | 82 | 0 | 0.1 | 101.53 | - | same |
| 21 | E2 | north on P3's line, engine first, past the goods road points | 81.5 | 0 | - | 101.47 | - | same |
| 22 | E2 | south into G, tender first; couples | 173.5 | 0 | 0.1 | 11.38 | - | same |
| 23 | E2 | and the stock leave G, engine first | 659 | 0 | 0.11 | 5 | - | same |
| 24 | E1 | north out of G, tender first, past the goods road points | 212.5 | 0 | 0.1 | 5 | - | same |
| 25 | E1 | south on P3's line, engine first, wholly south of the crossover points | 81.5 | 0 | - | 101.5 | - | same |
| 26 | E1 | north through the crossover, tender first, past the P1 points | 82 | 0 | 0.1 | 101.5 | - | same |
| 27 | E1 | south onto P1, engine first, wholly south of the siding points | 175 | 0 | - | 8.5 | - | same |
| 28 | E1 | north, tender first, into the siding and the shed | 101.5 | 0 | 0.1 | 8.5 | 1.03 | same |

m is how far the train moves along its route. The moves that leave the station run to the end of the route, past the map edge, so they are long.

## Streets and access

- **Streets come first:** they are generated before any block, and a block is accepted only if both street faces walk to the square and take deliveries from the goods shed without using the forecourt.
- **Main Street:** z 168, 12 m, from the south line (x -146) to the river (x 75.5). It ends dry with a turnaround at both ends.
- **Cross streets and side streets:** they run north of Main Street on the block lattice. The station corridor cuts every cross street, so each half of town has its own grid. The halves join only on Main Street.
- **Goods lane:** from x -31 to x 13 on Main Street's south side (6 m, curbed off, z 177). Freight comes from the goods shed's door (east of G), down the east side street to Main Street, along the goods lane past the forecourt, and up the west side streets.
- **Result:** 0 lots fail access in all three regions (ada 35 buildings, dialpad 17 placed, tools 14).

## Road bridges (answer 3)

The rule: an east-west street cut only by water, a span of 40 m or less (the wet width plus 3 m of dry bank and the street's half width each side), and the river within 10 degrees of square.

| Street | Where | Wet | Span | Off square | Bridge |
|---|---|---|---|---|---|
| N cross street 4 | x 95, z -18 | 15 m | 31 m | 0 | yes |
| N cross street 5 | x 94, z -64 | 15 m | 32 m | 2.9 | yes |
| N cross street 7 | x 111, z -156 | 4.5 m | 21 m | 0.7 | yes, in the crossing window, 10 m north of the rail bridge |
| Main Street | x 99, z 168 | 20 m | 44 m | 22.6 | no (turnaround) |
| N cross street 1 | x 68, z 120 | 19 m | 44.5 m | 39 | no |
| N cross street 2 | x 60, z 74 | 18 m | 38.5 m | 28.8 | no |
| N cross street 3 | x 94, z 28 | 17 m | 35 m | 19.3 | no |

- **Far bank:** a 4 m lane along the bank at x 110 serves it, and blocks at x 113 to 159 front the bridged cross streets.
- **Held:** two far-bank blocks pass (FN2 and FN5) and are held unused (answer 3). FN3, FN4 and FN6 have no walk to the square.

## Fit

Each effort gets its own block, and claims are permanent. An effort that outgrows its block takes the next one. Far-bank blocks are held.

| Region | Efforts | Buildings | D2 blocks used | D3 blocks used, center's bank | Spare, center's bank | Short |
|---|---|---|---|---|---|---|
| ada | 12 | 35 | 13 of 20 | 13 of 13 | 0 | none |
| dialpad | 14 | 18 | 14 of 20 | 13 of 13 | 0 | `dp-tests`, 1 building (question 1) |
| tools | 10 | 14 | 10 of 20 | 10 of 13 | 3 | none |

- **Blocks lost on the center's bank (17 to 13):**
  - S1:-2 and S1:-1, the whole south row, which is now off the map;
  - the block west of the station on Main Street, which is now the civic square;
  - one on the east column, because the 50 m shift puts a row into the river bend.

  The west half keeps two columns of 5 blocks, and the east column keeps 3.
- **ada:** it fits exactly, so its next new effort crosses the river.
- **If the far bank opened** (measured, not drawn): dialpad 14 of 14, using FN2; ada and tools are unchanged.

## What is not done

- **Nothing is built:** the generator edits (crossing window, moved creek), the station, the sheds, the turntable, the streets and the bridges are drawings and checks only.
- **The f11 run: ran once, failed, not valid.** It ran headless at 17:23Z, starting when the 1-minute load was 9.8. Load climbed to 66 during the run, so the run measured a busy machine, not the scene.
  - **This run:** 64.5% of intervals at or under 16.7 ms (the bar is 99.5%), and 181 over 33 ms. Mean frame 16.2 ms, mean GPU time 16.3 ms.
  - **Saved baseline (after-3):** 100% under 16.7 ms, 0 over 33 ms, mean frame 8.3 ms.
  - **Draw calls:** 424 per frame in the main pass, with no draw change from round 4. Rounds 3 and 4 did not touch the scene: they are drawings and checks only.
  - **The baseline file:** `prototype/check-f11-results.json` is not overwritten. The failed run is kept at `/private/tmp/claude-501/s/876270010760/scratchpad/f11-r4.json`.
  - **Recommended:** run it again when the machine is idle for the whole 70 s, not just at the start.

## Files

- `tools/town-d2.mjs`: adds D3 (`SOUTH_B` 80), `civicFor`, `creekFor` and `goodsLane`.
- `tools/town-plan-2.mjs`: takes `D2` or `D3` (default D3), holds the far bank for D3, measures today's water at the crossing and the window's shape, and draws the goods lane. Output: `town-structure-D3.png` and `town-plan-4-results.json`.
- `tools/town-d3.test.mjs`: five tests, each failing on round 3's parameters and passing on D3. They cover the buffer stops 80 m south, the east crossing in the map, the rail bridge in the window with the creek south of the line, the civic square on the map, and west-lot delivery over the goods lane.
- `tools/fixtures/frontier-river-ne.json`: the frontier sample's water at 1 m for x 40 to 168 and z -186 to -60, sampled from the page, with the river centerline.
- `tools/town-water.mjs`: the window points now carry today's centerline position (output only).
- `asset-dependency-list.md`: item 9 (turntable) added, and item 8 updated.
