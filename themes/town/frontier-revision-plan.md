# Frontier town revision: plan (approved 2026-12-14)

Joshua's brief: `~/notes/sessions/2026-12-14/town/frontier-town-revision-brief.md`. Joshua approved all 12 points on 2026-12-14 and changed point 9 (Addendum 6, quoted under "Answers" below). This plan maps the brief against what is built and decided, names the conflicts, lists what the asset agent must deliver, and stages a first sample.

## TL;DR

**Build the section 13 town as a separate sample page next to today's town, in two slices, and keep today's build untouched for comparison. Slice 1 lays out the town in the brief's order: terrain and drainage, then rail, then roads, then lots. It has a diagnostic view and its own checks, and stops for your review. Slice 2 adds the train, telegraph, ground wear, life, wind and night, and delivers the seven review items.**

- **Already there:** about a third of the brief. Seeded and deterministic generation, the camera, freeform rivers and fords, graded lots, flush rail crossings, level road bridges, the forest and the three cue colors are built and checked.
- **Partly there:** the rail planner, the stations, boardwalks, ruts, vegetation and walkers. They exist, but not to the brief's numbers.
- **New:** telegraph lines, real train movement, districts, drainage and wear details, animals, wind, the night rig and a diagnostic view.
- **Biggest conflict, rail scale:** the brief's numbers are real railway numbers. A region is 336 m wide and a town site 56 m.
  - A curve of 150 m radius between two track lines takes 184 m of that width.
  - A station with straight approaches needs 117 to 208 m of straight track, depending on the train.
  - The trunk proposal's 60 m curves and 22 m spurs fail the brief's 90 m and 45 m minimums.
  - Recommended: test the numbers in the sample first. Then revise the trunk as a straight line through the station row, with the river turned to cross it square.
- **Colors:** nothing changes. Vermilion `#fa4b15`, amber `#ffcf05` and turquoise `#12dcce` are already the town's cue colors and the asset pack's.
- **Assets:** the asset agent republished pack 2.0.0 tonight with 90 assets, up from 28. It includes the locomotive and cars, animals, scenery buildings, lanterns and night light slots. Still missing: a rail trestle, telegraph poles, boardwalk modules, wagons as models, and truck points on the rolling stock.
- **Effort (estimates):**
  - Slice 1: about 3 to 4 days and about 40 hidden check runs.
  - Slice 2: about 4 to 6 days and about 40 runs.
- **Frames:** "steady 60 fps" means a frame within 16.7 ms every time. Today's quiet run has p95 16.7 ms and p99 17.5 ms, so about 1 frame in 100 misses. Recommended first: the per-frame budget for dress chunk builds (round 10, question 3), which helps both builds.

## Answers (Addendum 6, 2026-12-14)

All 12 approved; f9 changed. Order: "finish round 7 (embankment banks, frame budget, junction grade) -> frontier slice 1 -> report -> I relay to Joshua for sample review -> then the trunk redraw (Addendum 5 checks plus the f3/f4 items below). No B2 rail bridge or rail approach work before that."

