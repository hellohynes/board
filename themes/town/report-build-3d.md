# Town 3D build: report

**TL;DR: /town is now 3D. All six steps of the merge plan are built and committed on `town-view` (6 local commits, not pushed). Every check in the plan passes with numbers: 0 parts intersecting and 0 floating at 1 mm in all three regions; the camera reads back lens 30, tilt 50, azimuth 32 and holds zoom at 0.91 to 1.12 over 5000 inputs; the telegram keeps its size within 0.03 px across zoom and does not move with reduced motion; terrain is made in the browser in 350 to 390 ms (22 to 61 ms from cache, budget 1.5 s); frames take 8.3 ms on average (p99 9.4 ms) during 10 s of pan and zoom on an M4 Pro laptop; the main bundle is byte-identical to `origin/main`. Two things are not done: the pixel proof of the baseline split, and loading glTF models from manifests (gray boxes are drawn in code for now).**

## What I need from you

1. **L2. Make `closedAt` a set-once fact on the board.** The merge rule (decision 5) reads when each effort closed as shipped. The board has no `closedAt` today; the sample data carries one. Recommended: stamp it once when an effort first closes as shipped and never rewrite it. Without it, a rewritten close time can change a merge. Detail: `docs/lot-allocation.md`, "Version 2".
2. **Approve the supports proposal**, `docs/supports-proposal.md`. It adds an optional `supports` list to `start_effort`, stored in a link table. Four choices in it, my recommendation for each: approve; link table; `start_effort` only adds, a separate `set_supports` replaces; sub-efforts may support. Until then roads come from sample data only.
3. **Send `docs/asset-agent-requests.md` to the asset agent.** Six requests; manifest 2.0.0 stays as written (decision 1).
4. **Say whether the 3D page can replace the 2D one on `main`.** Recommended: not yet. Review it first (steps below), and wait for the first real models.

## How to review it

1. Run: `node ~/.board/worktrees/board/town-view/themes/town/prototype/serve-town.mjs 4191` (an isolated copy of the board server with temp data; stop it with Ctrl-C).
2. Open http://127.0.0.1:4191/town/. Drag to pan, scroll to zoom, press D for the debug panel (frame rate, clearance, mover counts).
3. Click "Dialpad" and "My tools" at the top left, then click a dot on the inset map at the bottom right to glide to that town.
4. Click "Play sample script": over 26 s a cabin becomes a town, a town goes stale and comes back, and a refresh sends the scheduled train. Lines appear in the debug panel's log.
5. Clicks on a building or telegram log the card link but stay on the page, because sample cards are not on the board. To follow them, open http://127.0.0.1:4191/town/?follow=1.

## What was built

Branch `town-view` in `~/.board/worktrees/board/town-view`, on top of the 2D phase:

| Commit | What |
| --- | --- |
| 516f096 | Baseline scene code and three.js 0.139.2 copied unchanged into `town/scene/baseline/` and `town/vendor/three/`, with SHA-256 hashes in `town/scene/SOURCES.md`. |
| d7334bb | `town/engine/region.js`: site rule, one-sided town plat, merge rule, stages, network. Property tests. Sample data version 2 (3 regions, 67 efforts). |
| 5b5d676 | The 3D page: terrain made in a worker and cached in IndexedDB, gray-box towns, movers, telegrams and cue lights, region switcher with counts, inset map, card clicks. |
| 05bde79 | Step 6: the 2D renderer, 2D terrain painter, pixel camera, plat and lot code, simulation, sprite assets and their checks are removed (26 files). |
| c98150a | Movers wait for free cells instead of overlapping (found by the new stress test); lanes stress test; card clicks keep the view. |
| a74f919 | Rivers run in valleys through the edge hills; the camera keeps the ground's edge out of view. |

How the decisions landed:

