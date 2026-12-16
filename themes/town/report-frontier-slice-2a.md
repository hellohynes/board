# Frontier slice 2a: draw-call cut and the day f11 run

**TL;DR: Draw calls in the frontier sample drop from about 1,200 to about 430 a frame, and main-thread CPU per frame from 7.7 ms to 2.6 ms. The day f11 run (60 s at 2560 x 1600, holds, pans, a train arriving over the bridge) now passes: 100% of intervals at or under 16.7 ms in two of three runs. The third run had one 67 ms interval at 59.8 s, when the machine's load jumped from 8 to 26; no frame's own CPU or GPU work came near it. Before the cut, the same run passed in none of three (93 to 99%). The look is unchanged (0.04 to 0.08% of pixels differ, from grass sway). /town's checks match HEAD.**

## What I need from you

1. **Count day f11 as met?** Recommended: yes. Every after run is at 99.96% or better, and its worst real frame of work is 9.2 ms CPU and 21.7 ms GPU. The one 67 ms interval came from outside the page. Confirm with night once the night rig exists.
2. **The country dressing (grass, flowers, rocks) is now half the draws.** It is the shared /town code that round 7 kept as built. Recommended: leave it; nothing in the day run needs it.
3. **Where the train arrival lives.** It is in the run's harness (`prototype/check-f11.mjs`), not on the page. Recommended: keep it there until rail events are wired, after the town structure decision (Addendum 8).

## What changed

**The draws came from building parts, not walks or props.** A one-frame breakdown at 2560 (default view):

- **Before:** 1,183 draws.
  - Building models: 555 instanced parts. 262 of them were the same glass: each model splits its windows across about nine equal materials.
  - The two code-built wagons: 38 draws each.
  - Walks, props and foundations were already instanced per kind, at 1 to 6 draws each.
- **After:** 448 draws.
  - Buildings and props: a few dozen.
  - The shared country dressing: 262 main-pass and 146 shadow-pass calls, now the largest share.

**The cut** (`town/scene/storefronts.js`, `town/scene/frontier/page.js`):

- **Parts merge by look.** A model's materials that match in every setting count as one: its dozen glass materials become one part. This is shared with /town and changes no pixel.
- **Textures are shared by image content.** The package embeds the same wood, iron, brick and limestone images in up to 99 files. Each image is now uploaded once: the frontier page goes from 685 textures to 288.
- **The frontier bakes its placements.** Nothing on the page moves yet, so every placed model goes into world space and is merged per look across models in 64 m cells, so a cell off screen is still culled. Each look's color moves into vertex colors, which shades exactly the same (three multiplies map, color and vertex color). It is opt-in (`bake` option), and /town's instancing and ghost tint are untouched.
- **Wagons merge per material:** 2 draws each instead of 38.

Models are not scaled. Geometries on the frontier page: 1,551 to 1,118. Triangles at the default view: 2.19 M to 2.14 M.

## The f11 run (`prototype/check-f11.mjs`)

**Setup**

- 2560 x 1600, day.
- A 10 s warm-up running the same script, after compiling every material.
- Then 60 s measured.

**Script**

| Time (s) | What happens |
|---|---|
| 0 to 5 | Hold on the default view |
| 5 to 14 | Pan along Main Street |
| 14 to 17 | Hold at the east end |
| 17 to 20 | Pan to the river bridge |
| 20 to 45.8 | Follow the train in |
| 45.8 to 50.8 | Hold on the stopped train |
| 50.8 to 54.8 | Zoom in |
| 54.8 to 58.8 | Pan back |
| 58.8 to 60 | Hold |

**The train**

- The package's consist: engine, tender, freight car, coach, freight car, coach (39 m).
- Rest pose, with the wheels not turning.
- It enters past the east edge (x 180), crosses the rail bridge and stops 3 m inside the platform's west end: 274 m in 25.8 s, at 15 m/s braking at 1 m/s².
- It sits on the rail heads: formation + 0.53 m, or deck + 0.25 m on the bridge.

