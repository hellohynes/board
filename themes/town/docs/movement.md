# Movement design

**TL;DR: Every figure and vehicle stands for a board fact: agents walk the boardwalks to the lot of the effort they work on, wagons carry merged PRs as crates, trains bring workers and mail, and a scheduled train marks each board refresh. Movers follow one-way lanes built from the plat and reserve half-tile cells before stepping, so they queue instead of overlapping. Draw order uses a true isometric "behind" test, not u + v.**

## What I need from you

1. **M1. No ambient people.** Recommended: every person and vehicle is a board fact; with no runs and no messages, the streets are empty. Only the engine's ambient motion from the style guide runs without a fact (water shimmer, tree sway, flag flutter), plus smoke where a fact lights a fire. Alternative: a few townsfolk for life, which would break "every visual maps to a board fact".
2. **M2. What the scheduled train means.** Recommended: one scheduled train per completed board refresh, at most one every 90s. It carries one crate per PR merged since the previous train; with nothing to deliver it runs through without stopping. That makes "the train came and went empty" mean "the board checked, nothing new".
3. **M3. Which deliveries bring a mail train.** Recommended: an inbox record delivered to any agent in this town (your answers and comments to the chief, and agent-to-agent messages), coalesced to one mail train per 20s. Workers ride the same trains. In a camp (no rail) a rider comes down the mine road instead.

## Movers and their facts

| Mover | Fact | Route |
| --- | --- | --- |
| Chief | Chief registration for the town's login | Lives at the town hall door. Walks to an effort's lot when the chief posts a reply on one of its cards, waits 6s, walks back. |
| Lead | Lead registration for an effort's stream | Stands at its effort's lot entrance. Walks to the telegraph office and back when its effort enters needs you. Registered with no effort: sits on a park bench. |
| Worker | A run with status running | Arrives by train (rider-era: on foot from the mine road), walks to its effort's lot, works at a work spot. Run finished or stopped: walks to the depot and leaves. Failed: same walk, slumped. Blocked: sits on the site (see `choreography.md`). |
| Runner | An inbox record delivered | Carries the message from the telegraph office (or from the mail car) to the receiving agent, then returns. |
| Wagon | PRs merged since the last train | Carries crates from the freight shed (camp: from the mine road) to the effort's lot. |
| Porter | A crate for a residential lot | Carries the crate from the wagon's stop at the cross street to the house, because Back Street has no road. |
| Train | Board refresh (M2); deliveries and worker arrivals (M3) | Along the track from the upper-left edge to the lower-right edge, stopping at the depot or freight shed. |

## Directions

The engine never flips a sprite (decided 2026-12-13). A mover turning onto a new axis switches to that direction's own animation from its manifest. Vehicles and trains have every direction rendered from their 3D models; walkers have every direction drawn, a mirror at most as a repainted draft. Ground shadows come from the unflipped shadow layer or the direction's own shadow animation. Trains run only along the track, so they need u+ and u−; wagons and walkers need all four.

## Units and speeds

- Positions are tiles in 1/16-tile steps. A 1/16-tile step along the street axis is exactly (2, 1) px, so every straight walk draws a clean 2:1 line. The screen position is x = 32(u − v), y = 16(u + v), rounded to whole pixels; the sprite's `pathPointPx` goes there.
- Speeds: walker 1.25 tiles/s (the worker example: 1 tile per 800ms walk cycle, no foot slide), runner and porter 2.5 tiles/s, wagon 2 tiles/s, train 4 tiles/s cruising with 1 tile/s² braking and starting (8 tiles to stop).
- Motion is a function of time since the trip started. Panning, or leaving the tab, never changes where anyone ends up; a trip that ended while the tab was hidden shows its end state on return.

## Lanes

Built from the plat (`tools/plat.mjs`); `v` values are lane centers in tiles.

| Street | Lanes | Who |
| --- | --- | --- |
| Back Street | v 4.6 (u−), v 5.4 (u+) | Walkers |
| Main Street far boardwalk | v 10.35 (u−), v 10.65 (u+) | Walkers |
| Main Street road | v 11.5 (u−), v 12.5 (u+) | Wagons, rider |
| Main Street near boardwalk | v 13.35 (u−), v 13.65 (u+) | Walkers |
| Civic walk | v 18.6 (u−), v 19.4 (u+) | Walkers |
| Platform | v 22.3 (u−), v 22.7 (u+) | Walkers |
| Track | v 23.5, both directions, one train at a time | Trains |
| Cross street after block b (u from s = 16 + 10b to s + 2) | Walkers at u s+0.2 (v+) and s+1.8 (v−); wagons at u s+0.6 (v+) and s+1.4 (v−); from v 4 to v 23 | Walkers, wagons |
| Mine road | Main Street road continued west to u 0 | Wagons, rider, walkers in a camp |

