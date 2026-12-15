# Town build plan 1: layout D3 on the live page

## TL;DR

- **What gets built:** layout D3 replaces today's frontier town on `/town/frontier.html`.
  - The terminal station 80 m south.
  - Main Street at z 168, with the goods lane and the civic square.
  - The blocks, one effort to a block, with `dp-tests` on FN2.
  - The moved creek and the crossing window.
  - The three road bridges and the east rail bridge.
- **Size:** 6 local commits on `town-view`, about 26 to 32 hours of agent time. One builder (me) does the work, with one cold reviewer at the end of the planner and water commits. No PRs: the branch is local and not pushed.
- **Versions:** one `GEN_VERSION` bump (terrain-55 to terrain-56) and two `FRONTIER_VERSION` bumps (frontier-5 to frontier-6, then frontier-7). Every bump makes the saved terrain regenerate once. Recorded building stages are kept.
- **Two corrections to Addendum 14:**
  - The crossing window alone does not bump `GEN_VERSION`. The frontier river is made by the planner, so the window bumps `FRONTIER_VERSION`.
  - `GEN_VERSION` still bumps in this build, for a different reason: the generator only knows east-west stations, and D3's station runs north-south.
- **Smallest first slice:** commits 1 to 3, about 14 to 16 hours. The live page shows the station, the lines, Main Street, the streets, the goods lane, the civic square and each effort's block with its building. The river is not changed yet, so the east rail bridge is drawn on today's river and flagged in the overlay as failing the rule.
- **f11:** it runs only through a waiter that starts the run after 3 minutes of load under 8, keeps it only if load stays under 12 (mean under 10), and stops its own server and browser whatever happens. Load at 13:27 today was 19.0 / 19.5 / 21.8 on 14 cores, so a valid run needs a quiet window.

## What I need from you

1. **Show slice A with the east rail bridge failing on today's river?** Recommended: yes. It is drawn and flagged in the overlay (14.9 m wet, 4.8 degrees, where the rule allows 5 m and 2 degrees) until commit 4 builds the window. The other option is to hold the first look until the water lands, about 5 hours later.
2. **Pin the river's square stretch where it is today?** Recommended: yes. Today the planner squares the river to the rail line and Main Street (z -64 and -20). If those move with D3, the square stretch moves too, and the road bridges at z -18 and -64 have to be measured again and may fail. Pinned, they are the bridges proposal 4 measured.
3. **Where today's other buildings go.** D3 places the station, the civic square and the effort blocks. It does not place the town's ambient businesses (general store, saloon, hotel, livery, theater, boarding house), the homes and cabins, the church and school, or the yard (freight shed, foundry, ore bins, woodpile, coal stage, water tank). Recommended:
   - The ambient businesses go on Main Street's south side, west and east of the goods lane. That strip is 18 m to the map edge, exactly a 3 m boardwalk and a 15 m lot. Fit is measured in commit 3.
   - The freight shed stands at the goods road (G). The coal stage, water tank and water column stand by the loco siding.
   - The church and school go on the civic square's sides.
   - Homes, cabins, the foundry, ore bins and woodpile are left off until a spare block exists. tools has 3 spare blocks; ada and dialpad have none.
4. **Graybox for the missing models?** Recommended: yes. The loco shed, carriage shed, turntable and terminal head building (asset items 7, 8 and 9) are plain boxes in the ghost tint, named in the overlay, until the asset agent delivers them. Asset requests do not change.
5. **Region switch on the live page.** The frontier page always plans ada, so `dp-tests` on FN2 never shows. Recommended: add `#region=dialpad` and `#region=tools`, about half an hour of work.
6. **New f11 baseline.** The f11 camera follows a train from the east edge to the platform. In D3 that path is new: over the rail bridge at z -146 and down the throat. So the first D3 run cannot be compared with after-3 as the same scene. Recommended: keep the bar (99.5% of intervals at or under 16.7 ms, none over 33 ms), take the first valid D3 run as the new baseline, and keep after-3 in the file's history.
7. **No quiet window for f11.** Recommended: the waiter tries for up to 90 minutes. If load never settles, I report "not run" and ask t1 for a 3-minute pause of the other agents.

## Corrections to Addendum 14

Per the rule, Joshua's words are kept, and each fact the code contradicts is listed.

| Addendum 14 says | The code says | New line | Source |
|---|---|---|---|
| "The generator edit that narrows the river to 4.5 m at the east rail bridge, over 90 m, bumping `GEN_VERSION`." | The frontier river is made in the planner (`riverOf`, `planFrontier`), not in `terrain-gen.js`. The terrain cache key already includes the planner version, so the window regenerates terrain without a `GEN_VERSION` bump. | The crossing window bumps `FRONTIER_VERSION` (commit 4). `GEN_VERSION` bumps in commit 2, because the generator pins station track only along x. | `town/engine/frontier/plan.js:281`, `town/engine/terrain-gen.js:268`, `:826` |