**Measured per frame**

- The interval between frames.
- **CPU:** main-thread time for the scene's own work: the dressing update, placing the train and submitting the render.
- **GPU:** time from `EXT_disjoint_timer_query_webgl2` around each render, with 0 disjoint results.
- Draws and triangles, and the load average every 5 s.
- The headless shell runs frames at 120 Hz (8.3 ms), so "missed" here means an interval over 16.7 ms (slower than 60 fps).

**Before and after** (the same script; files swapped between runs only; times in ms):

| Run | Load | Within 16.7 | Missed | Over 33 | Interval p95 / p99 / max | CPU mean / p95 / p99 / max | GPU mean / p95 / p99 / max | Draws (mean) |
|---|---|---|---|---|---|---|---|---|
| Before 1 | 9 | 99.15% | 60 | 0 | 9.0 / 16.7 / 25.4 | 7.7 / 9.4 / 10.4 / 26.1 | 8.5 / 11.5 / 13.1 / 21.5 | 1,198 |
| Before 2 | 28 to 33 | 93.31% | 436 | 0 | 17.0 / 18.1 / 25.3 | 8.8 / 10.6 / 11.7 / 28.2 | 9.4 / 12.8 / 13.8 / 19.6 | 1,197 |
| After 1 | 8 to 26 | 99.96% | 3 | 1 | 9.0 / 9.3 / 66.9 | 3.0 / 4.0 / 5.4 / 9.2 | 8.4 / 11.0 / 12.4 / 21.7 | 427 |
| After 2 | 32 | **100%** | 0 | 0 | 9.9 / 10.2 / 10.4 | 2.9 / 3.6 / 4.9 / 7.3 | 8.3 / 11.7 / 12.3 / 18.2 | 427 |
| After 3 | 9 to 7 | **100%** | 0 | 0 | 9.7 / 10.2 / 10.4 | 2.6 / 3.2 / 4.6 / 8.7 | 8.0 / 10.1 / 10.5 / 14.2 | 427 |

- **Earlier script:** two before runs and one after run used a slightly earlier version of the script, which started the train at 22 s and cut off the final hold. The befores were 94.29% (6 over 33 ms, worst 165 ms) and 99.61%; the after was 100% (worst 10.4 ms).
- **The machine was never quiet:** the load average stayed between 7 and 33.
- **What changed:** CPU fell by two thirds, and that is what removed the missed frames. GPU time is about the same before and after, at 8 to 9 ms mean and 10 to 13 ms p95.

**After 3 by phase** (`check-f11-results.json`): every phase is at 100% within 16.7 ms, and the worst interval is 10.4 ms.

- CPU p95 is 2.7 to 4.6 ms; the pans cost the most, from dressing updates.
- GPU p95 is 7.3 to 10.9 ms; the views of the bridge and river cost the most.
- Draws range from 234 to 471 across the run; triangles from 1.27 to 2.95 M.

## Checks

- **check-3d** (/town, all parts): every flag matches HEAD. The three false flags are the known ones: `world.banks` (bank strip mesh, kept last) and `bridges.ada` and `bridges.tools` (the road approaches fixed with the trunk build). Region draws at 2560: 808 to 768. Results file restored.
- **check-frontier:** all parts pass.
- **Page probe at 1440 and 2560:**
  - 0 errors.
  - Stage ledger: 10 on reload, 0 added, the same stages, and the edited city stage kept.
  - Pan probe: 99.9% within 16.7 ms, 441 draws.
- **Pictures:** before and after differ in 0.04 to 0.08% of pixels, scattered grass blades (wind sway timing). My own pictures are in `~/notes/sessions/2026-12-15/town/review-images-frontier-slice-2a/` and are not for review: use the live page.

## Not done (held per the order)

Night rig and the night f11 run, figure and horse animation, wagons and telegraph, rail bridge and rail approaches. Next per Addendum 8: the town structure proposal (proposal only).
