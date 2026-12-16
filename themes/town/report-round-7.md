# Town round 7: report

**TL;DR: The three junctions are under the 10% limit. The frame budget is built: dress chunks build in pieces of 2 ms or less, one piece per frame while panning, and no scenery fills in on screen. But p95 at 2560 x 1600 is still about 17 ms with or without it, so the target is not met. The bank check still fails with embankments counted apart (0.19 against 0.4), so the bank strip mesh stays last.**

- **Junction grade:** fixed with the smallest change (below). ada 8.81%, dialpad 9.09%, tools 8.91% (were 13.22, 10.72 and 13.58).
- **Frame budget:**
  - Built. 99.9% of about 20,500 pieces take 2 ms or less.
  - Before and after are the same within noise. The machine never got quiet: the load average stayed between 14 and 25.
- **Banks:** 21 cut samples, brow share 0.19 (target 0.4). FAIL. The 4 embankments now count apart, as you said.
- **Rail bridge and trunk:** not touched.

## What I need from you

1. **Nothing to look at for the junctions:** the fix is grading only. The roads at each bridge now come off the town's flat ground at 9% or less.
2. **Answer these** (my recommendation first):
   1. **Frame target.** p95 is about 17 ms before and after the budget, under load 14 to 25. The chunk pieces are no longer the cost: they stay under 2 ms. The rest of each frame is drawing (about 800 draw calls and 2.3 million triangles at 2560). Recommended: keep the budget as built, rerun the before and after when the load is under 6 and report it in the slice 1 report, and treat draw calls as the next cut after slice 1.
   2. **Bank strip mesh.** Your rule: drop it if the remaining banks pass, keep it last if not. They do not pass. Recommended: keep it last; no change now.
   3. **Embankment checks.** You said embankments are judged by their own checks (1 in 2 slope, smooth, no gouge). The bridges check already measures them, and two road approaches still fail it, unchanged since round 6: ada's spill slope 0.85 and side slope 0.59, and tools' spill slope 0.60 (limit 0.5). Recommended: fix them with the trunk work, since the same approaches change there.

## Numbers

All runs are hidden headless runs on port 4192. Before and after frames ran against frozen copies of the page on ports 4193 and 4194, so files under the review server on 4191 were never swapped.

### Junction grade (commit 7329e23)

- **What changed:**
  - The road approaches read the road's level by distance along the road (it was read by point index, which drifted near the pads).
  - The town pad gets a 1 m rim. A road point regrades only if it is past that rim and at least 1 m clear of every lot. This is the smallest change that keeps the bridge roads at 8% and lets the branch roads leave the pad gently.
  - The terrain version is now terrain-55.
- **New grades** (browser grading part, all PASS):

| Region | Road grade (was) | Cross slope (was) | Worst rise under a building |
| --- | --- | --- | --- |
| ada | 8.81% (13.22%) | 3.48% | 0.144 m (unchanged) |
| dialpad | 9.09% (10.72%) | 2.95% (9.61%) | 0.017 m |
| tools | 8.91% (13.58%) | 2.10% | 0.061 m at tl-cos |

- **One regression found and fixed on the way:** the first version lifted the ground 0.33 m under the tools tl-cos lot, which sits 0.2 m inside the pad edge. The 1 m lot clearance fixes it.

### Frame budget (commit 7ae288b)

- **What changed:**
  - Woods, plants, grass, flowers and rocks now build as step generators: one grove, one clump group, one strip of grass at a time.
  - The country drives them one piece per frame while panning, at 2 ms per frame. After a jump (the view moved a chunk or more) it still fills at 12 ms a frame, because one slow frame beats seconds of bare ground.
- **Pieces** (after, three runs): 20,487 to 21,510 pieces per run; over 2 ms: 23, 10 and 10 (0.05 to 0.11%). The longest single piece measured 23.5 to 26.5 ms, in grass and woods. At this load those are almost certainly the process being descheduled, since the median piece is far under 1 ms.
- **Before and after at 2560 x 1600** (`FRAMES_VIEWPORTS=2560 check-3d.mjs frames`, 10 s pan and zoom each, runs alternated):