| # | Answer, in Joshua's words | What it changes in this plan |
| --- | --- | --- |
| 1 | "build the sample as a separate page /town/frontier.html in two slices." | None. |
| 2 | "plan in world meters. Keep the existing 2 m regional grid, current plot dimensions and camera distance. Read tileMeters: 3 from each asset manifest for physical footprints. Keep fractional cell positions; round outward only for occupancy reservations." | Footprints stay fractional until occupancy is rasterized. |
| 3 | "39 m train, 75 m station corridor, 39 m straight approach at each end, 153 m total. Switches and curves outside that straight. Prefer curves 150 m or larger, enforce 90 m minimum, grade under 2%. Check the whole moving train including couplers and overhangs." | The train is the delivered six-unit consist (engine, tender, 2 freight cars, 2 coaches), 39 m. The envelope check uses model bounds for overhang. |
| 4 | "hold trunk and B2 until sample review. Afterward redraw Option A: show off-map connections, the river's new exit, and the straight distance from each bank to the nearest curve. Trains stay continuous beyond the visible edge until the last car clears." | Trunk drawings gain those three items. |
| 5 | "sample only, 12 m clear between boardwalk edges; show two passing wagons, pedestrians, hitching rails at current zoom. Regional adoption decided after a matched-camera comparison." | Slice 1 adds a still with two wagons side by side on Main Street. |
| 6 | "keep today's camera distance. Frame Main Street and the depot, nearest effort markers clear of UI. Users pan to the rest. Include a separate overview for layout review." | Step 5 adds `#overview=1`. |
| 7 | "trains and moving vehicles event-driven. Depot delivery is a follow-up within the same merge event and 90 s cooldown; the wagon counts toward the four-vehicle cap while active. Skip blocked deliveries; no duplicates on snapshot replay. Resting horses, walkers, wildlife stay ambient." | Slice 2. |
| 8 | "delivered material values are the starting point; retire the 0.22 design target. Rendered saturation <= 0.35, color-difference checks, effort-to-ambient brightness >= 2x. Only running workers light effort windows. Fixed sparse ambient lighting by building, then by pane. Porch lamps and the three trade signs stay on overnight." | Slice 2. |
| 9 | **Changed:** "record stageAtBuild once when a building first appears; use sample dates to demonstrate it. Use closedAt only if closure is when the building is created, otherwise a long-running effort gets a later era. Preserve the recorded stage across reloads and reopenings." | A building's stage is its town's stage on the day the building first appears (its effort's first lot date in the sample data), stored once. Not the effort's close date. |
| 10 | "new binaries stay out of git. Pin an immutable versioned package and full SHA-256, verify before replacing the active cache, keep the last verified copy for offline use, commit the lock and sync instructions. Package version and schema version are separate." | The pin is package 2.0.1 (t1, 2026-12-14). See "Asset dependencies". |
| 11 | "60 s after warm-up at 2560x1600 with holds, pans and a scripted train arrival. >= 99.5% of frame intervals <= 16.7 ms and none > 33 ms. Report day and night separately: p95, p99, worst frame, missed-frame counts. Label CPU and GPU measurements separately." | Step 11 uses this run. |
| 12 | "Joshua passes the dependency list to the asset agent before slice 2. Draft the additive manifest 2.1.0 schema for separate review. Keep 2.0.0 import working; use a companion capability file for new sockets, wheel data, light slots and wind info meanwhile. Slice 1 proceeds with documented fallbacks." | List: `asset-dependency-list.md`. The 2.1.0 draft is written in slice 1, as `manifest-2.1.0-draft.md`. The asset agent's `asset-capabilities.json` is the companion file. |

## What I asked (answered above)

My recommendation comes first in each item.

1. **Sample scope:** build the section 13 town as a separate page (`/town/frontier.html`) next to today's town. Do slice 1, stop for your review, then slice 2. Today's town and its checks stay as they are.
   - Recommended: yes.
2. **Tile size:** plan the sample in meters. The 3 m tile is the asset contract's unit (`tileMeters: 3`, which the brief repeats). It sizes model footprints: a storefront is 2 tiles, 6 m.
   - Today's 2 m planning grid stays in today's build and goes away only if the sample is approved for the whole world.
   - Nothing you approved in round 9 changes: the plot size in meters and the closer default view stay.
   - Recommended: yes.
3. **Rail numbers in the sample:** use the brief's numbers as written.
   - Train: locomotive plus 4 cars from the delivered stock, 39 m.
   - Station corridor: 75 m, with 39 m of straight approach at each end, 153 m of straight track in all.
   - Curves: 150 m radius or more where they fit, never under 90 m.
   - Grade: under 2%.
   - Recommended: yes.
4. **Trunk line card:** put it on hold, along with the rail bridge (B2) that waits on it.
   - After the sample, I revise the trunk with the brief's numbers: a straight trunk along the station row, with the river turned to cross it square (option A under "Rail geometry" below).
   - Recommended: yes.
5. **Main Street width:** 12 m between boardwalks in the sample. Today it is 6.1 m.
   - Carrying this to the regions makes each site about 6 m deeper. That moves the default view about 10% farther out (estimated) and makes storefronts about 10% narrower on screen.
   - Decide for the regions after you see the sample.
   - Recommended: 12 m in the sample only.
6. **Sample default view:** frame Main Street and the depot at today's camera distance. The station corridor and the districts are reached by panning. A 153 m corridor cannot fit at a distance where storefronts still read.
   - Recommended: yes.
7. **Which brief lines are events:** vehicles and trains run only on board events, as you approved. Walkers, horses at rest, animals and birds stay ambient. The line-by-line list is under "Vehicles" below.
   - One addition: after a train arrival (a PR merged), one freight wagon carries goods from the depot to the merged effort's lot. It falls under the same limits as the train.
   - Recommended: yes.
8. **Night numbers:** use the asset agent's delivered window color and brightness, and keep the measured checks you approved. This drops the 0.22 color-saturation number from the approved plan (details under "Night").
   - Recommended: yes.
9. **Earlier building generations:** a building keeps the look of the stage its town had when it was built (brief section 3). Today every storefront takes the town's current stage.
   - This needs a set-once close date per effort in the snapshot, the closedAt question from the build-3d report.
   - Recommended: yes in the sample, using the sample data's dates.
10. **Models in git:** today's synced models (39 MB) are committed. The sample needs about 62 MB more from the republished pack.
    - Recommended: keep the new models out of git. `tools/sync-models.mjs` fetches them from the pinned zip and checks its sha256.
11. **What "steady 60 fps" means:** at 2560 x 1600 on this laptop, 99.5% of frames within 16.7 ms, and none over 33 ms after load, over a 60 s run that pans and holds.
    - Recommended: yes.
12. **Asset requests:** t1 passes the list under "Asset dependencies" to the asset agent before slice 2. It includes a small additive manifest update (2.1.0) that you would need to approve.
    - Recommended: yes.

## 1. Mapping: the 13 sections against what is built

Rounds are the town's build rounds. Check parts are in `themes/town/prototype/check-3d.mjs`.

| # | Section | Status | What exists (round, check) | What is missing |
| --- | --- | --- | --- | --- |
| 1 | Physical world | Partly built | Meters everywhere; a 2 m planning grid (round 6 A). Camera matches the asset scene on all six numbers (round 5 item 2, `camera`, `plotfit`). Seeded, deterministic generation; terrain cached by version (`terrain-53`); region property tests 5/5. Rail beds, roads, bridges and boardwalks reserve their space (`load`: 0 penetrations). | Drainage: rivers run in the gaps between rows of sites, not from a flow model. The order is reversed: lots are fixed first (the site rule), then routes avoid them. There are no utility corridors. |
| 2 | Railways | Partly built | A rail planner separate from roads (round 5 item 3). Gauge 1.44 m (rails at ±0.72 m). Grade held to 2%. Formation with cuts and embankments (`grading`). 18 m straight platforms with the depot parallel. Switches clear of platforms (round 6 A). Checks: `rail`, `crossings`. | Radius is 22 to 60 m (the brief: 90 m minimum, 150 to 300 m preferred). No easement transitions between straights and curves. No station approaches, sidings, freight or servicing areas. No trestle (B2). The train is one 22 m box: no trucks, couplers or turning wheels. |
| 3 | Town composition | Partly built | Main Street and street 2. Seat institutions on Main Street. Storefront family from a hash, never the same as the left neighbor. Camp, railroad town and city stages (round 5 item 1, `models`). Ambient buildings proposed and approved (end lanes, corners, back row). | Towns sit where the board's site rule puts them, not by geography. No alleys, districts, civic square or industrial yard. Only 5 storefront families. Every storefront takes the town's current stage. |
| 4 | Placement and boardwalks | Partly built | Real footprints and attach points (telegram, work spots). Fronts face the street. Foundations on graded pads (`grading`: building rise 0 m). Boardwalks only over the built frontage, a step at each end (round 5 item 5). Empty lots have stakes and no walk. | Main Street is 6.1 m between boardwalks (the brief: 12 to 15 m). Walks are code-built, not timber modules. No ramps, alley openings or worn paths from doors to the road. No entrance or workstation access check. |
| 5 | Telegraph | New | Telegraph office, desk and runner only. | Poles, crossarms, wires, sag, office bracket, corner poles, clearance. |
| 6 | Roads, wear, drainage | Partly built | Wheel ruts at each lane (`ground.js`), meadow wear near roads and lots, flush plank rail crossings (round 6 B4, `crossings`), roads continuous over bridges (round 6 B1 and B3, `bridges`). | Ruts weighted by real traffic, hoofprints, gravel, mud, puddles, ditches beside boardwalks, worn paths between destinations. |
| 7 | Water, bridges, terrain | Mostly built | Freeform meandering rivers 7 to 33 m wide, ponds, a creek, cut banks and bars, water below land, bands by ground distance (rounds 2 and 3, `world`). Bridges and fords only at real crossings, rivers squared to them (round 5 item 4). Level road decks with graded approaches (round 6). | Islands, coves and tributaries as features. Rocks and reeds by flow, not only depth. A rail trestle with straight approaches (B2). Bank brows (`world.banks` fails, round 6 C). |
| 8 | Vegetation | Mostly built | Forest stands, aspen near water, groves kept off lots, stand trees from the asset models near the camera and baked cards far off, distant ridges and fog (round 2 part 2, `world.trees`). | Saplings, deadwood. Clearance by canopy width rather than trunk position. Sight-line rules. The delivered second and third tree variants. |
| 9 | Ambient activity | Partly built | Townsfolk walk door to door on the walks (round 5 item 6, `walkers`). People at workstations (smith, sweeper, telegraph, depot hand). Horses on the coach. Gait matched to ground speed. Event table approved (not built). | Homes and civic buildings as destinations, horses at hitching rails and troughs, porters, animals, surprises. |
| 10 | Lighting and state | Partly built | Day rig, fitted shadows (round 5 item 5, `shadow`). Cue colors as in the brief (`telegram`, `figures`: 0 ambient objects in a cue color). Grass static. Night plan approved, not built. | Night rig, wind field, time of day, weather. |
| 11 | Asset integration | Partly built | Manifest 2.0.0, validator, `tools/sync-models.mjs`, `docs/asset-agent-requests.md` (13 requests), bridge kit request (t1). | The republished pack (90 assets) is not synced. No capability list kept per asset. |
| 12 | Checks | Partly built | Overlap (`load`), floating props (`load`, `props`), same-kind neighbors (`props`), bridges, crossings, rail grade, deterministic layout (property tests). | Curvature, station straights, train envelope, network continuity, entrances, boardwalk continuity, trees against infrastructure, wire clearance, regeneration byte check. |
| 13 | Review deliverable | New | Hidden headless screenshots and frame runs exist. | The sample town, a recording, a diagnostic view, GPU time. |

## 2. Conflicts with what Joshua already decided

### Tile size

- **The brief:** "One tile equals 3 meters."
- **Round 9 answer, built in round 6 A:** "Real storefronts still read small at the default view, so switch to the 2 m tile as agreed in round 3. The plot shrinks, the default view moves closer, and the whole plot still fits."
- **What actually differs:** the asset contract already uses 3 m tiles (`MODEL_TILE_M = 3` in `region.js`). The town plans on a 2 m grid, but every size it draws is in meters: 6 m lots, a 56 x 62 m site.
  - What round 9 changed was the plot's size in meters (72 x 72 m down to 56 x 62 m) and so the camera distance. The grid unit made no visible difference.
- **Recommendation:** plan the sample in meters, using 3 m tiles only for model footprints (question 2). Moving today's build onto a 3 m grid would change nothing visible, so it is not worth the risk.

### Rail geometry

- **The brief:** mainline radius 150 to 300 m preferred and 90 m minimum. Sidings 45 to 75 m. Grade under 2%. Gauge 1.44 m. A straight station corridor of 75 to 100 m, with one train length of straight approach beyond each end of the platform. Switches and curves beyond the approaches. "If the generated region is too small for a plausible curve, extend the railway beyond the visible region, relocate the corridor or choose a different alignment."
- **Earlier decision (item 6):** "one main line crosses the region edge to edge and exits the map at both ends, like the river." The trunk should "cross the river once, straight, and favor gentle grades."
- **Trunk proposal (on the board, not answered):** 60 m curves and 22 m spurs.
- **What already matches:**
  - Gauge 1.44 m is built.
  - The trunk's 1.5% steepest grade is under 2%.
  - One square crossing on a straight is what the brief asks for.

**Can a region hold the numbers?** Regions are 336 m wide (x -112 to 224) and 372 m deep (ada, dialpad) or 310 m (tools). Sites are 56 x 62 m. In the trunk route, the trunk moves 62 m sideways from the seat row's track line to row 1's, with a 25 m straight over the river in between:

| Curve radius | Turn of each curve | Width the move takes | Straight left for stations (of 336 m) |
| --- | --- | --- | --- |
| 60 m (the proposal) | 50° | 108 m | 228 m |
| 90 m (the brief's minimum) | 42° | 138 m | 198 m |
| 150 m (the brief's preferred low end) | 33° | 184 m | 152 m |
| 300 m (the preferred high end) | 24° | 267 m | 69 m |

Straight track a station needs: the platform plus one train length each side. Cars from the delivered stock: the locomotive with its tender is 9 m and each car 7.5 m.

| Train | Length | Platform as long as the train | 75 m station corridor | 100 m station corridor |
| --- | --- | --- | --- | --- |
| Locomotive and 3 cars | 31.5 m | 94 m | 138 m | 163 m |
| Locomotive and 4 cars | 39 m | 117 m | 153 m | 178 m |
| Locomotive and 6 cars | 54 m | 162 m | 183 m | 208 m |

**What it means:**

- **The proposal's route fails.** The seat's platform ends at about x 35, and the brief asks for 39 m or more of straight past it.
  - With 150 m curves, the curve starts at about x 40, under 10 m past the platform.
  - With 90 m curves, the seat passes (about 50 m of straight). The railroad town in the next column east sits on the curve: ada-byron, dp-lint and tl-board.
- **One station per straight, not one per town.** Railroad towns on a row are 56 m apart, so one station's straight covers 2 to 4 sites. Stations on one straight can share track, so this works only if the row's track is straight all the way through.
- **Spurs at 45 m or more cannot turn into a row's track line from the corridor between site columns.** The curve needs 45 m of depth before it reaches the track line, and the row's lots fill that depth. Today's 22 m quarter arcs fit only because they are small.

**Options for the regions** (to decide after the sample):

- **A. Straight trunk (recommended).** The trunk runs straight along the seat row's track line, edge to edge (336 m, no curve inside the region). The river turns in the empty east column to cross it square, then leaves by the far edge, so the trunk crosses once.
  - Every row-0 station is on straight track, and the approaches carry on straight past both map edges, as the brief allows.
  - A railroad town in another row gets a branch along its own row's track line from the nearer map edge. It joins the trunk beyond the map, so no switch or curve shows inside the region.
  - Rows run parallel to the rivers, so no branch crosses water.
  - Trains for a branch town enter from that edge and back out, as in trunk question 5.
  - Cost: the river leaves by the far edge instead of the east edge in every region. Several straight lines on screen read as a main line with branches, not one line.
- **B. Keep the proposal's S-route with curves of 90 m or more.** Stations on row 0 east of the seat fall on the curve or its approach. Only the brief's minimum is met, not its preferred range. Not recommended.
- **C. Larger regions.** Widen the ring of open country so a 150 m S-curve fits east of the stations. Each region goes from 336 m to about 520 m wide (estimated), and terrain build and draw cost rise by about half (estimated). Not recommended before the frame target is met.

**Recommendation:** in the sample, build to the brief's numbers (questions 3 and 4). Put the trunk card on hold. After the review, rewrite the trunk proposal as option A, with drawings from the same planner (`tools/trunk-plan.mjs`). B2 builds on that route.

### Vehicles

- **The brief:** "Freight wagons should travel between industrial sites, stores and stations."
- **Approved item 9:** "Event triggers: vehicles appear only when something changes on the board, never as ambient traffic." "Walkers and birds stay ambient."

Each line in brief section 9, resolved:

| Brief line | Kind | How |
| --- | --- | --- |
| Residents travel between homes, businesses and civic buildings | Ambient | Today's townsfolk trips, with homes (ambient buildings) and civic doors added as ends. |
| Freight wagons between industry, stores and stations | **Event** | The approved "work started" lumber wagon, plus one new row: after a train arrival, one wagon from the depot to the merged effort's lot. Same limits (one per town per 90 s, 4 per region, dropped when blocked). No wagon without a board event. |
| Porters handle luggage during train arrivals | Event, as part of the train | Porters with luggage on the platform while the train stands. Not a vehicle; they appear only with a train. |
| Horses wait at hitching rails and use troughs | Ambient | A tethered horse is not traffic. It idles at a rail and steps to the trough beside it. It never travels a road. |
| Workers enter and leave buildings and occupy workstations | Ambient, plus agents on events | Station workers as today. Agent workers (turquoise) come only from agent runs, as today. |
| Animals occupy habitats and respond to activity | Ambient | Like birds: scenery, no board meaning. |
| Train movement (section 2) and the section 13 recording | Event | Trains run only on board events. The recording uses a scripted "PR merged" event in the sample's data. |
| "Low-frequency opportunities for ambient surprises" | Ambient | Animals, birds and townsfolk only. Never a vehicle and never a cue color. At most one every 2 minutes or so in view (estimated). |

### State colors

- **The brief:** vermilion for an effort needing attention, amber for work, turquoise for agent presence.
- **Today:** the same three colors, unchanged since phase 2.
  - Needs you: vermilion `#fa4b15` on the telegram seal.
  - Work: amber `#ffcf05`.
  - Agent presence: turquoise `#12dcce` (`CUE_COLORS.agent` in `scene/figures.js`, the eye on an agent).
  - The asset pack's cue materials use the same three values. The "red-orange" in t1's note is this vermilion.
- **What changes:** only how the cue is switched. The delivered models carry per-instance cue materials (`extras.cue`), and the sample drives them from the same board facts as today's markers. "Decorative buildings never receive effort markers or state cues" is the approved ambient rule, and the existing cue check covers it.

### Night

- **Approved plan:** "Keep the ambient scatter we agreed. Lit effort windows mean a running worker. Ambient buildings get a sparse, fixed scatter of dimmer lamplight so the town isn't dark between workers, and it must stay clearly dimmer than effort windows so the two can't be confused. Porch lanterns and lit signs on the saloon, hotel and theater stay on all night."
- **Section 10 agrees on all of that.** It adds time of day, weather and wind.
- **The asset agent has now delivered night materials** (`NIGHT-LIGHTING.md`). Where they differ from the approved plan:

| Point | Approved plan | Delivered | Recommendation |
| --- | --- | --- | --- |
| Window color | about `#ffe8c8`, saturation 0.22 or less | linear [1, 0.73, 0.46], about `#ffdeb5`, saturation 0.29 | Use the delivered color. Keep the measured checks: a CIEDE2000 difference of 25 or more from both cue colors, and rendered saturation of 0.35 or less. Drop the 0.22 design number (question 8). |
| Ambient brightness | 0.35 of an effort window | 0.85 against 2.25, which is 0.38 | Use the delivered values. Keep the measured requirement of 2.0 times or more. |
| Ambient scatter | by building: hash mod 100 under 20 | by pane: hash of model and pane | By building, as approved. The same hash picks which panes are lit inside a lit building. |
| Which effort windows light | a running worker only | a running worker, or a question waiting | A running worker only, as approved. |
| Local lights | none | up to 4 local lights per fixture | Glow and a ground pool, no real lights unless frames allow. Real lights add cost to every pixel they reach. |
| Time of day and weather | a day and night switch | not covered | Keep the switch. No weather. |
| Wind | not covered | not covered | New: one wind field drives tree sway, smoke, flags and hanging signs. Grass stays static. |

### Board decisions pending

| Card | What the brief changes | Recommendation |
| --- | --- | --- |
| Trunk line | Its 60 m curves and 22 m spurs fail the brief's minimums. | Hold the card. Revise it as option A after the sample (question 4). B2 waits with it. |
| Round 10, embankment class | Nothing. The brief treats cuts and embankments as different things ("Use cuts, embankments and trestles"). | Answered 2026-12-14: not cut. Built in round 7. |
| Round 10, frame budget | The 60 fps target makes it more urgent. | Answered 2026-12-14: build it now. Built in round 7 (step 0 below). |
| Round 10, junction grade | The trunk now waits for the sample, so the wait gets longer. | Answered 2026-12-14: the smallest fix now. Built in round 7. |
| Tents data | Nothing. The brief has no spike rule. | Unchanged. The sample data carries one spike so a tent shows. |

### Other conflicts found

- **Settlement location.** The brief: "River crossings, railway junctions, mines and through roads should influence settlement locations." The board's site rule (approved region plan) puts towns in rings by creation order, which keeps the effort mapping the brief also asks to preserve.
  - Recommended: towns stay where the site rule puts them. Geography adapts around them: rivers bend, the trunk takes the station row. In the sample, one town is built and the land is laid out around it.
- **Infrastructure before lots.** The brief: "Plan regional infrastructure before subdividing land into building lots." Today plats are fixed first and routes avoid them.
  - In the sample: rail and roads first, then lots.
  - In the regions it needs a site rule that leaves room for corridors. Decide after the sample.
- **Main Street width:** question 5.
- **Default view fits one whole plot** (round 3, kept in round 9): question 6.
- **Earlier building generations:** question 9.
- **Districts.** The approved ambient layout (end lanes, Main Street corners, back row) already forms the residential edge. The sample adds an industrial yard on the station's freight side and a civic square by the seat's institutions. These are additions, not changes.

## 3. Asset dependencies

**Update 2026-12-14 (t1):** the asset agent released package 2.0.1, with 140 models on manifest schema 2.0.0. SHA-256 `58d55ca1d0240ec68b40e3421ac3e8f6f573f649f5d5eea52ce2370ac3371c66`, checked on disk. It covers most of the table below. Its tracker is folded into `asset-dependency-list.md`, which replaces this table as the running list. The table stays as the plan's original reading.

Pack state at planning time: `town-models-2.0.0.zip` was republished in place. The new sha256 starts `1d4df4d5`; the copy synced into the worktree starts `c1deb505`. It has 90 assets, up from 28.

| Section | Delivered now (not yet synced) | Still needed from the asset agent | Until it arrives |
| --- | --- | --- | --- |
| 2 Rail | Locomotive with tender (9 m), freight car and passenger coach (7.5 m coupler spacing), coupler-front and coupler-rear points, a roll clip of π m per cycle (1 m wheels), depot, 18 m freight platform, freight stand | **Front and rear truck points** on each car and the locomotive, plus wheel diameter in the manifest. **Trestle pieces** in the bridge kit t1 drafted (bents for heights up to about 4 m, rail deck, abutments). **Water tower, coaling stage, freight shed.** Optional: switch stand, buffer stop. | Truck positions measured from each model's wheel geometry. Code-built trestle (as the road decks are today). Gray boxes on their real footprints for the tower, coal stage and shed, listed apart in the `models` check. |
| 3 Composition | 5 storefront families in 3 stages; scenery families: houses, cabins, general store, saloon, hotel, livery, church, school, boarding house, theater; foundry, ore bin | More storefront variety: more families or façade, roof and trim variants, and frontages other than 6 m (the brief: "Vary ... frontage widths"). Industrial pieces: a mine head or stamp mill, a sawmill, a warehouse. | The 5 families plus the scenery families, varied by setback and stage. |
| 4 Placement | Door and work points on effort buildings; survey tripod | **Boardwalk modules:** a straight section, an end step, a ramp, a corner and an alley end, at fixed lengths. **Entrance points on scenery buildings** (they are props with no attach points). | Code-built walks, steps and ramps, as today. Scenery entrances taken from the measured door opening. |
| 5 Telegraph | Wire_service_L and Wire_service_R terminals on the telegraph office | **A pole kit:** a line pole with crossarm and insulator points, a corner pole with guy, a junction pole with two crossarms. Terminal names in the manifest vocabulary (`attach:wire-service-l` and `-r`). | Code-built poles from the brief's rules. |
| 6 Roads | None needed | None. The planner owns ruts, hoofprints, puddles and ditches as ground shading. | Not applicable. |
| 7 Water | None needed | Bridge kit (already requested by t1). | Code-built decks, as today. |
| 8 Vegetation | 3 variants each of 4 tree species (we use 1 each) | Saplings, shrubs, deadwood (logs and snags). Sway weights in the trees (a vertex channel), so wind bends crowns, not trunks. | The extra tree variants right away. Saplings as scaled-down variants are not allowed (no scaling), so the plants kit stands in. |
| 9 Life | 11 animals with clips, worker clips (walk, wait, hammer, sweep, tap, load crate, doors), draft horse clips, luggage, mail sacks, hitch and trough | **Freight wagon and stagecoach as models**, with wheel nodes and a roll clip (they were assembled inside the asset agent's own scene). A horse **drink** clip. A **carry-luggage** clip, or confirm load-crate serves. | Code-built wagon and coach, as today. Horse idles. Porters use load-crate. |
| 10 Lighting | Light slots per pane, lamp-chimney and sign-wash roles, porch lantern, wall lamp, Lantern_glow points, blank lit sign boards | Pivot nodes on flags and hanging signs, for wind. | Flags and signs stay still. |
| 11 Contract | Manifest 2.0.0 passes on all 90 | **2.1.0, additive only:** truck-front and truck-rear, wire-service-l and -r, insulator-n, lantern-glow and spark points; a bird kind; wheel diameter and wheel nodes for vehicles; the light-slot extras written into the schema. | Read these from node names, as the town already does for `attach:spark`. |

Kept as a running list in `docs/asset-agent-requests.md` once you approve (not edited now). I do not contact the asset agent. t1 passes the list on.

## 4. Staging: the sample town

**Where:** a new page, `/town/frontier.html`, with its own modules under `town/engine/frontier/` and `town/scene/frontier/`. It reuses the kit (land, water, forest, grass) and the model loader. Today's `/town`, its files and its check parts stay untouched for comparison. The new checks are new check-3d parts that run only against the sample page.

**Data:** one town from the sample snapshot: the ada seat (city stage) with its sub-efforts on effort lots, plus ambient buildings by the approved thresholds. Lot mapping follows the lot rule as today. The sample's script adds one spike, one stale effort and one scripted "PR merged" for the recording.

**Site:** about the size of one region (336 x 372 m), so its costs compare with today's region.

### Slice 1: layout (proves the planning order)

| Step | What | Checks added | Effort (estimate) | Needs from Joshua first |
| --- | --- | --- | --- | --- |
| 0 | In today's build: the per-frame budget for dress chunk builds. Approved 2026-12-14 and built in round 7. | Frames rerun, quiet machine. | Half a day, about 6 runs | None (answered) |
| 1 | Sync package 2.0.1 into a cache outside git, by a committed lock (version and full SHA-256), verified before it replaces the active cache, the last verified copy kept (f10). Add the sample page and seed. Generate terrain and drainage first: the river follows the lowest valley of the seeded ground, with meanders, a cove, an island and a tributary. | `frontier.determinism`: two generations give the same bytes for terrain and layout. The `world` parts run on the sample. | Half a day, about 5 runs | Questions 1, 2, 10 |
| 2 | Rail corridor before anything else: straights, curves of 150 m or more (90 m minimum) with easement transitions, grade under 2%, the 153 m station straight, a river crossing on a straight with a code-built trestle, switches beyond the approaches, track leaving both edges. Station areas reserved: passenger, freight, servicing, passing siding, water tower and coal. | `frontier.rail`: radius, rate of change of curvature, no tight reverse curves, grade, station straight, switch positions, gauge, a square crossing with straight approaches. | 1 to 1.5 days, about 12 runs | Questions 3, 4 |
| 3 | Roads and reserved corridors: Main Street as the through road leaving both edges, a secondary street, rear alleys, a road bridge, a ford, a plank rail crossing, and a utility corridor along road and rail. | `frontier.network`: roads and rail connected, both ends of every bridge joined. `bridges` and `crossings` run on the sample. | Half a day to 1 day, about 8 runs | None |
| 4 | Lots and districts: effort lots on Main Street (12 m between walks), a civic square, a residential edge thinning outward, an industrial yard by the freight side. Models placed on their footprints. Walks join occupied neighbors, with steps and ramps and gaps for alleys. Survey markers on empty effort lots. Worn paths from doors to the road. | `frontier.lots`: footprint overlap, entrances and workstations clear, walk continuity, no same variant side by side, a walking and a wagon route from every entrance and freight area. | 1 to 1.5 days, about 12 runs | Questions 5, 9 |
| 5 | Diagnostic view (`#diag=1`): road centerlines, rail colored by curvature, reserved corridors, footprints and clearance envelopes. Review items 1 and 5 (screenshots), and the live page on 4191. | None | Half a day, about 4 runs | Question 6 |

**Slice 1 total: about 3 to 4 days and about 40 runs.** It stops here for your review.

**Slice 1 built 2026-12-15:** see `report-frontier-slice-1.md`. Two changes from the table above: the siding turnouts use 90 m arcs with an 8 m tangent between them (f3's 90 m minimum, over the brief's 45 to 75 m), and the frontier checks run in node (`check-frontier.mjs`) because they read the plan and terrain, not the page.

### Slice 2: life and the remaining deliverables

| Step | What | Checks added | Effort (estimate) | Needs first |
| --- | --- | --- | --- | --- |
| 6 | Train movement: delivered stock, positions sampled by distance, front and rear truck points giving each car's heading, couplers held, wheels turned by distance traveled. The arrival on the scripted event: porters with luggage, the freight wagon from the depot. Review items 2 and 4 (station screenshot, recording). | `frontier.train`: the whole moving train's envelope clear along curves, switches, the station and the trestle. Coupler gaps held. | 1 to 1.5 days, about 10 runs | Slice 1 review, question 7. Truck points help but are not required. |
| 7 | Telegraph: poles along road and rail at about 40 m (estimated), crossarms square to the wire, sagging spans, the office terminals, corner and junction poles, lines leaving the map. | `frontier.wires`: clearance over roads, roofs, trains and walks. Crossarms square to the wire within 5°. | Half a day to 1 day, about 6 runs | None (code-built poles) |
| 8 | Ground wear and vegetation: ruts weighted by route traffic, hoofprints at hitching rails, gravel, mud and puddles in low ground, ditches beside walks. Vegetation by terrain, thinned toward the town, with canopy clearance and sight lines kept open. | `frontier.ground`: trees against infrastructure by canopy. Floating or buried props. | 1 day, about 8 runs | None |
| 9 | Ambient life and wind: residents between homes, shops and civic doors; horses at rails and troughs; animals in habitats; rare surprises; one wind field. | `walkers` extended. Feet planted (gait ratio). Actors never inside scenery. | 1 day, about 8 runs | Question 7 |
| 10 | Night in the sample: the approved rig with the delivered light slots. Review item 3 (night screenshot). | The approved brightness and color checks. | Half a day to 1 day, about 6 runs | Question 8 |
| 11 | Measure and report: frames and GPU time, the missing-asset list (review item 6), the report. | Frames on a quiet machine. | Half a day | Question 11 |

**Slice 2 total: about 4 to 6 days and about 40 runs.** All runs stay hidden and headless, one at a time, on port 4192.

## 5. Performance

- **Target:** "steady 60 fps on the existing laptop reference hardware." This laptop is the asset agent's reference machine too (Mac16,7, M4 Pro).
- **Today (round 6 D, quiet run, 2560 x 1600):**
  - Frame times: mean 9.43 ms, p95 16.7, p99 17.5, max 75.2. 4 of 1060 frames took over 20 ms.
  - Draw calls and triangles: 768 draw calls, 2.35 M triangles.
- **What that means:**
  - The display refreshes every 8.33 ms, so frames take 8.3, 16.7 or 25 ms.
  - A 60 fps frame is 16.7 ms or less. 95% of frames meet that. About 1 in 100 takes 25 ms, and a few take longer.
  - The misses come mostly from dress chunk builds while panning: a single step takes up to 7.1 ms.
- **Proposed definition (question 11):** 99.5% of frames within 16.7 ms, and none over 33 ms after load, over 60 s of panning and holding. Step 0 aims at the long frames.
- **GPU time:** we measure frame intervals only. Step 1 tries the WebGL timer query extension in headless Chrome. If the browser does not expose it, I report the CPU time of each render call with draw calls and triangles, and say so.
- **What the sample costs** (estimated, measured in step 11):
  - **Draws:** one town instead of 10 to 14 lowers building and prop draws.
  - **The train:** locomotive and 4 cars, merged per model: about 25 draw calls.
  - **Scenery buildings:** instanced per model, about 60 to 150.
  - **Animals:** skinned, about 20.
  - **Telegraph:** instanced poles and one wire mesh, about 4.
  - **Total:** about 700 to 900 draw calls. Triangles depend on the new models, which have not been measured yet.
  - **Night:** switching emissive materials adds no draws. Real point lights would add cost to every pixel they reach, so none are planned.
  - **Wind:** a vertex shader on trees, small.
  - **Load:** about 62 MB of models against 39 MB today. Scene load time will be measured in step 1.
- **Risk:** the pack's new textured models may carry more triangles than today's storefronts. If the sample misses the target, the cuts are the three from round 6 D, then model levels of detail, which would be a request to the asset agent.