Two hidden dependencies, both handled in the plan:

- **The square stretch follows the station.** `riverOf(land, [RAIL_Z, STREET.z])` squares the river to today's rail line and Main Street. Moving those constants moves the river. Commit 4 passes z -64 and -20 as fixed numbers (question 2).
- **The creek shapes the river.** The creek's valley is part of the land the river is found in (`landOf`). Moving the creek can shift the river near z -98 to -132. Commit 4 measures the built river again; it does not rely on proposal 4's model.

## 1. What the build is

### Files

| File | Change | Bump |
|---|---|---|
| `town/engine/frontier/terminal.js`, `release.js`, `trunk-geom.js` (new) | The terminal geometry, engine release and train sweep, moved from `themes/town/tools`. They are pure: no node imports. | none |
| `town/engine/frontier/layout-d3.js`, `streets.js`, `claims.js`, `water-check.js` (new) | D3's numbers (`D3`, `civicFor`, `creekFor`, `goodsLane`), access, block claims and the bridge rule, moved from the tools | none |
| `town/engine/terrain-gen.js` | Stations along any axis: station track is pinned by distance to the station's own line, not by `abs(z - st.z)` and an x span | `GEN_VERSION` terrain-56 |
| `town/scene/buildings.js` | The depot, platforms and buffer stops placed along the station's axis. Graybox loco shed, carriage shed and turntable. | none (scene code), but `/town` is checked again |
| `town/engine/frontier/plan.js` | `railOf` becomes the D3 terminal; `roadsOf` becomes D3's streets, goods lane, turnarounds and civic square; `lotsOf` becomes block claims, with the far bank held except `dp-tests` on FN2 | `FRONTIER_VERSION` frontier-6 (commit 3) |
| `town/engine/frontier/plan.js` (water) | Creek moved (`creekFor`), square stretch pinned at z -64 and -20, crossing window at the east bridge (4.5 m, 10 m core, 35 m ease) | `FRONTIER_VERSION` frontier-7 (commit 4) |
| `town/scene/frontier/page.js` | Overlay rows (bridge rule, claims, graybox list) and `#region=` | none |
| `themes/town/prototype/check-frontier.mjs`, `frontier-checks.mjs` | New expectations: terminal, blocks, bridges | none |
| `themes/town/prototype/check-f11.mjs` | The camera path follows the D3 east line and throat by arc length; today it assumes rail at z -64. The run records whether it is valid. | none |
| `themes/town/tools/*` | The tools import the engine modules (one copy), and the page water sampler becomes a kept script | none |
| `themes/town/asset-dependency-list.md` | Items 7, 8 and 9 marked "graybox on the live page until delivered" | none |
| Tests | Below, per step | none |

### Order and commits

