# Town structure proposal, round 3: layout D2

**TL;DR: D is approved. D2 is D with the Codex review's fixes (Addendum 11) and Joshua's round 2 answers (Addendum 12), measured on the frontier sample's ground.**

- **Station:** every platform track now runs straight for the full 153 m from its buffer stop (was 53 m). The buffer stops are 30 m further south (z 90). The throat starts at 153 m and ends at 224.5 m.
- **Sheds:** the loco shed and the carriage shed each stand on their own siding, 8 m beside the straight: the loco shed off P1, the carriage shed off G. No track passes through either shed (the round 2 carriage branch cut through the loco shed). A turntable stands behind the loco shed. The loco shed, turntable, carriage shed, goods road and goods shed are all first build.
- **Engine release:** a second engine (E2) from the loco shed takes the stock out of P1, P2, P3 and the goods road, with every other track holding a standing train. The trapped engine (E1) then goes to the shed. All 28 moves stay on track and keep at least 1.5 m from standing trains and 1.0 m from the shed walls. The table is below.
- **Streets:** streets, rear lanes, walks and the freight road are generated before any block is accepted. Every occupied lot in all three regions has a walk to the civic square and a delivery route from the goods shed that stays off the depot forecourt. Main Street ends on dry ground with a turnaround. Three road bridges cross the river.
- **Fit:** 17 blocks on the center's bank (was 14) and 3 across the river. ada uses 13 blocks, dialpad 14, tools 10. Every effort is placed, and every region has room to grow.
- **One conflict between two answers:** with the full 153 m straight, moving the station 30 m south does not reach the river's square stretch. The throat is now so far north that the west and east lines leave the map across the north edge, and there is no rail bridge in the map (question 1).

**This is a proposal. Nothing is built or animated, and the terrain generator is not changed.**

## What I need from you

1. **The 153 m straight and the 30 m move do not combine as hoped.** Joshua moved the station so it "uses the square's current reach" of the river. That worked with the 53 m straight. With 153 m, the east line would need its buffer stops at z 177 or further south to cross that stretch; the map ends at z 186. In D2 as drawn, the west and east lines curve out across the north edge. The east line meets the river past the edge, beyond the frontier sample's river data. Options:
   - **A (drawn):** keep D2. No rail bridge in the map; the river crossing moves to the next map north.
   - **B:** move the station 80 m south (buffer stops at z 140) instead of 30 m. The lines then run straight across the side edges, as in round 2. But the east line crosses the river at z -146, in the bend, so the crossing window from Addendum 11 is needed. The town's south rows are lost to the station.
   - **C:** turn the station so its tracks run east toward the river. The 153 m straight and a square crossing then both fit. This is a new layout and needs its own round.

   **Recommended: A.**
2. **Engines run tender first on alternate trips unless a turntable turns them.** With no loop or wye, an engine always faces the way it arrived. Recommended: the turntable behind the loco shed, drawn now (12 m, 1.8 m clear of a car on P1), and an asset request for it.
3. **Road bridges.** Recommended: build the three bridges that pass the rule (river within 10 degrees of square, span 40 m or less). They are 31 to 32.5 m long. Hold the far-bank blocks until a region fills the center's bank.

## What changed since round 2

| | Round 2 (D) | Round 3 (D2) | Why |
|---|---|---|---|
| Straight from the buffer stops | 53 m | 153 m | Addendum 12 answer 2 |
| Buffer stops | z 60 | z 90 | Answer 3 |
| Throat | 55 to 126.5 m from the buffer stops | 153 to 224.5 m | follows the straight |
| Crossover | P2 end to P3 | P3 (at 153 m) to P2 (at 196.5 m), points facing the buffer stops on P2 | Review L1: an engine coming south reaches every platform track |
| Loco shed | Siding off P1 at 47 m, 4.5 m west | Siding off P1 at 60 m, 8 m west, shed 26 m. Turntable behind the shed | Review L1. The siding points now sit 18 m beyond a standing train's tail (was 5 m) |
| Carriage shed | Off the loco siding, through the loco shed | Siding off G at 60 m, 8 m east | Review L1 |
| Sheds and goods | Loco shed first build, the rest later | All first build | Answer 5 |
| West and east lines | Straight across the west and east edges at z -137 and z -128 | Curve out across the north edge at x -29 and x 20 | Follows the straight (question 1) |
| South line | Down the west edge from z -75 | Leaves across the north edge and comes back in at (-156, -186), then down the west edge | Same |
| East rail bridge | In the map at z -127: 16.5 m wet, 35 degrees off square | Not in the map | Same |
| Today's creek | Crossed the north line | Moved: joins the river from the east bank at z -131; no line crosses water in the map | Joshua's creek answer, modeled |
| Main Street | x -146 to 74, across the river with no bridge | x -146 to 45, ends dry with a turnaround | Review L2 |
| Streets | Main Street only | Side and cross streets, rear lanes, a freight road, square walks, three road bridges, a far-bank lane | Review L2, answer 4 |
| Block checks | 2 m distance grid, water probed along the axes only | Exact rectangle-to-track and rectangle-to-water distances | Review L4 |
| Block claims | Recomputed each run | Permanent per effort; expand into the next block | Review L3, "blocks can expand" |
| Blocks that pass every rule | 14, center's bank only | 17 near, 3 far | All of the above |

