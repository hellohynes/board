# Town round 6: report

**TL;DR: The 2 m tile (A) is in. The road bridges, their approaches, the plank road crossings and the gray stand-in (B1, B3 road parts, B4, B5) are rebuilt, and each has a check that fails on the round 5 build and passes now. The rail bridge (B2) and the rail approaches wait for the trunk route. world.banks still fails with the approaches kept in, so the bank strip mesh stays last (C). A quiet 2560 x 1600 run gives p95 16.7 ms, not under the target (D). The trunk proposal (E) is written and waiting.**

## What I need from you

1. **Look at the town on 4191** (it runs from this worktree):
   - **Road bridges:** a straight, level deck of one width, with railings on both sides, bents at even spacing, an abutment at each end and a grassy embankment running up to it.
   - **Crossings:** where a road or trail crosses the rail, planks sit level with the rail heads and the road comes up to meet them. In each region one crossing sits right at a bridge end, and the deck runs onto the planks.
   - **Screenshots** (default camera angle, closer in, 1440 wide):
     - `~/notes/sessions/2026-12-14/town/review-images-round-6/bridge-road.png` (dialpad, dp-edit-hours bridge)
     - `~/notes/sessions/2026-12-14/town/review-images-round-6/crossing.png` (tools, the trail crossing at the tl-board bridge)
     - `bridge-rail.png` is not taken: B2 waits for the trunk route.
2. **Approve the trunk route** (`trunk-line-proposal.md`, five questions, each with a recommendation). B2 and the rail approaches start once it is approved.
3. **Answer these** (my recommendation first):
   1. **Embankments in the bank check.** Keeping the approaches in adds 15 samples, mostly embankment faces. B3 draws them as grassy fill, not a dark face. Should a graded embankment count as a cut bank (it then needs a dark brow) or be classed with sand bars as not cut? It stays in the sample count either way. Recommended: class it as not cut, since you said "An approach ramp isn't a cut bank".
   2. **Steep junction beside each bridge.** In each region a road leaves the town's flat ground right beside the bridge road. The bridge road is now held at rail height at the deck and comes down at 8%. The branch climbs 10.7 to 13.6% there (limit 10%; before B it was under 10% in ada and tools and 10.6% in dialpad). Recommended: leave it until the trunk is built, because the trunk moves that rail and the deck can then come down. If you want it now: move the branch about 5 m farther from the bridge (estimated from the 8% descent, not tried).
   3. **Frames: the first cut** (D below). Recommended: a per-frame budget for the dress chunk builds while panning. Say yes and I build it next round, before the night lights.

## Numbers per item

All numbers come from hidden headless runs on port 4192 (1440 x 900 unless a row says otherwise). Each check is a part of `themes/town/prototype/check-3d.mjs`. "Round 5" means the round 5 build (commit 85cf209), served on its own port with today's check.

### A. The 2 m tile (commit f7648fd)

- **Sites:** each site is 28 x 31 tiles (56 x 62 m, was 72 x 72). A square 48 m site does not hold a 12 m Main Street lot, a 9 m street 2 lot, the depot and the river gap, so the site is deeper than wide.
- **Lots:** 3 tiles (6 m), three to a block, 12 lots per town.
- **Default view:** it still fits one whole plot, with a 74 px margin at 1440 and 119 px at 2560. Fully zoomed in it is 75 m and matches the asset scene on all six camera numbers.
- **Frontage:** a storefront is now 57 to 61 px wide at the default view in 1440 (ada 57, dialpad 60.5, tools 61).
- **Proof and tests:**
  - The baseline proof passes, with a mean difference of 0.03%, 0.004% and 0.002% per view (limit 0.5%).
  - Unit tests pass, 8 of 8.

### B5. The gray stand-in (commit d1bcf24)

- **Why the check missed it:**
  - The check counted misses on lots only.
  - A block, one pick for several efforts on adjacent lots, was drawn as a gray box and never counted.
  - The seat's town hall and courthouse had models only at some stages, so they were gray boxes below city stage and were not counted either.
- **Fix:**
  - A block now draws one storefront model per 6 m lot.
  - The seat uses its two models at every stage.
- **Check:** `models` now fails if any gray stand-in is drawn, and if any block or institution pick has no model.
  - Round 5: fails. ada-byron's two blocks have no model, nor do the seat's town hall and courthouse in dialpad and tools.
  - Now: passes in all three regions (0 misses, 0 stand-ins).

### B1. Road bridges (commit 69efcea)

The deck is one rectangle at the level the terrain grades the approaches to. Both are computed by one shared function, so the deck and the ground agree. On it: two stringers, planks at an even pitch flush with the road, bents at most 3 m apart, an abutment crib at each end and railings on both sides.

| Check (`bridges`) | Round 5 | Now |
| --- | --- | --- |
| Deck width along the bridge | 4 to 4.45 m (ada-byron), 2.3 to 3.6 m (tl-plugins) | constant on every bridge (3.55 to 3.7 m) |
| Deck off the road's center | 0.42, 0.65, 1.13 m | 0.03 m or less |
| Railings on both sides | missing on one side (tl-board) | both, every bridge |
| Supports evenly spaced | 0 or 1 support (ada-byron, tl-board, dp-edit-hours), or gaps of 2.74 to 3.12 m | even on every bridge (largest spread 0.13 m) |

### B3. Road bridge approaches (commit 69efcea)

- **Shape:**
  - The road stays level out to the abutment and 4 m past it.
  - Under the deck end, the fill slopes 1 in 2 down to the water.
  - The embankment's sides fall 1 in 3 to the natural ground.
- **Drawing:** the fill is drawn as grass, with no dark bank face.
- **Close crossings:** roads that cross the river within 9 m of each other now share one straight crossing.
- **Walls:** where a pad or a rail bed sits inside the spill slope, the abutment is a 2 m deep wall that holds it.