- **1. Models:** gray boxes until models arrive. Cue lights are separate pieces, drawn only while their state is true. The real asset is untouched.
- **2. One-sided streets:** buildings on the far side only. The near side has hitching rails, troughs, corral fence, wagons and crates. 15 sub-effort slots per town (largest effort today: 9).
- **3. Clicks:** same tab, after the camera view is written to the address (`#r=ada&x=…&z=…&k=…`), so Back returns to the exact view. Cmd, Ctrl or middle click opens a new tab.
- **4. Terrain:** generated in the browser from the region seed, in a worker, cached in IndexedDB under a key made from the layout.
- **5. Sites and merging:** 24-tile sites. No full marker. A full town merges its oldest pair of neighboring finished buildings into a brick block; if no pair is ready, the new effort gets a tent on the far margin. Nothing moves. Rule and tests: `docs/lot-allocation.md`, "Version 2".
- **6. Regions:** switcher at the top left with a vermilion count of needs-you items per region; inset map with the camera's footprint, click to glide.
- **7. Grid rings:** sites in rings around the seat with a small fixed offset per plot. Rivers run between rows of sites; roads cross them on bridges only where they really cross.
- **8. Seat:** the seat holds the town hall, courthouse (one figure per open decision), land office, telegraph office and post office (dead letters for unassigned cards). Orphaned branches are unregistered diggings at the region edge.
- **9. Supports:** proposal written (`docs/supports-proposal.md`); sample data only; board code untouched.
- **10. Stages:** railroad at 3 finished sub-efforts or 20 merged PRs, city at 10 or 80. The config agent (42 PRs) and Lint (23) are railroad towns.
- **11. Small and stale towns:** cabin, homestead, ghost (stale) and closed looks. Abandoned is not finished: a dropped effort is a garden, not a building.
- **12. Messages:** train on rail, stagecoach on road, then a runner to the lot.
- **13. Townsfolk:** 2 per live railroad town, city and seat (`townsfolkPerTown` in `town/config.js`).
- **Scene notes:** no grass motion; soft grass edges; banks stand about 1 m over the water so the camera hides the near shallows; stronger water color; submerged rocks; pine and aspen woods toward the edges; bridges only at real crossings.

## Checks

All browser runs: hidden headless shell, one at a time, hard timeout, closed in `finally`. Hardware: MacBook Pro, Apple M4 Pro (14-core CPU, 20-core GPU), 48 GB, WebGL through ANGLE on Metal. Scripts: `prototype/check-3d.mjs` (browser), `town/checks/*.test.mjs` (node). Raw numbers from the final run: `prototype/check-3d-results.json`.

