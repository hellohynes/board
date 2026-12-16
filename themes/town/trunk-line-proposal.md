# Trunk line (proposal, revision 2: option A)

Round 6 item E, revised per Addendum 5 and f4 ("redraw Option A: show off-map connections, the river's new exit, and the straight distance from each bank to the nearest curve. Trains stay continuous beyond the visible edge until the last car clears."). Nothing here is built. The rail bridge (B2) and the rail approaches wait for this route.

## TL;DR

**The trunk runs dead straight along row 0's track line from edge to edge in all three regions, with no curve and no switch inside any map. The river turns in the empty east column, crosses under it once, square, 5 m wide and centered, and leaves by the east edge north of the trunk. The one branch town today (ada-config-agent) gets a straight branch along its own row that joins the trunk beyond the east edge, on 90 m curves, with its turnout on straight track.**

- **Curves:** none inside a region. The only curves are the branch's, beyond the map, at 90 m (Addendum 5: "90 m preferred where it fits"; it fits).
- **Bridge:** wet span 5.0 m, centered (0.00 m off), square (0 degrees). From the west bank there is no curve before the west edge, 306 to 314 m away. From the east bank: 202 m to ada's junction; no curve at all in dialpad and tools.
- **Turnout:** on the trunk's straight, 182 m past ada's east edge. The trunk is straight from 50 m west of the map to past the junction.
- **Whole train:** the 39 m train ran from wholly past the west edge to wholly past the east edge (388 positions), and into ada's branch and back out until it stood wholly on the trunk again (361 positions each way). 0 positions off track, neighbors' bodies never touch, nearest building 9.7 m.
- **22 m spur minimum:** fails the whole-train test. At 22 m the inside corners of a freight car and a coach overlap by 0.14 m. The bodies clear from 34.2 m. Option A needs no curve inside a region, so I recommend retiring it.
- **River:** new exit z 8.2 on the east edge (today z 52.5 ada, 48 dialpad, 45.2 tools). It meets no road, branch or the creek.

Why option A and not the S-route: Addendum 5's checks can't all fit the S-route. With 60 m curves the turnout's points end 11 m from the edge, and 75 and 90 m curves don't fit at all. Crossing square on the S needs the river to make a U-bend with about 1 m between its bank and the row 1 cabin pad (ada-adacli, dp-live-data, tl-hc). f4 approved option A, the frontier plan's recommendation, so this revision draws it.

Drawings, on the generated terrain and to scale, off-map track included: `trunk-line-ada.png`, `trunk-line-dialpad.png`, `trunk-line-tools.png` (next to this file). Numbers: `trunk-plan-results.json`. Planner: `tools/trunk-plan.mjs` and `tools/trunk-geom.mjs`.

## What I need from you

1. **Approve the route as drawn:** the straight trunk along row 0's track line, the river's turn and crossing in the east column, branches joining beyond the nearer edge.
   - Recommended: yes.
2. **River exit:** the frontier plan said the river "leaves by the far edge". I drew it leaving by the east edge north of the trunk, at z 8.2.
   - A far-edge exit runs the river 130 m north through the empty east column. It would cross row -1's and row -2's branch lines and meet the creek, so a branch there would need a bridge, and the creek would have to join the river.
   - Recommended: the east edge, as drawn.
3. **Spur minimum:** retire the 22 m spur minimum. Every curve a train runs on is 90 m or more, and under option A those curves are all beyond the map.
   - If a curve inside a region is ever needed, the floor is 40 m: the bodies clear from 34.2 m, and 40 m leaves 0.03 m between them.
   - Recommended: yes.
4. **River width at the bridge:** narrow the river from 5.6 m to 5.0 m over the squared run (6.5 m each side of the crossing), easing back over 14 m. This meets "wet span <= 5 m centered".
   - Recommended: yes.
5. **Today's river near the trunk:** today's river comes within 3 m of the trunk's bed in two or three places per region.
   - The large ones are in the west, where the river crosses the trunk's line: ada x -104 to -82, dialpad x -108 to -84 and -45 to -34, tools x -111 to -106 and -75 to -55 (purple boxes in the drawings).
   - The small ones (0.2 to 0.5 m too close) are at ada x 56 to 62, dialpad x 129 and tools x -15.
   - The generator already measures a river's room to rail lines when it shapes the river, so once the trunk is a rail line these stay south. A new check asserts it (below).
   - Recommended: yes, no hand-placed river there.

Already decided, recorded here: the two road approaches that fail the bridges check (ada spill 0.85 and side 0.59, tools spill 0.60) are fixed with the trunk build, since the same approaches change.

## The route

Coordinates are world meters: x runs west to east, z toward the camera. The seat's site starts at (0, 0). Each region's map runs x -112 to 224. Row 0's track line is z 49.2, and row 1's is z 111.2.

