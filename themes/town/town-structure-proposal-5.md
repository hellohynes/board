# Town structure proposal, round 5: the Denver pattern

## TL;DR

- **What it is:** D3's square lattice stays downtown. In the north-west corner a second grid, turned 45 degrees, fills the land the lattice could not use. They meet along one seam, a 14 m boulevard (Broadway) laid on a downtown cross street. The civic square sits on that seam.
- **Three drawings, same rules as D3:** `town-structure-denver.png` (A, seam on the third cross street), `-b.png` (B, second cross street), `-c.png` (C, the cross street beside the depot). Every block keeps 12 m from track, 8 m from water and 6 m from the map edge. Every one of a block's 12 lots walks to the square and takes a delivery from the goods shed.
- **The yield falls, not rises:** D3 had 13 near-bank blocks (156 lots). A has 12 (144), B 11 (132), C 10 (120). Turned blocks are cut off by the seam and the river side stays as D3 had it, so the turned grid gives back less than the seam costs. What the turned grid buys is the look, not lots.
- **Walks get longer:** the railway has no crossing north of Main Street, so lots east of it walk around by Main Street to a square on the west side. Longest walk to the square: A 638 m, B 608 m, C 558 m (D3: 439 m). Median 274, 261, 272 m (D3: 210 m).
- **Parks:** blocks the seam cuts into wedges become parks, as you said. A has 2 (1,912 m2), B 4 (3,540 m2), C 4 (3,446 m2).
- **Junctions:** the sharpest meeting is 45 degrees where the turned streets reach a downtown street (6 in A, 8 in B and C). No rule covers it and I changed none.
- **Unchanged:** station, rails, sheds, turntable, water, the three road bridges (z -18, -64, -156), far-bank blocks held. The default page and every terrain hash are untouched: this round is tools plus one new engine file, `town/engine/frontier/denver.js`.

## What I need from you

1. **Which option.** Recommended: **A.** It keeps the most blocks (12 of D3's 13), and its near bank alone (144 lots) still covers the worst case of every building a skyscraper (138). B and C cover it only with the far bank open. C puts the square nearest the depot (129 m, A is 180 m) and has the shortest walk, if reaching the square matters more than lots.
2. **A footbridge over the railway north of Main Street?** Answered in round 10: yes, one, on option A at z -64. See the round 10 section.
3. **Seams on the fourth and fifth cross streets (z -18, -64) are not drawn.** Recommended: leave them out. The side street beside the station is cut at the turntable from z -39 to -17, which cuts the turned grid off at z -18, and z -64 leaves room for one turned block.

## Round 10: option A with a footbridge

Joshua chose A and asked for a footbridge over the railway north of Main Street. Drawing: `town-structure-denver-a-bridge.png`. Numbers beside A without it:

| | A | A with the footbridge |
|---|---|---|
| Near-bank blocks / lots | 12 / 144 | 12 / 144 |
| Longest walk to the square | 638 m | **407 m** (D3: 439 m) |
| Median walk | 274 m | 274 m |
| Mean walk | 314 m | 260 m |
| Junctions (sharpest) | 36 (45 degrees) | 36 (45 degrees) |
| Lots failing walk or delivery | 0 | 0 |

- **The rule I chose (a road bridge's rule scaled down):** walk-only deck, 3 m wide (a street is 10) and 5.5 m over the rail. It continues a cross street that the railway cuts, so its span is that cut: 4 m clear of the outer rails each side, 40 m at most (the road bridge's limit). Every track under it crosses within 10 degrees of square. A cut that also meets water, a reserved building or the map edge is out.
- **Positions scanned:** every cross street the railway cuts, five of them. Three fit.

  | Position (cross street z) | Span | Tracks | Off square | Longest walk | Median |
  |---|---|---|---|---|---|
  | **-64 (picked)** | 27 m | 4 | 7.1 deg | 407 m | 274 m |
  | 74 | 39 m | 9 | 6.6 deg | 450 m | 274 m |
  | -156 | 18.5 m | 1 | 0 deg | 638 m | 274 m |
  | 120 (out) | 46 m | 8 | | meets the station head's reserved ground, and is over 40 m | |
  | -110 (out) | 32.5 m | 3 | 22.5 deg | the east line leaves at an angle | |

  z 28 and z -18 have no crossing street to continue: z 28 is the seam, and the turntable and loco shed cut z -18 on the west.
- **The median does not move, and no bridge could move it.** The median lot is a west-side lot, and the bridge only helps the east side's lots (about a third). The mean falls 54 m.
- **Where it goes:** the pick at z -64 is a cross street that is also a road bridge over the river, so the east side gets a way over both the rail and the river on one street.

## The three options

| | D3 | A | B | C |
|---|---|---|---|---|
| Seam (cross street z) | none | 28 | 74 | 120 |
| Near-bank blocks (downtown + turned) | 13 | 12 (9 + 3) | 11 (7 + 4) | 10 (5 + 5) |
| Near-bank lots | 156 | 144 | 132 | 120 |
| Far-bank blocks, held | 2 | 2 | 2 | 2 |
| Park wedges | 0 | 2, 1,912 m2 | 4, 3,540 m2 | 4, 3,446 m2 |
| Square to depot | 49 m | 180 m | 157 m | 129 m |
| Longest walk to the square | 439 m | 638 m | 608 m | 558 m |
| Median walk | 210 m | 274 m | 261 m | 272 m |
| Sharpest junction | 90 | 45 (6 at 45) | 45 (8) | 45 (8) |
| Lots failing walk or delivery | 0 | 0 | 0 | 0 |
| Tightest block to track / water | 12.5 / 10.5 m | 12.5 / 10.5 m | 12.5 / 10.5 m | 12.5 / 10.5 m |

Capacity: today's 37 buildings fit on the near bank in all three. The worst case of 138 (every building a skyscraper) fits on the near bank in A only.

## How it was found

- **Free choices scanned:** seam row (3), turned grid angle (+45 or -45), turned grid offset (36 positions), then the square along the seam (24 positions, on, north or south of the boulevard). A turned grid at -45 won in all three rows.
- **Square position:** it sits against the north side of the boulevard in all three, so downtown blocks stay whole.
- **Port check:** the planner code in `town/engine/frontier/denver.js` run on D3's lattice alone (`--baseline`) gives proposal 4's 13 near-bank and 2 far-bank blocks, same banks, same distance to the square for every slot. That is the guard that the new code did not change D3.
- **Boulevard placement:** its center is 2 m north of the cross street's, so its south edge lines up with the street's and the row of blocks below stays whole.
- **Turned streets** are trimmed to the blocks they serve, so none ends in a stub.
- **Lots** in a turned block are the same two rows of six with a 4 m lane, rotated with the block.

## Not changed, not checked here

- No rule for acute junctions exists. The 45 degree corners are listed in `town-plan-5-results.json` under `junctions.acute` for you to judge.
- The road bridge rule still passes only the same three bridges as D3. Four streets stay unbridged (Main Street and three cross streets), as in D3.
- The turned blocks have no asset yet; they use the same graybox lots rotated.
- The building rule (areas as blocks) and the theme seam come after this drawing is approved.

## Files

- `town-structure-denver.png`, `town-structure-denver-b.png`, `town-structure-denver-c.png`, `town-structure-denver-a-bridge.png`: the drawings.
- `town-plan-5-results.json`: every number above, with each block's corners, lots and clearances, and the streets.
- `tools/town-denver.mjs`: draws and measures (`node tools/town-denver.mjs <dir> [--baseline] [--no-draw] [--scan]`).
- `tools/denver.test.mjs`: runs the real layout against the rules (12 tests).