| Check (`bridges`) | Round 5 | Now |
| --- | --- | --- |
| Spill slope under a deck end (limit 0.55) | 0.65 to 2.11 | 0.5 or less on 4 of 6 road bridges |
| Embankment side slope (limit 0.5) | up to 0.57 | 0.47 or less on 5 of 6 |

- **Still failing:**
  - **ada-config-agent:** spill 0.85, side 0.59, between a lot pad and the rail bed.
  - **tl-plugins:** spill 0.60.
  - **ada rail bridge:** 18 degrees off square and a 0.28 m dip. That is B2.

### B4. Road crossings (commit 69efcea)

- **Planks:**
  - A plank panel sits where a road, trail or track crosses the rail, at the crossed line's rail heads.
  - It reaches 2.6 m each side of the rail's center, over the road's width plus 0.5 m. On a slanted crossing it is longer, so it covers the road.
  - A dark underlay sits under the boards, and flangeways run beside the rails.
- **Ground:** graded up to just under the planks, then within 6% of them beyond.
- **Rails on their own grade:** the rails, ties and gravel bed now sit on the rail's planned ground level, not on the terrain. Before, the crossing fill lifted the gravel 14 cm above the rails.
- **Bridge ends:**
  - A deck that ends within 4 m of a rail is set level with its rail heads.
  - The planks run under the deck's end, so no ground shows between the two.

| Check (`crossings`, new) | Round 5 | Now |
| --- | --- | --- |
| Share of the crossing flush with the rail heads (within 0.03 m, at least 95%) | 0% at all 5 crossings | 96 to 100% |
| Ground at the planks' edge (within 0.08 m) | 0.53 to 0.77 m off | 0.07 m or less |
| Approach grade over 8 m (limit 10%) | up to 184% | 9.3% or less |

- **Rail check:** the rail grade is now measured on the rails as drawn. The bed's cross slope is skipped under crossing planks, where the `crossings` part measures it.
- **Result:** `rail` passes in all three regions.

### C. Bank brows (commit 6ca48a4)

- **Probe change:** the banks probe no longer skips river samples near a bridge.

| | Samples | Cut-bank samples | Brow share on cut banks (target 0.4) | Mean face to grass |
| --- | --- | --- | --- | --- |
| Approaches left out (before) | 9 | 8 | 0.375 | 0.857 |
| Approaches kept in (now) | 27 | 24 | 0.208 | 0.917 |

- **Result:** it fails either way, so the bank strip mesh stays last, as planned. The three views were not judged, since the check fails.
- **Question 3.1** above: the added samples are mostly grassy embankments.

### D. Frames, quiet run

- **Load:** the 1-minute load average was 20 when I started (the system's file-event and Sophos scanners, plus Chrome). I waited until it fell to 7.3; it was 7.7 after the run. Nothing else of mine ran.

| Viewport | Frames | Mean | p95 | p99 | Max | Over 20 ms | Draw calls | Triangles |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2560 x 1600 @1x | 1060 | 9.43 ms | 16.7 | 17.5 | 75.2 | 4 | 768 | 2.35 M |
| 1440 x 900 @1x | 1096 | 9.12 ms | 16.7 | 17.8 | 59.2 | 4 | 807 | 2.44 M |
| 1440 x 900 @2x | 1075 | 9.30 ms | 16.7 | 18.0 | 67.0 | 3 | 780 | 2.41 M |

- **Reading the numbers:** frame times come in steps of the display's 8.33 ms refresh. The median is one refresh (8.3 ms), so most frames fit. A p95 of 16.7 means at least 5% of frames miss one refresh. That is not under 16.7 with headroom.
- **Cuts, in order** (costs estimated, not measured):
  1. **Per-frame budget for dress chunk builds while panning (first).**
     - The run builds about 210 chunks while panning about 105 m.
     - A single step takes up to 7.1 ms for woods, 6.3 for grass and 4.5 for plants, inside an 8.3 ms frame.
     - Fix: split each step into pieces of 2 ms or less and build one piece a frame.
     - Cost: new ground fills in over a few more frames while panning. It should take most of the misses away.
  2. **Thin grass and flowers beyond the near ring.** Cost: a slightly sparser meadow at the default zoom.
  3. **Merge static props into fewer draw calls** (768 now). Cost: longer scene build and less fine-grained culling.

### E. Trunk line (commit 07a899d)

`trunk-line-proposal.md`, with drawings for all three regions:
- **Route:** one line edge to edge per region, 358 m, 1.5% steepest grade, 60 m curves.
- **River:** it crosses once on a straight in the empty east column, with the river's line swung about 22 m south there.
- **Nothing built.** Five questions, each with a recommendation.

## Full check run (final build)

- **Pass:**
  - load (0 penetrations, 0 unsupported)
  - camera and plot fit
  - models
  - rail and crossings
  - walkers, shadow, fences, props and figures
  - reduced motion, telegram and clicks
  - world, except banks
- **Fail:**
  - **bridges:** the three leftovers in B3.
  - **grading:** the junction grades in question 3.2. dialpad's 9.6% road cross slope at dp-data-model was already failing before round 6.
  - **world.banks:** C.

## Known issues

- **Rail beside the ada-byron bridge.** The ada rail line "trail:2" crosses the river right beside the ada-byron road bridge, at a different level on each bank. Its curve and dip are B2. The trunk replaces this line.
- **Cabins:** still one per region, with no model, listed apart in the models check.
- **Scaffolding:** camp-stage construction scaffolds stay gray boxes by design, until construction states are built.
- **Dress steps:** dress chunk steps can take longer than one frame while panning (D).