| # | Commit | Bumps | Visible on the live page |
|---|---|---|---|
| 1 | Engine modules: the tools' D3 code moved into `town/engine/frontier`, tools re-pointed | none | no |
| 2 | Stations along any axis, in the generator and the pieces | `GEN_VERSION` terrain-56 | no (output for today's layouts is the same) |
| 3 | D3 planner: rail, station, streets, goods lane, civic square, blocks staked, then effort buildings in their blocks, region switch | frontier-6 | **yes: slice A** |
| 4 | Water: creek moved, square stretch pinned, crossing window, east rail bridge and road bridge at z -156 | frontier-7 | yes |
| 5 | Checks: frontier check expectations, f11 path and load gate, the f11 run | none | no |
| 6 | Notes, report and a `structure-5.html` review page (D3 as built next to D3 as drawn) | none | no |

Later, outside this plan: swap the graybox for the asset agent's models when items 7 to 9 arrive, then run f11 again.

### Saved towns

- **Terrain cache (IndexedDB, `town-terrain`):** keyed by `GEN_VERSION`, the planner version and `FRONTIER_VERSION`.
  - Commits 2, 3 and 4 each orphan the old entry. The next load regenerates the terrain once.
  - Commit 2 also does this for the main `/town` page.
  - Old entries are not pruned. `ground.js` has no prune, only `clearTerrainCache`. They are harmless.
- **Stage ledger (localStorage):** keyed by effort id. It is kept, so every effort keeps its recorded stage. Its building moves from Main Street frontage to its block.
- **Joshua's review server (4191)** reads `town/` from this worktree on each request, so a commit shows on his page at the next reload. Work is tested on my own 4192 and committed only at the checkpoints above.

## 2. Steps: size, proof, not proven

| # | Hours | Agents | Proof | Not proven yet |
|---|---|---|---|---|
| 1 | 2 | 1 (builder) | The 33 tool tests (terminal-geom 4, town-water 5, town-streets 5, town-claims 14, town-d3 5) pass against the engine copies. `town-plan-2.mjs D3` reproduces `town-plan-4-results.json` except its timestamp. | nothing new |
| 2 | 4 | 1 | Terrain for `/town` and today's frontier layout hashes the same before and after, apart from the version string. A north-south test station is pinned level along its platforms and held under 1.9% on its approaches. `check-3d` on `/town` passes. | How the throat's turnouts grade on 7.6 m of fill, until commit 3 builds it |
| 3 | 8 to 10 | 1, plus 1 cold reviewer (1 h) | Engine release on the planner's own tracks, not the tool's: 13 sweeps 0 off track, worst body gap 0.11 m, and all 28 moves equal proposal 4's table. Access in ada, dialpad and tools: 0 failing; walk max 401 m, delivery max 476 m. Blocks: 13 on the center's bank; dialpad 14 of 14 with FN2. Page checks: no unknown parts, rail gauge measured, every claimed block drawn. Tests that fail on frontier-5 and pass on frontier-6. | The east rail bridge and the north line's creek crossing fail the rule on today's water (flagged). The road bridge at z -156 is not built. Ambient fit on Main Street's south side is measured here for the first time. |
| 4 | 5 to 6 | 1, plus 1 cold reviewer (1 h) | The page's own water, sampled at 1 m, through `bridgeCheck` on the page's east line: one wet run, 5 m or less wet, within 0.25 m of center, within 2 degrees. No water within 3 m of any other track point. The creek joins at about z -98 and no line crosses it. Road bridges at z -18, -64 and -156 pass the road rule on the page's water. Worst cut and fill are within 1 m of proposal 4 (11.5 m, 9.1 m). Tests that fail on frontier-6 and pass on frontier-7. | How the narrowed river and its 12.6 m bend look. That needs Joshua's eye. |
| 5 | 2, plus waiting | 1 | A valid f11 run: 99.5% of intervals at or under 16.7 ms, none over 33 ms, with draw calls compared with today's 424. | Draws and frame time with the real models for items 7 to 9 |
| 6 | 2 | 1 | `structure-5.html` and the PNGs return 200 on 4195 | none |

Total: 23 to 26 builder hours, plus 2 reviewer hours and the f11 wait.

## 3. The f11 run

- **When it counts:** the after-3 run counts, with a start load of 8.9 and a during-run load of 7.3 to 10.1. The round 4 run does not, with a start of 9.8 and a peak of 66. The rule written into `check-f11.mjs`: valid when the 1-minute load is under 10 at the start, every 5 s sample stays under 12, and the mean stays under 10. The result file records `valid` and the reason. An invalid run never overwrites `check-f11-results.json`.
- **How a valid run is started:** one waiter process, started in the background with a 90-minute cap.
  - It reads the load every 30 s.
  - After 3 straight minutes under 8, it starts my 4192 server, runs `check-f11.mjs` once (one headless shell, build 1234, the script's 300 s hard timeout) and stops the server by its pid.
  - A trap also stops the server and browser on timeout, error or the cap.
  - Nothing is left running whatever the outcome.
- **When:** once after commit 5, which covers everything but the real models. Again after the models for items 7 to 9 land.
- **A lighter variant** (shorter, or a smaller viewport) is not comparable to the bar or the baseline. It is used only as a quick look, never as the verdict.
- **If there is no quiet window in 90 minutes:** report "not run" with the load trace, and ask t1 for a 3-minute pause (question 7).

## 4. Slices

- **Smallest first slice (A): commits 1 to 3, about 14 to 16 hours.** On the live page:
  - The terminal: buffer stops at z 140, three platforms and the goods road, the loco siding, a graybox shed and turntable.
  - The lines leaving the map.
  - Main Street at z 168 with its turnarounds, the goods lane, the civic square, the cross streets, and the road bridges at z -18 and -64.
  - Every effort's block, staked, with its building. The region is switched with `#region=`.
  - The overlay names what still fails: the east rail bridge and the north line's crossing of today's creek.
  - If Joshua wants it sooner, the effort buildings can come after the first look. Blocks staked only saves about 3 hours.
- **Everything: commits 1 to 6, about 26 to 32 hours** (23 to 26 builder hours, 2 reviewer hours, the f11 wait). It adds the moved creek, the crossing window, the east rail bridge and the road bridge at z -156 (all passing the rule on the page's own water), the ambient businesses and yard where question 3 puts them, a valid f11 run, and the review page. The real models for items 7 to 9 follow when the asset agent delivers them.

## 5. Open questions

The open questions are listed under "What I need from you", each with my recommendation.
