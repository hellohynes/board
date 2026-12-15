# Board town skin: session notes (2026-12-13)

## Phase 1 (done, reported to t1)
- Schema 1.0.0, town plan, lot rule with property test, movement, choreography in `docs/`.
- Checks: 5 manifests valid (127 semantic checks, 0 fail); foundry measured (worker 23px, door 27px, 0 off-palette px); lot property test 5/5.

## Phase 2 (in progress)
- Joshua accepted S1, T1-T6, L1, M2, M3, C1, C2. S2 changed (no runtime mirroring); 1.1.0 proposed and sent to t1, waiting on approval. M1 held behind one setting (`ambientPeople: false`).
- Build: `/town` route on the board server, worktree `~/.board/worktrees/board/town-view`, branch `town-view` from origin/main (a98beb2). Sample data only; live source is a stub.
- Done so far: `town/engine/{plat,lots,iso,camera,sim}.js`, foundry assets copied (13:21 revision).
- Next: render, data source and sample JSON, main and index, server route, checks, isolated server on a spare port, first-version report to t1.
- Docs to fix: cue colors (vermilion telegram seal and flag tip for needs you, turquoise eye for agent presence, amber for work happening) in town-plan.md and choreography.md; tell t1 it is a color mapping change only.

## Phase 2 (done, 2026-12-13 evening)
- First version reported to t1 (commit 1d25ed0); done in caa34ae on branch town-view, local only, not pushed.
- Joshua's terrain note (via t1): engine draws river, pond and tailings from noise-roughened outlines, banded by ground distance to shore, snapped to palette.json; gray ramps. Ramp file format added to the 1.1.0 proposal (`docs/schema/town-terrain-ramps-1.1.0.schema.json`, `tools/validate-ramps.mjs`). Plat unchanged.
- Stress check found walkers overlapping off-lane; fixed with span reservations, join/leave holds, lane-line crossing holds, and one-way entrance columns. A quarter-tile footprint grid was tried and dropped (it deadlocked).
- Cue colors fixed in docs (vermilion needs you, turquoise agent, amber work).
- Server on :4191 stopped after the done report; restart with `node prototype/serve-town.mjs 4191`.
- Waiting on: Joshua's approval of 1.1.0 (directions + ramps); M1 still held.

## 2026-12-13: 3D heads-up from t1
- Art may move to real-time 3D (three.js), depending on one sample scene.
- Keeping on: town plan, lot rules, movement and events docs; sim.js, lots.js, the data source and their checks.
- Paused: render.js, terrain.js, and the terrain-ramps part of 1.1.0. If 3D is approved, render.js becomes a three.js gray-box scene with a fixed angle and pan only.
- Replied to t1 in three lines.

## 2026-12-14: Region of small towns (plan only)
- t1 relayed Joshua's change: a region per area, a town per top-level effort, sub-efforts as buildings, supporting links as roads or rail, ghost towns for stale efforts.
- Wrote docs/town-plan-2.md (R1 to R8). Recommendations: no world map screen (a region switcher plus an inset map); a 24-tile site grid in rings around a region seat in (createdAt, id) order; a new `supports` fact on efforts.
- Board facts checked read-only: 52 efforts, 43 top-level, 9 sub-efforts all under one parent; 0 of 41 stream files set serves; 2 of 52 efforts have an area.
- Sent the path to t1. Not building until Joshua approves.

## 2026-12-14: 3D confirmed; manifest 2.0.0 and merge plan (no build yet)
- Baseline: the asset agent's frontier-3d sample (source in its work/modern scene.mjs, three.js 0.139.2, terrain baked offline, packed into a 34 MB scene.html).
- Wrote docs/schema/town-model-2.0.0.schema.json, examples/model-2.0.0 (foundry, worker, draft horse), tools/validate-model.mjs (checks against the real glTF), tools/graybox-glb.mjs.
- Results: gray boxes pass 3 of 3. The sample foundry.glb fails: slag-7 is 0.391 m past the side, stock-0 0.30 m past the rear, amber and eye cue colors are always visible; it has no state nodes, attach points or clips.
- Wrote docs/3d-merge-plan.md (D1 to D4). Updated schema README and CHANGELOG (1.1.0 withdrawn) and town-plan-2 R3.
- Board facts: cards open via /#card=<id>; the main page sets frame-ancestors 'none'.
- Sent to t1. Waiting on Joshua before building.

## 2026-12-14: Card rebuilt as round 5
- decision:2026-12-13/board-skin-phase1: ask.mjs --replace-open put 15 questions on the card (scene, region, towns, life, go, notes). 30 old questions are marked superseded; his 13 Dec send answers still show in History.
- 14 closed as answered on the card, 3 by direction (s11, r9, notes), 13 kept and reworded, 2 new. Replied with reply.mjs, logged a decision event, reported to t1. Not building.

## 2026-12-14: 3D build (phase 3) in progress

- Brief: `brief-build-3d.md` (town builder, local commits only on `town-view`).
- Done and committed: 516f096 (baseline scene + three.js 0.139.2 copied with hashes), d7334bb (region layout, merge rule, property tests 5/5, sample data v2).
- Written, not yet committed: terrain-gen (browser, worker, IndexedDB cache), traffic, world, ground, buildings, markers, dressing, movers, cards, new index/css/main.
- Helper docs done: `docs/asset-agent-requests.md`, `docs/supports-proposal.md`, town-plan-2 R1-R8 edits.
- Server: `node prototype/serve-town.mjs 4191`. First headless boot: page loads, ada terrain generated in ~410 ms; clearance flags overlapping bridges, a fence pair, a tree pair and 3 submerged rocks; one NaN bounding sphere.
- Done 2026-12-14: steps 1-6 built, 6 local commits on `town-view` (516f096..a74f919), nothing pushed. All plan checks pass with numbers; report at `report-build-3d.md`. Not done: baseline split pixel proof, glTF loading from manifests. Asks for Joshua: L2 closedAt set-once, supports proposal, forward asset requests. Server 4191 stopped.