| Check | Pass condition | Result |
| --- | --- | --- |
| Model manifest | 3 of 3 gray boxes pass `tools/validate-model.mjs` | 3 of 3 pass (draft horse, foundry, worker): all named nodes and clips found, grade 0 m, foundry porch 0.95 m of 1.0 m allowed, no cue colors in always-lit parts, scale 1.75 m withers and 1.76 m figure as declared. |
| Scene clearance | 0 intersecting, 0 off-surface, at 1 mm | Ada: 0 and 0 (3617 solids, 3540 bearings). Dialpad: 0 and 0 (3571, 3529). My tools: 0 and 0 (3235, 3186). The first run found 9 overlaps and 3 floating rocks; fixed (shared bridges, shared fence posts, rail offset beside the road, a tree gap). |
| Camera | Lens 30, tilt 50, azimuth 32; zoom 0.91 to 1.12 over 5000 inputs; pan never rotates | Read back 30, 50.000, 32.000. 5000 inputs (2720 zooms including wheel events of up to 1000 px, 2280 pans): zoom stayed 0.91 to 1.12. Largest rotation 3e-8 rad (float rounding). |
| Telegram | Same size at both zoom ends within 1 px; target at least 44 px; 0 px hop with reduced motion | Envelope 58.01 px wide at zoom 0.91 and 58.00 px at 1.12 (0.03 px apart). Button 76 x 72 px. Hop over 4 s: 0 px with reduced motion, 9.0 px without (so the check can fail). |
| Lots and sites | Property tests on the new layout | 5 of 5 pass, 400 seeds each; 66 merges and 18 tents exercised. Three deliberate breaks each fail a test (one needed a stronger test first; see `docs/lot-allocation.md`). |
| Lanes | Stress test on the new layout | All three regions, 4 workers per open effort (40 to 68) plus 24 messages at once, 400 s: 0 shared cells, all 24 messages delivered, every worker home, longest wait 35 s. The old traffic code failed the same test (709,752 overlap frames). |
| Main page | Main bundle byte-identical to `origin/main`; main page requests nothing under /town | Built `next/` from `origin/main` (7933ebe) and from `origin/main` merged with this branch: all 13 output files byte-identical (this branch changes nothing under `next/`). The main page made 5 requests, 0 under /town. |
| Terrain load (decision 4) | Under 1.5 s | Generated: Ada 348 ms, Dialpad 390 ms, My tools 356 ms; scene ready in 459 to 516 ms. From cache: 22, 61 and 23 ms; scene ready in 148 to 283 ms. |
| 60 fps | Steady during pan and zoom | 10 s of continuous pan and zoom on Ada. 1440 x 900 at 2x: 1197 frames, mean 8.36 ms, p95 9.2, p99 9.4, worst 16.8, 0 over 20 ms. 1440 x 900 at 1x: mean 8.34, p99 9.3, worst 16.5. 2560 x 1600: mean 8.33, p99 9.3, worst 9.4. About 840 draw calls and 840k triangles. Headless frames run at 120 Hz here, so every frame finished in about half a 60 fps frame. |
| Clicks | Same tab with saved view; Cmd or Ctrl click opens a new tab | Click on a building: same tab to `/#card=card-103`; Back returned to x 103.5, z 31.5, zoom 1.05, the same view. Cmd click: a new tab opened, this tab stayed. Telegram button: `/#card=card-117`. |

## Conflicts with the docs (decisions followed)

1. **Decision 10 and R7 (town plan).** R7 says an effort with no sub-efforts is a cabin or homestead. Decision 10 makes Lint, with 1 sub-effort, a railroad town, and an effort with no sub-efforts but 20 merged PRs also reaches railroad stage. I draw any effort with a sub-effort or past camp stage as a town.
2. **Decision 5 and L1 (lot rule).** L1 says state never moves a building. The merge rule reads closed-and-shipped and `closedAt`, so it needs `closedAt` to be set once (L2 above). Other state changes still move nothing; the test checks that.
3. **Decision 3 and sample data.** Same-tab clicks would leave the page for cards that do not exist on the board, so with sample data the page logs the link and stays unless the address has `?follow=1`. With live data it always follows.
4. **Plan step 1, "copy, then split".** I copied the baseline unchanged, then wrote the region scene as new modules that reuse its lighting, water, telegram and clearance code, instead of cutting the baseline script into parts. So the "split changed nothing" pixel proof does not apply and was not run. The baseline copy stays in `town/scene/baseline/` as the reference; nothing loads it.
5. **Plan step 2, models from manifests.** The page has no glTF loader yet. Gray boxes are drawn in code (`town/scene/buildings.js`), not generated from manifests with `tools/graybox-glb.mjs`. The validator check above runs on the manifests' own gray boxes.

## Not done

- Pixel proof of the baseline split (see conflict 4).
- glTF loading from manifests (see conflict 5).
- A smaller laptop: frame times were measured only on this M4 Pro. About 840 draw calls is the main risk on weaker hardware; the woods are the largest share.
- Wagons for merged PRs are not drawn; messages use train, stagecoach and runner only.
- Where several routes meet at a street end, rail lines cross without a switch piece, which looks busy.
- Live data: the page still runs on sample data only (as planned for this phase).