- **Nodes** sit where lanes cross, at every lot entrance (the middle of the lot's street edge, from the plat), at every work spot and at fixed points (town hall door, telegraph door, courthouse steps, depot platform center, freight shed door, park benches).
- **Lot entrances** join both lanes of the walkway in front. Far-side lots enter from their lower-left edge, near-side lots from their upper-right edge, so a figure entering a near-side building disappears behind it, which reads as going in.
- **Work spots**: three per frontage tile, 0.4 tiles in from the lot's viewer-side edge (the foundry's worker stands 0.41 tiles in, measured). Construction sites can be crossed on foot, so near-side workers walk through the site to the visible side. One worker per spot, given out by sorted agent id; more workers than spots draw as one figure with a count badge.
- **Paths**: shortest path over the node graph by travel time, with a 0.5-tile penalty per turn so figures prefer straight runs; ties go to the lower node id. Computed at trip start; recomputed only after 3s blocked.

## Keeping movers apart

1. **One-way lanes.** Every lane carries one direction, so nobody meets head on.
2. **Cell reservations.** Each lane is cut into half-tile cells. A mover holds the cells under its footprint (a walker the cells under its half-tile span, 1 or 2, so two walkers on a lane stay more than 0.5 tiles apart; wagon and team 4; a train the whole track section it covers) and steps into the next cell only after reserving it. If the cell is held, it waits at the edge. Followers therefore queue at walking pace without overlapping.
3. **Crossings.** Where a cross street meets a street, the shared area is one box. A wagon reserves the whole box and its exit cell before entering, so it never stops inside the box. Walkers reserve only the crosswalk cells, which are part of the box, so walkers and wagons take turns. First to reserve goes first; ties go to the lower mover id.
4. **Stops.** A wagon unloading stops in its road lane at the lot's frontage center; the lane behind it queues for the 1.5s unload. The track holds one train; a second waits off screen.
5. **Lot entrances** are two one-way columns 0.4 tiles apart: figures arrive 0.2 tiles left of the entrance middle and leave 0.2 tiles right of it, so nobody meets head on at a lot. A walker joining a lane holds that lane's cells at the join point from 0.35 tiles out, and one leaving holds them until 0.35 tiles clear. A walker crossing a walkway (to its lane on the far side, or to a lot) holds the cells of any lane whose line is within 0.3 tiles, so a figure on that lane waits.
6. **Stuck guard.** A walker blocked for more than 5s may pass through the cell ahead (drawn normally). The prototype counts these and shows the count in its debug panel; the target is zero in the sample.

Measured by `town/checks/lanes.mjs` (sample script, 240 s): 0 shared cells, closest same-lane gap 2.3 tiles, 0 stuck passes. Stress (36 random trips in one town over 120 s, peak 27 movers): 0 shared cells, closest same-lane gap 0.61 tiles, 2 stuck passes; touching figures: 0 at crossings, 13 frames inside one lot (random trips can pick the same work spot; real figures get one each), 12 frames during the 2 stuck passes, 0 anywhere else. Leads stand at work spot 0 in the yard, not at the entrance, because a near-side building would hide a figure standing at its entrance.
7. **Cap.** At most 40 movers drawn per town. Past that, figures at a lot collapse into one figure with a count, and the oldest queued trips start at their end state.

## Trains

- The track runs along v 23.5 from 6 tiles beyond the upper-left edge of the drawn town to 6 tiles beyond the lower-right edge.
- **Scheduled train (M2):** locomotive, then one freight car per 3 crates (up to 3 cars). It brakes to stop with the first freight car door at the freight shed, dwells 4s while crates go onto wagons, then leaves. With no crates it runs through at 4 tiles/s.
- **Mail and passenger train (M3):** locomotive, then a mail car if any message is aboard, then a passenger car if any worker is arriving or leaving. It stops with the passenger door at the platform center, dwells 3s plus 0.5s per figure boarding or getting off, then leaves.
- Event markers from the locomotive's animations drive sound and effects: `whistle` at the first frame of `arrive` (sounded 12 tiles before the stop), `brake`, `stop` (figures may step off), `whistle` and `steam` on `depart`.
- **Camp:** no track. Mail comes with a rider down the mine road to the town hall cross street; workers walk in from the mine road; crates come by wagon from the mine road.

## Draw order

1. Ground layers of every object, then shadow layers of every object, then the sorted pass, then light layers, then badges and labels.
2. In the sorted pass, every object has a ground box: a building its lot, a mover its footprint around the path point, a train car its car footprint, an occluder layer (a fence in front of a lot) a thin strip along the lot's street edge.
3. A is behind B when A.u1 ≤ B.u0 or A.v1 ≤ B.v0: A lies wholly to the upper left or upper right of B. For every pair whose screen rectangles overlap, A draws before B when A is behind B; the order is a topological sort of those pairs, ties broken by (u1 + v1, v1, id).
4. Why not sort by u + v: a building on u 0 to 3, v 5 to 7 and a walker at u 3.5, v 6 in the cross street beside it. By u + v the walker (9.5) draws before the building (10), and the building's right wall, whose base is at y 136 in that column, covers the walker's head over screen rows 129 to 136. The behind test puts the walker in front, because the building ends at u 3 and the walker stands at 3.5.

## Reduced motion

When the system asks for reduced motion: figures appear at their destination when the trip would end, trains show only standing at the platform for their dwell, and one-shot animations show their last frame.
