# Trunk line and spurs (proposal)

Round 6 item E, from Joshua's item 6: "Rail should leave the map." Nothing here is built. The rail bridge (B2) and the rail approaches (B3) wait for this route.

## TL;DR

**One trunk line crosses each region from the west edge to the east edge. It runs along the seat row's track line, crosses the river once on a straight in the empty east column, and leaves along the next row's track line. Railroad towns on the seat row stop on the trunk. Railroad towns in other rows get a spur.**

- **Route:** the same shape in all three regions, because they share the site layout: 358 m inside the map, curves of 60 m radius, 1.5% steepest grade, one river crossing.
- **River:** the trunk crosses on a 25 m straight. The river's line swings about 22 m south in the empty east column so it meets the trunk square. Without the swing, the crossing would be on a curve, the problem in B2.
- **Edges:** the land rises toward the map edges. The trunk needs a cutting there, up to 15.7 m deep, or the hills open for it as they do for the river.
- **Spurs and stops:** ada-config-agent gets a 143 m spur. The seat, ada-byron, dp-lint and tl-board stand beside the trunk. A camp has no track of its own.
- **Removed:** every buffer stop on a station's open end, the S-curve between the seat and its row neighbor, and the U-shaped loop from the seat to ada-config-agent.

Drawings, from the generated terrain: `trunk-line-ada.png`, `trunk-line-dialpad.png`, `trunk-line-tools.png` (next to this file). The planner is `tools/trunk-plan.mjs`.

## What I need from you

1. **Route:** approve the route below: along the seat row's track line, across the river in the empty east column, out along the next row's track line. Recommended: yes.
2. **River swing:** let the river's line swing about 22 m south in the empty east column, so the trunk crosses it square on a straight. Recommended: yes. Without the swing, the track bends over the water, which is what B2 asks to remove.
3. **Stops on the trunk:** railroad towns on the seat row get their depot and platform beside the trunk, with no siding of their own. A siding needs 4.5 m more depth in every site, which puts the default view about 6% farther out. Recommended: yes, stops on the trunk.
4. **Edges:** open the hills at both map edges for the trunk, as the terrain already does for the river, instead of cuttings up to 15.7 m deep. Recommended: yes.
5. **Spur trains:** a train for a spur town enters from the edge whose track runs straight into the spur, and backs out the way it came. Recommended: yes.

## The route

Coordinates are world meters: x runs along the streets (west to east), z runs toward the camera. The seat's site starts at (0, 0).

Each region's sites run from x -112 to 224. The seat row (row 0) has its towns' track line at z 49.2, and the next row toward the camera (row 1) has its track line at z 111.2. The river's line runs between them at z 57.8 to 58.7. The east column (x 168 to 224) is the empty ring of open country in every region, so the crossing fits there without touching a lot.