| Run | Load (1 min) | Frames | Mean ms | p95 | p99 | Max | Over 20 ms | Draw calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| before 1 | 20.9 | 955 | 10.48 | 17.0 | 18.6 | 75.4 | 8 | 815 |
| after 1 | 20.5 | 879 | 11.40 | 18.0 | 32.2 | 76.3 | 20 | 812 |
| before 2 | 16.6 | 1028 | 9.73 | 16.7 | 18.1 | 84.8 | 5 | 778 |
| after 2 | 13.9 | 1007 | 9.93 | 17.0 | 18.5 | 92.5 | 9 | 792 |
| before 3 | 20.1 | 918 | 10.90 | 17.5 | 24.9 | 82.2 | 17 | 811 |
| after 3 | 25.5 | 945 | 10.59 | 17.8 | 25.1 | 83.6 | 16 | 816 |

- **Reading it:** the difference between before and after is smaller than the difference between two runs of the same build. This test pans gently in place, so it builds few new chunks. The budget matters on a long pan, which the edge fill-in check covers. The 75 to 93 ms worst frame is in every run, before and after.
- **Quieter rerun** (added after the report was sent, when the load fell; load 4.7 to 12.7, rising during the run):

| Run | Load (1 min) | Frames | Mean ms | p95 | p99 | Max | Over 20 ms | Draw calls |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| before 1 | 4.9 | 1089 | 9.18 | 16.7 | 17.4 | 68.3 | 4 | 794 |
| after 1 | 4.7 | 1080 | 9.26 | 16.7 | 17.6 | 75.2 | 5 | 775 |
| before 2 | 6.5 | 1073 | 9.32 | 16.7 | 18.0 | 66.7 | 4 | 772 |
| after 2 | 9.8 | 1099 | 9.11 | 16.6 | 17.7 | 67.8 | 5 | 788 |
| before 3 | 9.6 | 1066 | 9.38 | 16.7 | 17.7 | 66.8 | 5 | 772 |
| after 3 | 12.7 | 1103 | 9.07 | 16.6 | 17.7 | 67.0 | 5 | 787 |

  - Same conclusion: no measurable change in this test. Pieces over 2 ms: 3 of about 22,500 per run (0.01%). The longest single frame of country work while panning was 3.8 to 7.5 ms (one piece can start just under the 2 ms budget and run past it).
  - The 67 to 75 ms worst frame is in every run, before and after, so it is not the chunk builds.
- **Full check run** (all three widths, load 20 to 30): 1440 x 900 at 2x: mean 9.93, p95 16.9, p99 18.3. At 1x: mean 10.05, p95 16.8, p99 18.3. 2560 x 1600: mean 10.24, p95 17.1, p99 18.6, 808 draw calls.
- **Target:** p95 under 16.7 ms with headroom. **Not met** (16.7 to 18.0).
- **Why p95 sits at 16.7:** frame times come in steps of 8.33 ms (the headless browser runs at 120 refreshes a second). p95 at 16.7 to 18 means 5% or more of frames take two refreshes or a little over, not that the typical frame is slow (median 8.3 to 8.6 ms).
- **Late fill-in at the view's edge** (new check part `edgefill`, commit a4b44a9): four 4 s pans at 2560 x 1600, at 20 and 60 m/s, both directions. 44 chunks appeared during the pans, all outside the camera's view. **0 on screen. PASS.** Load about 21.

### Banks (commit 59b2b1f)

- Embankments now count apart from cut banks, as you said.
- ada, default view: 27 samples: 21 cut, 4 embankment, 2 other.
- **Brow share on cut banks: 0.19** (target 0.4). **FAIL.**
- Mean face to grass: 0.917.
- **Correction to round 6:** I wrote that the 15 approach samples were "mostly embankment faces". Only 4 of the 27 are embankments. The rest are real cut banks near the graded approaches, and those cut banks are what pulls the share down (round 6, without the approaches: 0.375 on 8 cut samples).
- So the bank strip mesh stays last in the plan.

### Everything else (full check-3d run, load 20 to 30)

- **PASS:** load, camera, plot fit, world (except banks), telegram, models, rail, crossings, grading, walkers, shadow, fences, props, figures, reduced motion, frames, clicks. No page errors.
- **Bridges: same failures as round 6.**
  - ada: road spill 0.85, side slope 0.59; the rail bridge on trail:2 18 degrees off perpendicular with a 0.28 m dip. That is B2, held for the trunk route.
  - tools: road spill 0.60.
  - dialpad passes.
- **Unit tests:** 13 of 13.
- **Baseline proof:** wide 0.008%, town 0.004%, water 0.002% (limit 0.5%). Counts and triangles unchanged.