| | ada | dialpad | tools |
| --- | --- | --- | --- |
| Trunk | z 49.2, straight from x -162 (50 m past the west edge) to x 456 (50 m past the junction) | z 49.2, straight from x -162 to x 274 (50 m past the east edge) | same as dialpad |
| Curves inside the map | 0 | 0 | 0 |
| Formation grade (held 1.5%) | 1.5% | 1.5% | 1.5% |
| Natural ground, steepest over 20 m | 25.5% | 26.9% | 25.7% |
| Deepest cut inside / within 30 m of an edge | 1.5 m / 1.4 m | 1.3 m / 1.6 m | 1.4 m / 1.5 m |
| Highest fill | 2.4 m | 1.5 m | 1.2 m |
| Nearest building to the passing train | 10.7 m (ada-mcp's cabin) | 9.7 m (dp-casing's cabin) | 11.7 m (tl-character's cabin) |
| Row-0 stations | seat (platform x 9 to 27), ada-byron (76 to 94) | seat (19 to 37), dp-lint (77 to 95) | seat (19 to 37), tl-board (76 to 94) |
| Branch towns | ada-config-agent (row 1, east edge) | none | none |

The edges: the deepest cut near an edge is 1.6 m, so the trunk needs none of the 12 to 16 m cuttings the S-route did. The hills you approved opening are not needed for it.

**Stations:** every row-0 station stands on the straight. West of each platform the straight runs 121 to 189 m to the west edge and continues past it. East of it, it runs to ada's junction (312 to 379 m) or past the east edge without end. f3's 153 m station corridor (75 m plus 39 m each end) fits around every platform.

**Level crossings on the trunk** (plank crossings, B4), each 81 to 89 degrees to the trunk:

- ada: trails at x -0.5 (two) and 55.2; roads at x 55.6 (two, one corridor) and 111.5.
- dialpad: trails at x 0.8 (two) and 55.7; roads at x -55.5 and 55.6.
- tools: trails at x -0.7 (two) and 55; roads at x 54.4 (two, one corridor) and 111.9.

On ada's branch: one road (ada-config-agent to ada-optimize) at x 111.9, 62.5 degrees.

## Off-map connections and the junction

- **West:** the trunk continues straight off the map. It is drawn and simulated for 50 m.
- **East (dialpad, tools):** the trunk continues straight off the map. Drawn for 50 m.
- **East (ada):** the branch from ada-config-agent runs straight east along z 111.2, 39 m past the edge, so a train crossing the edge is wholly on straight track. It then joins the trunk:
  - two 90 m curves of 46.1 degrees with 8 m of straight between them;
  - the turnout: points at x 406.2 (182 m past the edge), frog at 395.3 and heel at 387.3, with a 1 in 8 frog (7.1 degrees) and the frontier's 8 m straight past the frog. The two tracks are 4.5 m apart at x 373.1;
  - the trunk is straight from x -162 to 456, through the whole turnout. The points face east, so a train from the east diverges into the branch, and a train leaving the branch joins the trunk eastward.

## The bridge and the river

| | ada | dialpad | tools |
| --- | --- | --- | --- |
| Crossing | x 202, square | x 204, square | x 196, square |
| Banks (measured where the bank lines meet the trunk) | x 199.5 and 204.5 | 201.5 and 206.5 | 193.5 and 198.5 |
| Wet span, offset from center | 5.0 m, 0.00 m | 5.0 m, 0.00 m | 5.0 m, 0.00 m |
| West bank to the nearest curve | none; 311.5 m to the west edge, then straight on | none; 313.5 m | none; 305.5 m |
| East bank to the nearest curve | 201.7 m to the junction's turnout | none | none |
| River leaves today's course at | x 136 | x 144 | x 132 |
| Tightest bend of the turned river | 10.9 m radius | 12.2 m | 11.2 m |
| Banks' margin beyond 3 m off the rail bed and 3 m off every pad and lot | 0.7 m | 0.7 m | 0.7 m |
| Exit on the east edge | z 8.2 (today 52.5) | z 8.2 (today 48) | z 8.2 (today 45.2) |
| Roads whose river crossing moves | none | none | none |
| Farthest south the turned river reaches | z 69.7 (ada's branch is at z 111.2) | z 71.2 | z 69.9 |

The turned river: today's course to x 132 to 144, then a bend south of the trunk. It crosses straight and square, 6.5 m each side of the trunk's center, as the generator already squares rivers to roads. Then it bends back east and leaves by the east edge north of the trunk, through row 0's empty east site.

## The whole train

The consist comes from the capability file: road-engine 6.2 m, coal-tender 2.8, freight-car 7.5, passenger-coach 7.5, freight-car 7.5, passenger-coach 7.5 (39 m). Bodies sit on their trucks, and body sizes come from the 2.0.1 models with couplers left out. Positions are 1 m apart.

| Run | Positions | Off track | Worst overhang | Coupler faces out of line | Closest neighbors' bodies | Nearest building |
| --- | --- | --- | --- | --- | --- | --- |
| Row-0 train, from wholly west of the map (rear x -162, head -123) to wholly past the east edge (rear 225, head 264), each region | 388 | 0 | 0.00 m | 0.03 m | 0.26 m apart | 9.7 to 11.7 m |
| ada branch train in: from wholly on the trunk east of the points (head 417, rear 456), through the turnout and both 90 m curves, to the platform (head 74.9) | 361 | 0 | 0.04 m | 0.05 m | 0.16 m apart | 9.8 m (ada-adacli's cabin) |
| ada branch train out: backing from the platform until it stands wholly on the trunk again | 361 | 0 | 0.04 m | 0.05 m | 0.16 m apart | 9.8 m |

A train is continuous beyond the edge until its last car clears: the row-0 run ends with the rear 1 m past the east edge, and the branch run ends with the whole train past the points, 182 m beyond the edge.

### The 22 m spur minimum

The whole train on a single 90-degree curve and on a reverse pair (45 degrees each way, 8 m between):

| Radius | Overhang | Coupler faces out of line | Closest neighbors' bodies |
| --- | --- | --- | --- |
| 22 m | 0.16 m | 0.16 m | **overlap 0.14 m** (freight car and coach) |
| 25 m | 0.14 m | 0.14 m | overlap 0.10 m |
| 30 m | 0.12 m | 0.12 m | overlap 0.04 m |
| 35 m | 0.10 m | 0.10 m | 0.00 m |
| 40 m | 0.09 m | 0.09 m | 0.03 m apart |
| 60 m | 0.06 m | 0.06 m | 0.11 m apart |
| 90 m | 0.04 m | 0.05 m | 0.16 m apart |

The bodies first clear at 34.2 m. 22 m fails.

## Trains and events

- **A train arrival at a row-0 town:** the train enters at the west edge, stops at the platform for about 6 s, and runs on past the east edge until its last car clears.
- **A train arrival at a branch town:** the train comes along the trunk from beyond the nearer edge, takes the junction off the map, and enters along the town's own row. It stops at the platform and backs out the way it came until its last car clears the edge.
- **A message between two railroad towns:** depot to depot along the trunk and branches, reversing at a junction off the map where it must.
- **Limits:** unchanged (one train per town per 90 s, 4 vehicles per region, a blocked vehicle is dropped). The trunk is always drawn, and empty while no event runs.

## Changes to the check-3d rail part

- **Trunk:** one per region, straight, along row 0's track line, both ends past the map edges. No curve and no switch inside the map.
- **Branches:** straight along their own row's track line from the nearer edge. A buffer stop at the far end only. No curve inside the map.
- **Off-map track:** every line that leaves the map runs on for at least a train length and 11 m (50 m), and each junction's turnout lies on straight track.
- **River:** the trunk crosses the river exactly once. The river is square to it (within 2 degrees), the wet span is 5 m or less and centered (within 0.25 m), and a real bridge stands there (B2's assertions).
- **River off the bed:** elsewhere, the river's banks stay 3 m or more outside the trunk's rail bed. This is the check for question 5.
- **Whole train:** the planner's runs repeat in the check: 0 positions off track, neighbors' bodies apart, coupler faces within 0.15 m, no body within 0.3 m of a building.
- **Kept:** the station track is flat (0.06 m or less), the bed cross slope is 3% or less, the rail colors are unchanged.
- **Removed:** the S-route's curve, spur and switch rules.

## Not covered

- The trunk's grade beyond the map: the map ends there.
- A branch from the west edge: no railroad town off row 0 is nearer the west edge today. The planner stops with an error if one appears, so it gets drawn before it is built.
- Night lighting along the trunk.

## How it was measured

- **Inputs:** the planner reads each region's layout and generated terrain from the town page in a hidden headless browser. Train sizes come from the 2.0.1 capability file and models.
- **Ground and formation:** sampled every meter along the trunk. Water is bridged over the crossing's banks plus 4 m, the line is smoothed over 40 m, and the grade is held to 1.5% both ways.
- **River:** today's course comes from the generator, and the turned course is searched for the widest bends that keep the banks clear. Banks are the course offset by the half width (2.5 m over the squared run, easing to 2.8 m). The wet span is the distance between the two bank lines where they meet the trunk.
- **Where this differs from what the build will generate:** the turned river and the narrowing are drawn, not generated, so the generated banks will differ slightly. The build's checks assert the same numbers.