No rule was relaxed. Every rule number is unchanged: frog 1:8, 60 m curves, 12 m from track to block, 8 m from water to block, 6 m from the edge, 46 x 36 m blocks with 12 lots.

New rules, stated here because they are new:
- **Streets:** 3 m from water, 4 m from track, no level crossings.
- **Road bridges:** the river within 10 degrees of square, a span of 40 m or less.
- **Turntable:** 12 m.
- **Far-bank lane:** 4 m.

## Re-measured after the move (answer 3)

| Clearance | Round 2 | Round 3 |
|---|---|---|
| Train sweeps, every route in and out | 0 off track, worst body gap 0.11 m | 0 off track, worst body gap 0.11 m, overhang 0.06 m (13 sweeps) |
| Moving train beside a standing one | P1 and P2 5 m, P2 and P3 1.5 m, P3 and G 5 m | the same |
| Train to platform edge | 1 m | 1 m |
| Water on any line in the map | east line 16.5 m wet; north line on today's creek | none; no water within 3 m of any line |
| Formation held to 1.5% | trunk only | every line in the map. Worst cut 14.4 m (south line, west edge), worst fill 5.9 m |
| Farthest claimed block from the center | 181 m | 240.6 m (ada, dialpad); 196.2 m (tools) |
| Longest walk to the square, longest delivery | not measured | 347 m and 508 m |

The move and the long straight push the town's blocks north beside the station. That is why the farthest block is 60 m further out.

## Engine release (answer 6, review L1)

**How it works:**
- A train arrives head first and stops 3 m short of the buffer stop. Its engine, E1, is trapped there.
- E2 waits in the loco shed, turned on the turntable to face out. It leaves tender first and couples its tender to the train's far end. It then leaves with the train, engine first.
- E1 then runs to the shed, and the turntable turns it to face out, ready to be the next E2.

**The test conditions:** every other track holds a standing 39 m train, and each move is swept car by car.

**Positions on P1** (in meters from the buffer stop):
- The standing stock's tail is at 42 m.
- The loco siding's points are at 60 m, which leaves 18 m for an engine waiting south of them. The round 2 points were at 47 m, which left 5 m, less than the 6.2 m engine.
- The siding's fouling point is 32 m past its points.

**Reversals:**
- **P1:** E2 and E1 need none.
- **P2 and P3:** E2 reverses once and E1 twice, beyond P1's points on P2's line.
- **The goods road:** E2 reverses three times and E1 four, using P3 and P3's line past the goods road points.

**P1** (E2 0 reversals, E1 0)

| Engine | Move | m | Off track | Body gap m | Nearest standing m | Shed wall m |
|---|---|---|---|---|---|---|
| E2 | out of the shed, tender first, down the siding and south on P1 to the stock; couples | 110 | 0 | 0.1 | 5.38 | 1 |
| E2 | and the stock leave P1, engine first | 575 | 0 | 0.14 | 5 | - |
| E1 | north, tender first, from P1 into the siding and the shed | 149 | 0 | 0.1 | 5 | 1.03 |

**P2** (E2 1 reversal, E1 2)