## 2026-12-14: Round 2 (brief-round-2.md) in progress
- Answer for Joshua: the merge plan's pixel proof had not happened. The region scene was new modules that reused some baseline code.
- Baseline copy refreshed to the revision packed in the page (784e13e): forest-stands, town-motion, road-sample were missing. GLTFLoader vendored.
- Board-skin files moved to themes/town (d5a9017); old notes folder has a one-line README. Compare PNGs and baseline-snapshot/ are gitignored.
- Baseline split into town/scene/kit/*.mjs (9474381). Proof against the pinned foundry-valley.zip (13:04): mean diff wide 0.033%, town 0.007%, water 0.004%; same draw calls, triangles, forest counts, 92 meshes. Pinned because the asset agent keeps rebuilding scene.html (13:32 build adds GLB buildings).
- Old region vs baseline: mean diff 21.4 / 20.3 / 17.1%.
- Pale water blotches: the region water shader mixes fields.b toward pale gray-green, and the generator filled b with a random rock mask. Baseline b is the ford mask.
- Next: generator emits baseline water fields plus landA/B/C inputs (terrain-3); ground shader runs the baker recipe; region rewired to the kit.

## 2026-12-14: Part 1 done (report-round-2-part-1.md, commit 16be69f)

- Region draws with the baseline kit: lights, sky, land recipe shader, water, hinterland, grass, meadow, groves, forest stands, pines, reeds, stones in seeded 24 m chunks.
- Roads wander, streets taper and wander gently (terrain-6), rail has bed, ties, steel rails and buffer stops, one crossing per line, grouped seeded props, closed fences with gates.
- Chunks build in timed steps (2 ms a frame, 12 ms after a jump). Groves keep off lots, not the whole core. Road distance channel caps near 3 m: never test it above 2.5.
- Checks: proof 0.033/0.016/0.010%, clearance 0/0, network and fences pass, bundle byte-identical (121 files), terrain 353 to 383 ms, frames mean 8.34 ms p99 9.3 ms.
- Compare page: node prototype/compare-baseline.mjs 4192 ada, then node prototype/compare-page.mjs; open compare/index.html from disk (gitignored).
- Next: Part 2 items 1 to 4, 9, 10 (walkers on boardwalks, idles, work stations, horse clips, near trees as full models, stand-in cards from models), cue-color and out-of-view checks.

## 2026-12-14: Part 2 in progress
- Figures use the asset agent's worker and draft-horse models and clips (copied to town/assets/models, commit 1cc826e). Loader plugin uses TextureLoader so glb textures pass the CSP (no CSP change).
- Boardwalks on both sides of each street with a plank crossing at the cross street; ambient walkers stay on walks and cross only there; agents walk straight to their lot.
- Work stations: smith (anvil, hammer, sparks), sweep, telegraph (desk key-down synced), depot hand (load-crate), saloon doors (gray leaf stand-in). Stations sit at the porch edge or the platform's east end so the roofs do not hide them.
- Gait: walk clip speed = ground speed / clip speed, ratio 0.99 in steady travel; horses switch to idle clips when the coach stops.
- Figure checks pass in all regions: 0 animated out of view, 0 frozen in view, 0 ambient with a cue color, all agents lit.
- Asset requests 7 to 10 filed (commit 11da83e): idle clips, run clip, batwing door, spark effect.
- trees.js (near instanced models, far cards baked from the same models) wired in main.js, not yet committed.

## 2026-12-14: Part 2 done (report-round-2.md, commit ee2dfee)
- Stand trees: asset agent's four models instanced within the view's reach (58 m across, 52 back, 36 forward); cards baked at load from the same models at the town camera's angle and light, graded on screen like the models (userData.townGrade). Cards vs models with shadows off: 7.2% pixels over 24 levels, mean 4.4.
- Stands sit at region edges: 0 near at town centers, 150 to 165 at the south edge of ada; frames there mean 8.33 to 8.36 ms, p99 9.3 to 9.4 (FRAMES_HASH option in check-3d).
- Cue check now covers the needs-you color and station effects (userData.ambient); sparks pale yellow-white.
- Traffic unit test passes stand-in figures (no browser); its townsfolk count is 0 without boardwalks.
- check-network.mjs takes an output path, not a port: do not pass 4192.
- Hash x=0 is read as unset (view.x falsy): use 0.5.
- Open for Joshua: models in git (5.2 MB), reduced motion holds figures still, region framing.

## 2026-12-14: Round 3 in progress
- Framing: FRAME 2.5 scales the baseline camera distance and fog (165 m at 1440x900 and 2560x1440), ZOOM [0.9, 2.5]; default view centers the seat plot with a 6% forward offset. Plot fits with 63 px and 101 px margins.
- terrain-7: rivers meander and pond where there is room (shapeRiver), row benches (1.2 m per occupied row), hills rise away from plats and rail (roads climb them), rock color follows height above the bench.
- Relief at default view: p95-p5 10.1 m (baseline 4.7), steep share 37.5% (baseline 32.7%). Trees thicken on hills: cover 14.9% (baseline 11.5%).
- Country fill at FRAME 2.5 is about 192 chunks (4 s): needs a progressive fill.

## 2026-12-14: Round 3 progress (2)
- Framing: FRAME 2.75, ZOOM [0.9, 2.75]; plotView fits the seat plot by projected corners. Margins 61 px at 1440x900, 97 px at 2560x1440; plot covers 28.9% and 26% of the screen. At zoom 2.75 the plot does not fit (-620 px).
- terrain-9: roads bend (110 m, 4.5 m) and lean off hills; street 2 falls to a track away from built lots; sidings stay in the plat and stop 6 m from a river; side-by-side routes share one surface. Axis-aligned share 0.179 to 0.118.
- Rail: gravel bed visible (winding was culled), steel rails luma 140 over ties 127, bed saturation 83 to 36. Fords: luma ratio to open river 1.77, pale share 0. Brow share 0.263 to 0.316. River sinuosity 1.054, widths 7.2 to 33.2 m, 2 ponds.
- Props: kind caps and no same-kind neighbors (0/0/0 pairs). Fences hold crops or a grazing horse.
- Lighting: BUILT_FILL 0.5, BUILT_SUN 1.3 on built pieces; eave and porch contact bands. Walls away/sun 0.943 to 0.718 (ada), 0.83 to 0.623 (dialpad). Asset requests 11 to 13.
- Checks: new parts plotfit, world (relief, trees, roads, rail, fords, banks, rivers, walls), fences, props.
- Left: compare page per-view numbers, proof, frames/clicks/figures/network, asset sync script, reduced-motion rules, report-round-3.md.

## 2026-12-14: Round 3 done (report-round-3.md, commit de9190b)
- Rivers bend into the open side (terrain-10): plat margins no longer hem them; only lots, streets, sidings and routes do. Sinuosity 1.27 / 1.39 (baseline about 1.12).
- Rock follows relief ratio 0.55 (terrain-11): 2.4% of land (baseline 3%). Hill forest thinned: tree cover 14.1% (rule 11.5 to 16).
- Frames: tree models over a zoom-tied reach, toned cards beyond; country fill fast only after a jump; grass quarter steps; 12 x 8 stones. Mean 10.5 to 12.8 ms, p95 17 to 18.5.
- Probes: water pale = light and near gray; banks draw land and water only, cut banks counted apart from sand bars. New parts: reduced (fade in/out, trips not drawn).
- tools/sync-models.mjs <version> syncs the pack, validates, writes town/assets/models/VERSION (pack 2.0.0 synced; worker.glb changed).
- Open: brow in the water view (0 of 14), scale at the plot framing, relief 2x baseline.
- Ambient buildings: proposal only (ambient-buildings-proposal.md), not built.

- Ambient buildings: Joshua kept the thresholds, corners at the two ends of Main Street, houses share the back row from railroad town. Tent meaning in an established town is open; hold, do not build.

## 2026-12-14: Round 5 item 1 in progress
- Storefronts synced (commit c06f3b1): 15 storefronts, 5 families x camp / railroad / city, 2 tiles wide, 3 deep (bank 4).
- Plat plan: lots 2 tiles wide, 4 deep (PATTERN [2,2,2,2]); s2 lots [1,5], s2 road [5,7.5] (street 2 center 7.25 to 6.25), s1 lots [7.5,11.5]; Main Street 13.75 unchanged; overflow tents move above the back lots.
- Gotcha: zsh does not word-split an unquoted $A, so a list of --add flags in one variable reaches the script as one argument. Pass flags explicitly.

## 2026-12-14: Round 5 item 1 done (commits 47d0e5c, b6d4900, 222d8e3)
- Real models: storefronts on every built lot (finished, or work with a merged PR: provisional until the item 8 thresholds are approved). Staked lots, scaffolds, gardens, tents and merged brick blocks stay gray, on the footprint of the model they will get. Seat: land, telegraph and post offices at the seat stage; town hall and courthouse models in a city seat (ada), gray elsewhere (city-only models).
- Plat: lots 2 x 4 on Main Street, 2 x 3 on street 2; street 2 a 3.6 m back street at v 6.65; seat lots 3,3,2,2,2. Tents stay at v 1.4 (the 4-tile town gap held; first try put them at -0.15 and the gap test failed at 2.65).
- Pack 2.0.0 zip was republished in place (new sha256 c1deb505..., porch overhang revisions); synced the new files.
- Draws: storefront meshes per town and model, untextured trim merged into one vertex-colored part, glass and pieces under 0.6 m cast no shadow: 382 to 208 meshes (ada).
- Numbers: models ada 24 / dialpad 7 / tools 8, 0 misses, 0 scaled, all in their lots; frontage 46.5 px at 1440x900 default (5.0 m models). Load 217 to 306 ms for models; scene 1.47 to 1.62 s; clearance 0/0; proof 0.028/0.005/0.002%. Frames 2560x1600 mean 13.6 ms, p95 19.0 (round 3: 12.8, 18.5); shadow fit is the planned fix.
- Gotcha: three's GLTFLoader drops ':' from node names (attach:telegram is attachtelegram).
- Screenshot for Joshua: ~/notes/sessions/2026-12-14/town/round5-item1-default-view.png (1456x829, his size).

## 2026-12-14: Round 5 item 2 done
- Measured at 1456x829 (compare-camera.mjs): asset scene.html fov 30, pitch 50, yaw 32, distance 75 m (its camera moved from 66 since the pinned snapshot). Town default: same angles, 181.5 m (2.4x farther: 97 m of ground tall against 40 m), set by the round 3 rule that one whole plot fits.
- Fix: zoom was camera.zoom (a narrower lens, 11 degrees at full zoom, flat telephoto look). Now a dolly: lens 30 at every zoom, distance = default / k, k from 0.9 to 2.42, so fully zoomed in = the asset framing exactly (all six numbers equal). Logical zoom is cam.k (camera.userData.k for trees); fog stays at the default distance.
- Checks: camera angles exact over 5000 inputs, zoom 0.9 to 2.42; plot fits at default (72 / 116 px margins); telegram size difference 0.3 px; clicks pass.

## 2026-12-14: Round 5 item 3 in progress
- Rail plan (engine railPlan): a station is a straight track on a railroad town's track line, with an 18 m platform window (6 tiles nearest u12, clear of attach points) and the depot on it. Lines between stations: same row an S of two equal arcs (60 m down to RAIL_R 24 m); across rows a quarter arc off P's track, a straight leg down the corridor (4.5 m off the site line, 3.5 m more per extra line), a quarter arc into Q's track. Buffer stops only at a station span end no line goes on from; a switch where a line leaves mid-track. Lines carry run (depot to depot) for trains.
- Pack 2.0.0 republished in place again with depot, depot-platform and timber-road-bridge; synced (prop and terrain-piece kinds have no storefront attach points).
- Level bed: engine railFormation gives each line a profile (station tracks flat at mean ground, links smoothed over 15 m, held to 2%, pinned to station levels beside a station track, water bridged bank to bank). generateTerrain grades the ground to it: flat 2.3 m each side, then 1 in 2 slopes (embankment or cut), not within 1.2 m of water. Rivers keep 3 m more off a track line.
- Old geometry measured: ada minimum radius 4.8 m and a 90 degree turn in 6 m; no stations or depots anywhere.
- Open for item 4: ada's seat-to-row-1 line crosses the river on its quarter arc, about 32 degrees off perpendicular, running along the bank first. The rail check leaves water banks (within 4 m) and bridge approaches to item 4.

## 2026-12-14: Round 5 item 3 done (commits 39e0638 models, e60ef14 code)
- check-3d rail (new part), all pass: ada min radius 24 m, max turn 14.2 deg in 6 m, grade 2.17% over 5 m, station tracks flat (0 m), cross slope 2.8%, 3 buffer stops = 3 true ends, 1 switch, 3 depots, 2 lines depot to depot; dialpad and tools radius 60 m, 5.4 deg, grade 2.13 / 1.87%. Old geometry: ada radius 4.8 m, 90 deg in 6 m, no depots.
- Depots drawn as one instanced set per region (45 to 15 meshes in ada).
- Other parts pass (load clearance 0/0, world, telegram, reduced, clicks, fences, props, figures, models). Proof 0.027 / 0.004 / 0.003%.
- Frames not trustworthy this run: machine load average 85 (backup and antivirus scans); 2560 mean 16.6 ms, p95 25.1, 1067 draws before the depot instancing fix. Rerun when the load drops.

## 2026-12-14: Round 5 item 4 done, item 5 grading done (commit f0464c7)
- Bridges: rivers turn square to each road and rail bridge (squareRiver: straight through the crossing for the half width + 4 m, easing back over 14 m; close crossings share the turn). Decks follow the line from dry bank to dry bank (3 m from water, 3.7 for rail), level at the higher bank (flush with road ground or rail bed top), bents every 3 m or less, cribs at the ends, road ramps 1 in 10 where needed. Two roads side by side share one wider bridge.
- check-3d bridges (rays down the drawn surface): off square 0 to 6 deg (was up to 38), deck spread 0 to 0.03 m, deck at or above bank (was up to 2.43 m under), dip toward water 0 to 0.04 m. A valley (both sides climbing away) is fine and reported as valleyTrough.
- Grading: routeFormation for rail (2%) and roads (8%): smoothed, water bridged level, hollows within 24 m of a crossing filled, pinned to stations, pads, shared roads and rail crossings; ground graded flat over the formation then 1 in 2; roads first, then rail (rail wins); roads never regrade a pad. Cabin pads start at v 6.5 (lots began above the old pad).
- Boardwalks only over the built Main Street frontage, a step at each end; back street only with a lot on it; a street end no route meets is cut to its last lot.
- check-3d grading: building rise 0 m everywhere (first run: cabins 0.92 m, town lots 0.3 m); road grade max 9.5% (formation 8%, pins where roads meet), cross slope max 3.6% on straight stretches away from junctions (first run 21%); 28 of 28 walk ends at steps (before: walks ran the full plat width into grass); street ends 0 open (first run 7).
- All other parts pass; proof 0.033 / 0.005 / 0.002%.
- Not used: timber-road-bridge (4.6 m humped span, deck 1.5 m up on short steep ramps; our spans are 10 to 14 m and models are never scaled). Ask the asset agent for a modular level deck section, bent and abutment.

## 2026-12-14: Round 5 item 5 done (shadow fit)
- Shadow box fitted to the view: the four screen-corner rays met with the ground from 2 m below to 22 m above the focus, in the sun's frame, rounded out to whole meters; refit on zoom and resize, carried whole by pans. Map 2048 (was a fixed 192.5 m box at 4096).
- check-3d shadow (2 sizes, zoom 1, fully in, after a pan): box 177 x 155 m at zoom 1 (8.6 cm texels), 80 x 71 m fully in (3.9 cm); view ground fills 58% and 48% of the box. Old box: 7% fully in, and at zoom 1 the view's far corners fell outside it (no shadows there). Old fails all 6 rows, new passes all 6.
- Frames at 2560 x 1600: mean 12.1 to 11.0 ms, p95 17.4 to 16.9, p99 24.8 to 18.0 (load average about 8 to 14 during both runs).
- Close-ups (compare page part 4): fully in, the same shadows a little crisper; zoom 1, no visible difference at 2560 despite the coarser texels.
- Proof 0.019 / 0.003 / 0.001%.

## 2026-12-14: Round 5 item 6 done (walkers)
- Townsfolk: each trip leaves a door on the Main Street walk (or the depot's door) and walks to another door, the depot or a walk-end step, then fades out there; the next trip starts at another door after a pause. A trip to a door with batwing doors ends through them (the doors no longer loop a customer on their own). Lanes run the walks' own length, so nobody walks past the planks.
- Workers fade in at the town's west step (runners off a train at the depot), walk the boardwalk to the lot; leaving, they walk to the nearest step and fade out. Back-street lots are reached along street 2 (no boardwalk there). A mover is drawn from its first step on (one frame at the world origin before).
- check-3d walkers (90 s simulated per region, a worker sent and recalled, a runner sent): old code: 213 / 121 / 142 pops at full opacity, 23 to 34% of walking off the planks, 22 to 32 trips not starting at a door, an 89 m jump. New: 0 pops, 0 jumps, 0% off the planks, every trip door or depot to door, depot or step, none ending where it began (15 to 23 whole trips per region).
- Open: world.banks fails (cut-bank brows 0.31, target 0.4). All 13 cut samples in the default view lie 8 to 22 m from the two squared crossings, whose approaches are graded; it came with items 4 and 5, not the shadow or walkers (same with the old world.js). Bank strip mesh stays last (round 4 answer).

## 2026-12-14: Round 5 item 7 done (clicks)
- Why clicks did nothing: with sample data the card adapter only logged the link unless the address had ?follow=1. Now one click opens a details panel (town/panel.js); the card link is followed (?follow=0 keeps the page).
- Panel: the effort's name and only snapshot fields (State, Open questions, Merged PRs, Workers from runs, Part of, Sub-efforts, Started, Closed), an Open card link, and "Also here" for a brick block's other efforts. Esc, the close button or a click on empty ground closes it. Cmd or Ctrl click, or a middle click, opens the card in a new tab without the panel.
- Telegram click: the panel on that effort with its Open questions row marked and an Open decision card link. The snapshot has a question count, not question text, so the panel cannot show the question itself.
- Hit area: boxes grow 0.75 m around and above, plus a ring of rays 10 px out; in the margin between buildings the one whose on-screen outline is nearest wins.
- check-3d clicks (real mouse and keys): old code: 0 of 12 points 8 px outside a building opened anything, no panel, no new tab. New: 12 of 12, panel facts match the snapshot, Esc closes, Cmd click opens /#card=card-100 in a new tab and leaves this tab, Open card goes to the card and Back returns to the same view, telegram opens the panel on its 2 questions with the decision card link.
- Lanes unit test: the figure stand-in gained fadeIn/fadeOut, and the test now lays out walks, steps and doors from the plat so townsfolk and workers share the walk lanes (8/8 pass, 0 shared cells).

## 2026-12-14: Round 5 done (report-round-5.md)
- Items 1 to 7 built and measured; 8, 9, 11 (plan) and 12 written as proposals; tents wait on the spike signal (sent to t1: spike/ branch prefix recommended).
- Final run: every check-3d part passes except world.banks (0.31, open, bank strip mesh last); unit tests 8/8; proof 0.025 / 0.004 / 0.002%; 2560 x 1600 mean 11.0 ms, p95 17.1, p99 18.5 (load average about 11).

## 2026-12-14 round 6, A: the 2 m tile

- Tile 2 m; site 28 x 31 tiles (56 x 62 m, was 72 x 72). Square 48 m does not hold a 12 m Main Street lot, a 9 m street 2 lot, the depot (8.8 m from the street to the track) and the river gap, so the site is deeper than wide. FRAME 2.75 to 2.27; full zoom-in is still 75 m, the asset scene's camera.
- Lots 3 tiles (6 m), three per block: 12 lots. Blocks one storefront per two efforts; a merge must free a storefront's frontage.
- River 5.6 m (creek 3.6 m); at 4.4 m it read pale (paleShare 0.054). Groves base probability 0.45 to 0.7 so the closer view keeps tree cover over 11.5%.
- Rail: RAIL_R 24 to 22 and the platform sits behind every switch, so a run from the depot never doubles back (it did at the seat: 179 degrees).
- Default view at 1440: storefront frontage 46.6 to 57.2 px; plot margin 74 to 79 px.

## 2026-12-14 round 6, E: trunk proposal written (trunk-line-proposal.md)
- One trunk per region, west edge to east edge: along the seat row's track line (z 49.2), two 60 m curves with a 25 m straight between, out along row 1's track line (z 111.2). 358 m, 1.5% grade, one river crossing at (164, 80.2) in the empty east column.
- The river's line swings about 22 m south there so the trunk crosses it square; otherwise the crossing falls on the curve (the B2 problem).
- Five questions for Joshua, each with a recommendation. Drawings trunk-line-{ada,dialpad,tools}.png; planner tools/trunk-plan.mjs. Nothing built; B2 and the rail parts of B3 wait on approval.

## 2026-12-14 round 6, B: review fixes (B1, B3, B4, B5; B2 waits on the trunk)
- B5: misses only counted lots, so a block (one pick for several efforts) and the seat's town hall and courthouse (models only at some stages) drew gray boxes unseen. Blocks now draw one storefront per 6 m lot; the seat uses its models at every stage. check-3d models: no stand-in drawn, and every block or institution pick carries a model (round 5: ada-byron's 2 blocks, the seat's town hall and courthouse).
- B1: road decks are one rectangle at the span's level (roadBridgeSpan, shared with the terrain): constant width, centered, railings both sides, bents at even spacing (3 m or less), an abutment crib at each end (2 m deep where a pad or rail bed sits in the spill run), planks flush with the road.
- B3: approaches are embankments: level to the abutment, a 1 in 2 spill to the water, 1 in 3 sides, drawn as grassy fill. Crossing roads within 9 m merge onto one straight line over the river.
- B4: a plank panel where a road, trail or track crosses the rail, at the crossed line's rail heads, 2.6 m each side of the rail; ground graded up under it, then within 6% beyond. Rails, ties and bed now stand on the rail's formation (the crossing fill had lifted the bed 14 cm over the rails). A deck ending within 4 m of a rail is level with its heads, and the planks run under the deck's end.
- Round 5 build vs now (current check-3d on both): deck width 4 to 4.45 and 2.3 to 3.6 m vs constant; off center 0.42, 0.65, 1.13 m vs 0.03 or less; railing missing on a side (tl-board) vs both; supports 0 or uneven (2.74 to 3.12 m) vs even; spill slopes 0.65 to 2.11 vs 0.5 (except below); crossings 0% flush vs 96 to 100%, edge 0.53 to 0.77 m vs 0.07 or less.
- Open: ada-config-agent spill 0.85 and side 0.59 (pad and rail bed beside it); tl-plugins spill 0.60; the ada rail bridge (B2). Road grade 13.2, 10.7 and 13.6% at one junction per region, where a road leaves a town pad beside the bridge road's descent from a deck now at rail height (before B: under 10% in ada and tools, 10.6% in dialpad).

## 2026-12-14 round 6, C: world.banks after B3
- The banks probe no longer skips samples within a crossing's span plus 8 m. With approaches in: 27 samples, 24 cut, brow share on cut banks 0.208 (target 0.4), mean face to grass 0.917. Without them (before): 9 samples, 8 cut, 0.375. Fails either way, so the bank strip mesh stays last.
- The 15 new samples are mostly approach embankments, which B3 draws as grassy fill rather than a dark face. Question for Joshua: count a graded embankment as a cut bank (it then needs a brow), or class it with sand bars as not cut?

## 2026-12-14 round 6, D: quiet frame run
- Load average 7.3 before, 7.7 after (1 min; waited from 20, which was the system's file-event and Sophos scanners plus Chrome). Nothing else of mine ran.
- 2560 x 1600 @1x: 1060 frames, mean 9.43 ms, p50 8.3, p95 16.7, p99 17.5, max 75.2, 4 over 20 ms, 768 draw calls, 2.35 M triangles. 1440 x 900: mean 9.12 / 9.30, p95 16.7, p99 17.8 / 18.0.
- Frame times step in 8.33 ms refreshes, so p95 16.7 means at least 5% of frames miss one refresh. Not under 16.7 with headroom.
- First cut: a per-frame budget for the dress chunk steps while panning (woods up to 7.1 ms, grass 6.3, plants 4.5 in one step, against an 8.3 ms frame): split them into pieces of 2 ms or less and build one piece a frame.

## 2026-12-15 round 7
- Junction grade (7329e23): road approaches read the road level by arc length; the town pad gets a 1 m rim, and a road point regrades only past the rim and 1 m clear of every lot (the lot clause fixes a 0.33 m rise under tools tl-cos). ada 8.81%, dialpad 9.09%, tools 8.91%. terrain-55.
- Frame budget (7ae288b): kit step generators for woods, plants, grass, flowers, rocks; one piece per frame at 2 ms while panning, 12 ms after a jump. 0.05 to 0.11% of about 20,500 pieces over 2 ms.
- Before and after frames ran from frozen copies of town/ on static servers (4193 before, 4194 after; scratch static.mjs with the same CSP), so the 4191 review server's files were never swapped. Load 14 to 25 throughout (Sophos, fseventsd, Backblaze, another worktree's jest). p95 16.7 to 18.0 both ways: no measurable change in the gentle in-place pan. Edge fill-in: 0 chunks on screen in four pans.
- Banks (59b2b1f): 27 samples, 21 cut, 4 embankment; brow share on cut 0.19. FAIL, strip mesh stays last. Round 6 wrongly said the approach samples were mostly embankments.
- Full check-3d: all pass except banks and the round 6 bridge rows (ada spill and side slope, the B2 rail bridge, tools spill).

## 2026-12-15 frontier slice 1
- Sample page town/frontier.html on package 2.0.1 (cache town/assets/packs, gitignored; lock frontier-pack.lock.json, sync tools/sync-pack.mjs). Planner town/engine/frontier/plan.js, frontier-5.
- Turnouts are arc, 8 m straight, arc at 90 m, solved by bisection (run 40.8 m); the siding closes exactly at both switches. Frontier rail holds 1.9% through a per-line maxGrade, since f3 says under 2%.
- check-frontier.mjs (node, no browser) found real layout faults the page hid: the depot street ended inside the depot, alley dead ends, homes over the church and school, cabins with no route, the yard facing away from its track. All fixed in the planner; 8 of 8 parts pass.
- The water channel is positive inside water: dry distance is -d. The first bridge check read it the wrong way.
- Skin attributes are stripped on load so merged figures build; figures stand still until slice 2.
- Frames at 2560 on the pan probe: 96 to 97% within 16.7 ms, 0 over 33, 1,224 draws. f11 needs 99.5%; cut draws first in slice 2.

## 2026-12-15 trunk revision 2 (option A)
- Addendum 5's checks do not fit the S-route: only 60/60 m curves fit (points 11 m from the edge), and a square crossing on the S needs a river U-bend with about 1 m to the row 1 cabin pad. f4 approved option A (frontier plan, Rail geometry), so the proposal now draws that.
- Trunk straight along z 49.2 edge to edge; ada-config-agent's branch joins beyond the east edge on 90 m curves, turnout on the trunk's straight 182 m past the edge. The river turns in the east column, crosses square at x 196 to 204, 5 m wet, and leaves by the east edge at z 8.2.
- Whole-train sweep now checks neighbors' bodies (from the 2.0.1 models, couplers left out): at 22 m the inside corners of a freight car and a coach overlap 0.14 m; they clear from 34.2 m.
- Today's river reaches the trunk's line in the west ring in every region; the generator's room-to-rail rule should hold it off once the trunk is rail. Check that after the build.
- t1 relayed (round 7 answers): the ada and tools road-approach failures are fixed with the trunk build.

## 2026-12-15 frontier slice 2a (draw cut, day f11)
- The draws were building parts, not walks or props: 555 instanced parts, 262 of them one glass look (a GLB splits its panes across about nine equal materials). The package embeds the same wood, iron, brick and limestone images in up to 99 files; hash the image bytes to share textures.
- storefronts.js: parts merge by look (lookKey), textures shared by SHA-1 of the image; bake option for static towns folds color into vertex colors and merges per look across models in 64 m cells. Ghost tint lerps color, so /town keeps instancing and colored materials. Frontier draws 1,183 to 448; CPU per frame 7.7 to 2.6 ms; GPU unchanged (8 to 9 ms mean).
- check-f11.mjs: 60 s day run with the train arrival in the harness (page modules imported into the page), GPU by EXT_disjoint_timer_query_webgl2 (offered in the headless shell on ANGLE Metal). After: 100%, 100%, 99.96% (one 67 ms interval when load jumped 8 to 26; frame work max 9 ms CPU, 22 ms GPU). Before: 93 to 99.6%.
- check-frontier.mjs takes parts as its first argument, not a port; passing a port runs nothing and rewrites the results file.
- Country dressing is now half the frontier's draws (grass blades 154, rock and plant meshes 64 + 146 shadow).
- Addendum 8 (Joshua, trunk card round 2): river exit east edge, 22 m spur minimum retired with a 40 m floor, river 5.0 m at the bridge, generator keeps the river off the trunk bed plus a check. Route = change: "There should be a north/south and east/west lines placing a train station in town, usually just outside the center of town. Also based on the images, I would consider 'Dialpad', 'Ada', etc towns and then efforts more neighborhoods, creating denser views." Next: town-structure-proposal.md, proposal only.

## 2026-12-15 town structure proposal (Addendum 8)
- tools/town-plan.mjs draws three layouts on the frontier sample's ground (region-sized site): A diamond with union depot in its angle and Main Street along the east-west line (recommended), B T-town, C junction with the north-south line north only.
- Most efforts have no sub-efforts (ada 8 of 12, dialpad 12 of 14, tools 9 of 10), so a neighborhood is usually one building; whole 12-lot blocks per effort spread the town across the river. Half blocks for up to 6 buildings fit every region on one bank with spare blocks.
- Every option's north-south line crosses today's sample creek; proposal brings the creek in from the east bank. B passes 10 m from the river bend, C's north leg 6 m from the river.

## 2026-12-15 town structure round 2 (Addenda 9 and 10)
- Joshua rejected A/B/C: "Train lines can't intersections like roads because trains may change directions." Addendum 10: the station is a terminal, "They dead end into the station and then head back out onto new lines." Each effort its own block, own stage, creek joins from the east bank, filler later.
- tools/terminal-geom.mjs builds the head station from trunk-geom's path builder: 3 platform tracks and a goods road, one throat of 1:8 turnouts on 60 m closure curves, west/north/east/south lines curving in, sidings to the sheds. tools/town-plan-2.mjs sweeps and fits it; drawing town-structure-D.png.
- An 8 m lateral (island platform) costs 71.5 m of throat at 1:8; 4.5 m costs 43.5 m. That, not the curves, sets the station's length. A through station needs about 325 m along one axis: no fit on the 336 x 372 m site.
- Today's river is square only from z -110 to 0 (shaped for the frontier line at z -64). D crosses at z -127; the generator has to square it there.
- One block per effort: ada 13 of 14 blocks, dialpad 14 of 14, tools 10 of 14 on the center's bank. Only after the block lattice gave the station its own column (Main Street east-west past the depot) did the regions fit; a lattice centered on the station axis put block columns across the corridor and fit 7.
- Asset requests 7 and 8 added (Victorian head building, terminal pieces).

## 2026-12-15 town structure round 3 (Addenda 11 and 12)
- Small fixes first (L1 shed conflict and engine release, L2+L4 streets and river crossing, L3 permanent claims, Q1 one delivery per message, P1 P2 Q3); report-town-checks.md. New tools: town-claims, town-streets, town-water, terminal-release, town-d2, each with tests that pass on D2 and fail on round 2.
- D2: 153 m straight kept, buffer stops 30 m south (z 90), sheds are parallel sidings 8 m off P1 and G (no track through a shed), turntable behind the loco shed (an engine keeps its facing through any number of reversals). Release proven for both engines on every track with the other tracks occupied; siding points 18 m past a standing train's tail (round 2: 5 m).
- 153 m plus 30 m south puts the west and east lines out the north edge, so no rail bridge in the map; the square river stretch would need buffer stops at z 177. Recorded as question 1 with A (as drawn) recommended.
- Streets come before blocks; every lot walks to the square and takes deliveries off the forecourt. Three road bridges pass (31 to 32.5 m, under 6 degrees off square); far bank gives 3 blocks on a 4 m lane. Fit: ada 13 of 20, dialpad 14 of 20, tools 10 of 20.
- Review page: trunk-view/structure-3.html. f11 gate still needs a calm-machine run.

## 2026-12-15 town structure round 4 (Addendum 13)
- Joshua took option B: station 80 m south (buffer stops z 140), turntable, the three passing road bridges, far-bank blocks held. Layout D3 = D2 moved 50 m south; all 28 release moves and every clearance re-measure the same.
- East rail bridge back in the map at (111, -146): today's river fails (14.9 m wet, 4.8 deg); the crossing window passes (4.5 m, 0 deg). Round 3's creek crossed the D3 line (2 wet runs), so the creek now joins at z -98, outside the window.
- Forced: the civic square moves beside the depot (south of Main Street is off the map), and a 6 m goods lane past the forecourt, since only Main Street crosses the railway now. Without it all 10 west blocks fail delivery.
- Center's bank 17 to 13 blocks: ada 13 of 13, tools 10 of 13, dialpad 13 of 14 (dp-tests short; recommended: open the far bank for dialpad, answer 3's trigger).
- Asset request 9 (12 m turntable). Review page: trunk-view/structure-4.html.
- f11 ran once at 17:23Z (load 9.8 at start, 66 during): 64.5% under 16.7 ms, 181 over 33 ms, invalid; baseline not overwritten.

## Round 5 (Addendum 14): build plan only, 2026-12-15

- Wrote `town-build-plan-1.md`: 6 local commits, GEN_VERSION terrain-56 (stations along any axis), FRONTIER_VERSION frontier-6 (D3 planner) and frontier-7 (water). Nothing built.
- Correction recorded: the crossing window is a planner edit (FRONTIER_VERSION); GEN_VERSION bumps for the north-south station (terrain-gen.js:268 pins station track along x only).
- Found: riverOf squares the river to RAIL_Z and STREET.z, so the square stretch must be pinned at z -64 and -20 when D3 moves them; the frontier page has no region switch; D3 does not place ambient businesses, homes, church, school or yard.
- Load at 13:27: 19.0 / 19.5 / 21.8 (14 cores).

## Slice A part 1, 2026-12-15

- Three local commits (878145a, ff29360, 7f57c51): D3 modules moved into `town/engine/frontier`, stations along any axis (terrain-56), D3 rail, terminal and graybox station on the frontier page behind `#layout=d3` (`frontier-d3-1`). Default page terrain hashes unchanged.
- The `joins` pin did not bump GEN_VERSION: it only touches ends that meet a graded line, and the four hashes are equal.
- Open: 3 bridge failures on D3 (the third is east line x today's creek, 65 deg); no through route from the east line to P2. Report: `~/notes/sessions/2026-12-15/town/report-builder-slice-a-part-1.md`. f11 not run.

## 3c Denver drawing round, 2026-12-15

- Three Denver options drawn (`town-structure-denver*.png`, `town-plan-5-results.json`, `town-structure-proposal-5.md`): D3's lattice downtown, a 45 degree outer grid in the north-west, a 14 m seam boulevard on a downtown cross street, the civic square on the seam, wedge blocks as parks. A 12 near blocks, B 11, C 10 (D3 13); no failing lots, sharpest junction 45 degrees.
- New: `town/engine/frontier/denver.js` (pure geometry), `tools/town-denver.mjs` (scan, measure, draw), `tools/denver.test.mjs`. Port check: D3's lattice through the port equals proposal 4's 13 + 2 blocks.
- Seam rows z -18 and -64 are not viable: the side street is cut at the turntable (z -39 to -17), and -64 leaves one turned block.
- Walks grow (longest 558 to 638 m vs 439 m): no crossing north of Main Street. Footbridge is question 2. Nothing in the planner, generator or versions changed.

## Water commit (`frontier-d3-4`), 2026-12-15

- The planner now carries the crossing window (core 10 m, ease 35 m, 2.3 m a side, square to the east line) and the moved creek (joins the east bank at z -98, south of the east line). Today's river is unchanged outside the window; the old NW creek line is gone (its dry valley in the land base stays).
- East rail bridge: 1 wet run of 4.6 m, 0 degrees, passes. The page overlay lists no open failures. Road bridges at z -18, -64, -156 pass on the generated ground (the third only because the window narrows the river there).
- No generator change: GEN_VERSION stays terrain-56, default-page terrain hashes equal (frontier f84a1703529ca09c). The Denver tool now fits blocks on the planner's own water; its results are unchanged against proposal 5.

## Footbridge on option A, 2026-12-15 (round 10)

- Joshua chose A and a footbridge. Rule in `denver.js` (`FOOT`): walk-only, 3 m deck, 5.5 m clearance, continues a cross street the railway cuts, span 40 m or less, tracks within 10 degrees of square, cut meets nothing but track. Five cuts scanned, three fit; z -64 is best (longest walk 638 to 407 m, median unchanged at 274 m, mean 314 to 260 m). Drawing: `town-structure-denver-a-bridge.png`.

## 3d building rule, 2026-12-15

- `town/engine/frontier/building-rule.js`: area blocks, house/shop/brick block by own PRs under 40, one tower at 40 and one skyscraper at 80 of the block's PRs, height stops at 80, never reverses (`prior`). Graybox sizes per step. Stand-in areas in `town/data/areas-standin.json`. Sample: 1 skyscraper, 2 towers, two blocks of separate houses and shops. No floors or lights. Not on the map: needs the Denver streets in the planner. Report: `report-builder-3d-building-rule.md`.

## 3e theme seam, 2026-12-15

- `#theme=<id>` on the frontier page, then the id remembered in this browser (`town.theme`), then Denver; an unknown id falls back and the overlay says so. A board setting comes later. `town/engine/frontier/themes/{index,denver}.js`: the Denver theme holds the street seed (option A with the footbridge; the Denver tool reads it from there) and the step-to-model mapping (all graybox for now). Checked on the page headless: overlay says `theme denver`.