| | ada | dialpad | tools |
| --- | --- | --- | --- |
| Waypoints (x, z) | (-112, 49.2) west edge; (110, 49.2) curve start; (156, 70.6) curve end; (172, 89.8) curve start; (218, 111.2) curve end; (224, 111.2) east edge | same | same |
| Length inside the map | 358 m | 358 m | 358 m |
| Steepest grade (formation) | 1.5% | 1.5% | 1.5% |
| Natural ground, steepest over 20 m | 28.8% (the east edge hill) | 29.2% | 31.8% |
| Cutting without opening the hill | 13.7 m at the east edge | 12.3 m | 15.7 m |
| Highest fill | 2.4 m | 1.5 m | 1.1 m |
| Smallest curve radius | 60 m (today's rail: 22 m) | 60 m | 60 m |
| River crossing | (164, 80.2), on a 25 m straight: 12.5 m of straight on each side of the river's center. The river's line swings 22.4 m south to reach it. | (164, 80.2); swing 21.7 m | (164, 80.2); swing 21.5 m |
| Angle to the river | square: the river turns to meet the trunk at right angles, as it does for roads now | square | square |
| Nearest lot or cabin | 12.8 m (ada-mcp's cabin) | 11.4 m (dp-casing) | 13.2 m (tl-character) |
| Towns it passes on row 0 | ada-byron-review (camp), the seat (city), ada-byron (city), then the front of ada-mcp (homestead) as it curves | dp-combobox (homestead), the seat, dp-lint (railroad town), dp-casing (homestead) | tl-character (cabin), the seat, tl-board (railroad town), tl-plugins (cabin) |
| Spurs today | ada-config-agent (row 1) | none | none |

How it was measured: the planner samples the generated ground every meter along the route. It bridges the water, smooths the profile over 40 m and holds the grade to 1.5% in both directions. The cutting and fill are the gaps between that formation and the ground. The curves are two 50-degree arcs of 60 m radius with the 25 m straight between them.

Why the seat row: four of the five railroad towns are on it (the seat in every region, ada-byron, dp-lint, tl-board). Their depots already face the river gap, so the trunk takes over their station track and they need no spur.

Why it cannot cross straight without the swing: the seat row's track line is 9.4 m from the river's line. A train leaving it needs a curve of under 5 m radius to be straight before the water. The river in the empty east column has open country on both sides, so it can bend to the trunk.

## Spurs and stations

- **A town on the trunk (row 0) at the railroad-town stage:** the depot and the 18 m platform stand beside the trunk, where they stand today. The platform window rule is unchanged: the window nearest the plat's middle, clear of every switch. Trains stop on the main line. No switch and no buffer stop.
- **A town in another row at the railroad-town stage:** it gets a spur.
  - The switch is on a straight of the trunk.
  - The spur curves at 22 m radius or more into the town's own track line. On row 1 east of the crossing it runs straight along row 1's track line, and the trunk takes the curve.
  - The platform and depot are placed on the spur as today.
  - A buffer stop goes at the spur's far end.
- **ada-config-agent:** the switch is at x 219, z 111.2. Trains from the east edge go straight on into the spur, and the trunk curves away north. The spur runs 143 m west along z 111.2 to the platform (x 76 to 94) and ends at a buffer stop at x 74. On the way it passes the front of ada-adacli's cabin.
- **A spur on row -1 (none today):** a switch on the trunk west of the town's column. The spur climbs the corridor between two row-0 towns, crossing row 0's streets at plank crossings (B4), and curves into row -1's track line.
- **Below the railroad-town stage:** no track of its own. No spur, switch, platform or depot. A camp on row 0 has the trunk passing in front of it, as scenery. When the town reaches the railroad-town stage, the depot and platform appear beside the trunk (row 0), or the spur is built (other rows).
- **Spurs between towns:** "Track between towns still comes from the pending supports list." A supports pair whose towns are both railroad towns keeps its rail link. The link becomes a spur off the trunk to each town, not a line from depot to depot.
- **Existing depots:** the seat, ada-byron, dp-lint and tl-board keep their depots and platforms. A town's track line can sit up to 1 m off z 49.2 (the plot offset), so its depot moves up to 1 m to stand on the trunk. ada-config-agent keeps its depot on the spur.
- **Removed:**
  - the buffer stops at the open ends of today's station tracks (the trunk runs on);
  - the S-curve between the seat and its row neighbor (the trunk is straight there);
  - the U-shaped line from the seat down the corridor to ada-config-agent (its spur replaces it).

## Trains and events

- **A train arrival (a PR merged in a railroad town):** the train enters at a map edge on the trunk and runs to the town's platform. It stops for about 6 s.
  - **Row 0 town:** the train enters from the west edge, stops at the platform and goes on to leave by the east edge.
  - **Spur town:** the train enters from the edge whose track runs straight into the spur (the east edge for ada-config-agent). It takes the spur, stops at the platform, backs out onto the trunk and leaves by the edge it came from.
- **A message between two railroad towns:** the train runs from depot to depot along the spurs and the trunk, reversing at a switch where it must. Today's rule that a train runs depot to depot still holds.
- **Event limits:** the approved limits (one train per town per 90 s, 4 vehicles per region, a blocked vehicle is dropped) count trunk trains like any other. A train only passing a town (a row 0 camp, say) is not an event for that town.
- **Never ambient:** no train runs on the trunk without a board event. The trunk is always drawn, and empty while no event runs.

## Changes to the check-3d rail part

- **Trunk:** each region has exactly one trunk line. Both of its ends lie on the map edge, within 1 m of the bounds.
- **River:** the trunk crosses the river exactly once.
  - The track is straight from 10 m before the water to 10 m after it.
  - The river is within 2 degrees of square to it there.
  - A real bridge stands at the crossing (B2's assertions: abutments at both banks, evenly spaced supports).
- **Curves and grade:** every curve is 60 m radius or more on the trunk and 22 m or more on a spur. The grade is 1.5% or less on the trunk and 2% on a spur.
- **Buffer stops:** only at the ends of spurs and sidings. None on the trunk.
- **Depots:** every railroad town has a depot whose run reaches a map edge along the trunk. A town below the railroad-town stage has no rail within its plat except the trunk passing on row 0.
- **No joining loops:** no line has both ends at depots.
- **Kept:** the station track is flat (0.06 m or less), the bed cross slope is 3% or less, and the rail colors are unchanged.

## Not covered

- The trunk's grade into the hills beyond the map edge: the map ends there.
- Night lighting along the trunk: none planned.
- More than one river crossing: the route crosses the river once. It never meets the creek, which runs on the far side of row -1.