| Engine | Move | m | Off track | Body gap m | Nearest standing m | Shed wall m |
|---|---|---|---|---|---|---|
| E2 | out of the shed, tender first, down the siding onto P1, stops wholly south of the siding points | 101.5 | 0 | 0.1 | 8.53 | 1 |
| E2 | north on P1, engine first, through the throat onto P2's line past the P1 points | 175 | 0 | - | 8.47 | - |
| E2 | south, tender first, onto P2; couples | 183 | 0 | 0.19 | 1.88 | - |
| E2 | and the stock leave P2, engine first | 574.5 | 0 | 0.25 | 1.5 | - |
| E1 | north out of P2, tender first, past the P1 points | 222 | 0 | 0.19 | 1.5 | - |
| E1 | south onto P1, engine first, wholly south of the siding points | 175 | 0 | - | 8.5 | - |
| E1 | north, tender first, into the siding and the shed | 101.5 | 0 | 0.1 | 8.5 | 1.03 |

**P3** (E2 1 reversal, E1 2)

| Engine | Move | m | Off track | Body gap m | Nearest standing m | Shed wall m |
|---|---|---|---|---|---|---|
| E2 | out of the shed, tender first, down the siding onto P1, stops wholly south of the siding points | 101.5 | 0 | 0.1 | 8.53 | 1 |
| E2 | north on P1, engine first, through the throat onto P2's line past the P1 points | 175 | 0 | - | 8.47 | - |
| E2 | south, tender first, onto P3; couples | 183.5 | 0 | 0.1 | 1.88 | - |
| E2 | and the stock leave P3, engine first | 575 | 0 | 0.14 | 1.5 | - |
| E1 | north out of P3, tender first, past the P1 points | 222.5 | 0 | 0.1 | 1.5 | - |
| E1 | south onto P1, engine first, wholly south of the siding points | 175 | 0 | - | 8.5 | - |
| E1 | north, tender first, into the siding and the shed | 101.5 | 0 | 0.1 | 8.5 | 1.03 |

**G** (E2 3 reversals, E1 4)

| Engine | Move | m | Off track | Body gap m | Nearest standing m | Shed wall m |
|---|---|---|---|---|---|---|
| E2 | out of the shed, tender first, down the siding onto P1, stops wholly south of the siding points | 101.5 | 0 | 0.1 | 8.53 | 1 |
| E2 | north on P1, engine first, through the throat onto P2's line past the P1 points | 175 | 0 | - | 8.47 | - |
| E2 | south, tender first, through the crossover onto P3, stops wholly south of its points | 82 | 0 | 0.1 | 101.53 | - |
| E2 | north on P3's line, engine first, past the goods road points | 81.5 | 0 | - | 101.47 | - |
| E2 | south into G, tender first; couples | 173.5 | 0 | 0.1 | 11.38 | - |
| E2 | and the stock leave G, engine first | 659 | 0 | 0.11 | 5 | - |
| E1 | north out of G, tender first, past the goods road points | 212.5 | 0 | 0.1 | 5 | - |
| E1 | south on P3's line, engine first, wholly south of the crossover points | 81.5 | 0 | - | 101.5 | - |
| E1 | north through the crossover, tender first, past the P1 points | 82 | 0 | 0.1 | 101.5 | - |
| E1 | south onto P1, engine first, wholly south of the siding points | 175 | 0 | - | 8.5 | - |
| E1 | north, tender first, into the siding and the shed | 101.5 | 0 | 0.1 | 8.5 | 1.03 |

## Streets and access (review L2)

- **Order of work:** streets are generated first, then blocks.
  - **Lattice:** Main Street (12 m), side and cross streets (10 m) on the block lattice, clipped where a street would come within 3 m of water or 4 m of a track, or enter reserved ground.
  - **Lanes, walks, freight:** a rear lane (4 m) through every block. Walks from the civic square to its four streets. A freight road from the goods shed's door to the side street east of the station.
  - **Graph:** routes split only at real junctions.
- **Main Street:** it ends at x 45, about 12 m short of the river, with a turnaround. At z 118 the river is 20 m wet and runs 35 degrees off square, so a bridge there would need a 46 m span and fails the road bridge rule. Recommended: the turnaround.
- **Forecourt:** the depot's frontage on Main Street (x -27 to 9) is the forecourt. Deliveries may not use it; walkers may.
- **Access:** every block was accepted only once both its street faces had a walk to the square and a delivery route. After the claims, every occupied lot in all three regions was checked again: 0 fail.
- **Turnarounds:** 36 street ends stop inside the map (at a track, the station or the water) and each gets one. Streets that stop at the map edge run on into the next map.
- **Failing case:** a disconnected street loop fails both the walk and the delivery test (`tools/town-streets.test.mjs`).

## Across the river (answer 4)

**Road bridges.** Each east-west street that meets the river was measured on the water itself:

| Street | Where | Wet | Span | Off square | Bridge |
|---|---|---|---|---|---|
| N cross street 2 | x 95, z 24 | 15 m | 32.5 m | 5.7° | yes |
| N cross street 3 | x 94, z -22 | 14 m | 31 m | 2.9° | yes |
| N cross street 4 | x 94, z -68 | 14 m | 32 m | 5.7° | yes |
| Main Street | x 66, z 118 | 20 m | 46 m | 35.3° | no (turnaround) |
| N cross street 1 | x 62, z 70 | 18 m | 38 m | 28.8° | no |
| N cross street 5 | x 96, z -114 | 15 m | 34.5 m | 19.3° | no |
| N cross street 6 | x 107, z -160 | 18 m | 39 m | 31° | no |
| S cross street 1 | x 98, z 166 | 24 m | 43 m | 25.3° | no |

**The far bank** is 64.5 m wide (bank at x 103.5 to the edge at x 168):
- **Layout:** a 10 m street plus a 46 m block needs 65 m, so the bank gets a 4 m service lane at x 109. The blocks (x 112 to 158) front the bridged cross streets.
- **Blocks:** three pass every rule (FN2, FN3, FN4: 173, 202 and 237 m from the center). Two more (FN1, FN5) fail access, because their outer street has no bridge.
- **Access:** a far-bank lot walks to the square and takes deliveries over the bridges; the check passes for all three blocks.

## Fit with expandable blocks (review L3, "blocks can expand")

**How claims work:**
- Each effort claims a block once and keeps it, whether the effort is open, closed or reopened.
- Its buildings (the effort and all its descendants) fill lots in age order.
- When a block is full, the effort takes the next adjacent free block as part 2 and fills only the lots it needs. The rest of part 2 stays reserved for its growth.
- New efforts take the nearest free block on the center's bank first, and the far bank only when the center's bank is full.
- A shortage is listed by building ID; nothing is dropped silently.

| Region | Efforts | Buildings | Round 2 | Round 3 blocks used | Spare, center's bank | Spare, far bank |
|---|---|---|---|---|---|---|
| ada | 12 | 35 | 13 of 14 | 13 of 20 | 4 | 3 |
| dialpad | 14 | 18 | 14 of 14 | 14 of 20 | 3 | 3 |
| tools | 10 | 14 | 10 of 14 | 10 of 20 | 7 | 3 |

**What expandable blocks change:**
- **ada's byron:** 18 buildings take 12 lots in S1:-1 and 6 in N1:-1, across Main Street, with 6 lots held for growth. In round 2 this effort took two whole blocks.
- **Block counts:** unchanged here, because no other effort has more than 12 buildings.
- **Room left:** dialpad's 15th, 16th and 17th efforts now fit on the center's bank. The far bank adds 3 more blocks.
- **Lots:** ada uses 35 of the 156 lots its claims hold; the other 121 are reserved for growth inside its own blocks.

## What is not done

- **L5:** shared track is still emitted per route in 0.5 m steps, so the crossover offset comes out at 4.528 m, not 4.5 m. Not in the five changes taken.
- **The f11 run:** see `report-town-checks.md`; it needs a calm machine.
- **Nothing is built:** the generator, the sheds, the turntable, the bridges and the engine moves are drawings and checks only.

## Files

- **Drawing:** `town-structure-D2.png`. 336 x 372 m site, 1 px = 0.42 m, north up, ada's efforts shown. Inset: the station straight, the sheds and the throat at 3x.
- **Results:** `town-plan-3-results.json`.
- **Code:**
  - `tools/town-plan-2.mjs` and `tools/town-d2.mjs` (the parameters)
  - `tools/terminal-geom.mjs`, `tools/terminal-release.mjs`
  - `tools/town-streets.mjs`, `tools/town-water.mjs`, `tools/town-claims.mjs`
- **Tests** (each fails on round 2 or on a broken copy, and passes now):
  - `tools/terminal-geom.test.mjs` (4)
  - `tools/town-streets.test.mjs` (5)
  - `tools/town-water.test.mjs` (5)
  - `tools/town-claims.test.mjs` (14)
- **Run:** `node tools/town-plan-2.mjs 4192 .` against a local `serve-town.mjs`.
