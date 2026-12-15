# Town round 5: report

**TL;DR: Items 1 to 7 are built, and each has a check that fails on the old code and passes now. Item 8, item 9, the night plan (item 11) and lanes and yards (item 12) are written up as proposals. Tents wait on your pick of a spike signal. The baseline proof stays at 0.025% or less. At 2560 x 1600 frames average 11.0 ms with p95 17.1 ms. Open: cut-bank brows fail their check near the squared crossings, the asset bridge model is not used, panels cannot show question text, and night mode is not built yet.**

## What I need from you

1. **Look at the town on 4191** (it runs from this worktree):
   - **Rail:** rail now curves gently between depots, with buffer stops only at real ends and a switch where a line leaves a station.
   - **Bridges:** at the river, bridges cross at right angles on level decks, with gentle ramps.
   - **Grading:** Main Street's boardwalks run only along the built frontage and end in steps.
   - **Walkers:** townsfolk leave a door, walk the planks to another door, the depot or a step, and fade out there.
   - **Clicks:** click a building for its panel, then press Esc. Cmd-click a building to open its card in a new tab. Click a telegram to open its questions.
   - **Zoom:** scroll fully in to get the asset scene's framing.
2. **The comparison page** is `themes/town/compare/index.html`. Open it from disk (it is not in git). Part 4 is new: the shadow close-ups, before and after.
3. **Answer these** (my recommendation first):
   1. Spike signal for tents: a branch whose name starts with `spike/` is a tent. I sent the findings to t1. Recommended: the prefix only.
   2. Approve `construction-and-events-proposal.md`. It has six questions of its own, each with a recommendation, and still needs the text of item 9 after "Walkers and birds".
   3. Bank brows: fix them with the bank strip mesh at the end, as decided in round 4, and accept the failing check until then. Recommended: yes.
   4. Bridge model: ask the asset agent for a modular level bridge: a deck section, a bent and an abutment. Recommended: yes.
   5. Night mode: build it once the night plan is approved and the asset agent's lit materials arrive. Recommended: yes. I can build the moon and shadow rig before the materials, if you want it sooner.

## Numbers per item

All numbers come from hidden headless runs on port 4192 (1440 x 900 unless a row says otherwise). "Old" means the commit before the change. Each check is a part of `themes/town/prototype/check-3d.mjs`.

### 1. Real models (commits 47d0e5c, b6d4900, 222d8e3)

- Every built lot gets its storefront model: 24 in ada, 7 in dialpad, 8 in tools. 0 misses, 0 models scaled, and each one sits inside its lot.
- Staked lots, scaffolds, tents and merged brick blocks stay gray, on the footprint of the model they will get.
- Built is provisional until the item 8 thresholds are approved. For now a lot gets its model once its effort has a merged PR.
- Storefront meshes in ada went from 382 to 208.

### 2. Camera against the asset scene

| | Asset scene.html | Town, default view | Town, fully zoomed in |
| --- | --- | --- | --- |
| Lens, tilt, azimuth | 30, 50, 32 | 30, 50, 32 | 30, 50, 32 |
| Distance | 75 m | 181.5 m (one whole plot fits, the round 3 rule) | 75 m |

- The fix: zoom used to narrow the lens (down to 11 degrees, a flat telephoto look). It now moves the camera, so the lens stays 30 degrees at every zoom. Fully zoomed in matches the asset framing on all six numbers.

### 3. Rail as a network

| Measure | Old (ada) | New: ada / dialpad / tools |
| --- | --- | --- |
| Minimum curve radius | 4.8 m | 24 / 60 / 60 m |
| Sharpest turn within 6 m | 90 degrees | 14.2 / 5.4 / 5.4 degrees |
| Grade along the bed | (no bed) | 2.17 / 2.13 / 1.87% (limit 2.4%) |
| Station track level | (no stations) | flat: 0 m rise |
| Buffer stops at true ends | none | ada: 3 stops, all at true ends; none elsewhere |
| Lines depot to depot | none | all (ada 2 lines, 3 depots) |

### 4. Bridges (commit f0464c7)

| Measure | Old | New |
| --- | --- | --- |
| Off perpendicular | up to 38.1 degrees (rail), 19.6 (road) | 0 to 6 degrees |
| Deck below bank height | up to 2.43 m (rail), 1.05 m (road) | 0 (deck 0 to 0.54 m above) |
| Deck spread (not level) | | 0.03 m or less |
| Dip toward the water | 0.75 to 3.15 m | 0.04 m or less |

- Each river now turns square to its bridges.
- Decks run level from bank to bank on bents spaced 3 m apart or less, with ramps at 1 in 10.
- Two road crossings within 9 m share one bridge.

### 5. Grading and shadows (commits f0464c7, 65c7a38)

| Measure | Old | New: ada / dialpad / tools |
| --- | --- | --- |
| Rise under a building | up to 0.92 m (cabins), about 0.3 m (town lots) | 0 m |
| Road grade over 5 m | 15.4% | 9.18 / 9.52 / 9.13% (formed at 8%, limit 10%) |
| Road cross slope | 21.1% | 3.55 / 2.81 / 2.36% (limit 6%) |
| Boardwalk ends at a step or the crossing | walks ran the full plat width into grass | 12/12, 8/8, 8/8 |
| Street ends that meet nothing | 7 | 0 |

The shadow box is now fitted to the view, with a 2048 map (it was a fixed 192.5 m box at 4096):

| At 2560 x 1600 | Old | New |
| --- | --- | --- |
| Shadow box, zoom 1 | 192.5 m (the view's far corners fell outside it, so they had no shadows) | 177 x 155 m, covers the whole view |
| Shadow box, fully zoomed in | 192.5 m (the view used 7% of it) | 80 x 71 m (the view uses 48%) |
| Shadow texel | 4.7 cm | 3.9 cm zoomed in, 8.6 cm at zoom 1 |
| Frames: mean, p95, p99 | 12.1, 17.4, 24.8 ms | 11.0, 16.9, 18.0 ms |

The close-ups are on the comparison page, part 4. Fully zoomed in, the shadows are the same and a little crisper. At zoom 1 there is no visible difference.

### 6. Walkers (commit 5ec5b65)

Each region ran for 90 s of simulated time, with a worker sent to a lot and back and a runner sent from the seat.

| Measure | Old: ada / dialpad / tools | New |
| --- | --- | --- |
| Pops (appearing or vanishing at full opacity) | 213 / 121 / 142 | 0 |
| Jumps over 0.6 m in one 0.05 s step | 1 each (89 m: drawn at the origin for a frame) | 0 |
| Walking off the planks | 34 / 23 / 26% | 0% |
| Trips not starting at a door or the depot | 32 / 22 / 24 | 0 |
| Trips not ending at a door, the depot or a step | 26 / 18 / 20 | 0 |
| Trips ending where they started | 0 / 1 / 0 | 0 |

- **Townsfolk:** each trip goes from a door or the depot, over the walks (crossing only at the plank crossing), to another door, the depot or a walk-end step. A trip to a saloon ends through its batwing doors. The doors no longer loop a customer on their own.
- **Workers:** they fade in at the town's west step, or at the depot when the runner came by train. Leaving, they fade out at the nearest step.
- The lanes unit test now lays out walks and doors too: 8/8 pass, 0 shared cells.

### 7. Clicks (commit 1d1c9b8)

Why clicks did nothing: with sample data, the card link was only logged unless the address had `?follow=1`.

| Check (real mouse and keys) | Old | New |
| --- | --- | --- |
| Points 8 px outside a building's outline that open it | 0 of 12 | 12 of 12 |
| One click opens the panel with the snapshot's facts | no panel | name, State, Merged PRs and card link match |
| Esc closes the panel | (no panel) | yes |
| Cmd click opens the card in a new tab, and this tab stays | nothing | `/#card=card-100` in a new tab |
| Open card, then Back returns to the same view | | same x, z and zoom |
| A telegram opens the panel on its questions | nothing | Open questions row marked, link to the decision card |

The panel shows only snapshot fields: State, Open questions, Merged PRs, Workers, Part of, Sub-efforts, Started and Closed.

### 8, 9, 11, 12, and tents

- **Items 8, 9 and 11:** `construction-and-events-proposal.md` has the lot-state thresholds with the exact board fields, the event table with a limit for each event, and the night plan, including the color check against the amber cue.
- **Item 12:** lanes and yards are folded into `ambient-buildings-proposal.md`. That file's tents line waits on the spike signal.
- **Tents:**
  - No effort field marks a spike. The deprecated stream `tier: spike` is set on 0 of 41 streams.
  - Branch names do mark spikes: 2 of 110 branches start with `spike/`.
  - I recommended the `spike/` prefix, and no code has changed.

## Whole-run results

- **check-3d, all parts:** every part passes except `world.banks`. The parts are load, camera, plot fit, world, telegram, models, rail, bridges, grading, walkers, shadow, fences, props, figures, reduced motion and clicks. Load clearance is 0 penetrations and 0 unsupported.
- **Unit tests:** 8 of 8 pass.
- **Baseline proof:** 0.025% (wide), 0.004% (town) and 0.002% (water). The limit is 0.5%.
- **Frames, 10 s of panning and zooming in ada** (load average about 11 from other processes during the run):

| Viewport | Mean | p95 | p99 | Over 20 ms | Draw calls |
| --- | --- | --- | --- | --- | --- |
| 1440 x 900 at 2x | 11.0 ms | 17.0 ms | 18.1 ms | 5 of 911 | 900 |
| 1440 x 900 at 1x | 10.8 ms | 17.0 ms | 18.3 ms | 6 of 929 | 899 |
| 2560 x 1600 at 1x | 11.0 ms | 17.1 ms | 18.5 ms | 8 of 911 | 924 |

## Open differences

- **Bank brows:** the check fails, with 0.31 of cut banks dark against a target of 0.4 (it measured 0.455 in round 3).
  - All 13 cut-bank samples in the default view now sit 8 to 22 m from the two squared crossings, where the river runs straight and its banks are graded road approaches.
  - It came with items 4 and 5: I got the same result with the old shadow code and without the walker change.
  - Recommended: the bank strip mesh, kept for last as decided in round 4.
- **Frames:** p95 is 17.0 to 17.1 ms, just over one 60 fps frame (16.7 ms). 99% of frames are under 18.5 ms, and fewer than 1% are over 20 ms. The machine was under load during the run, so a quiet rerun should come in lower, but I have not measured that.
- **Asset bridge not used:** timber-road-bridge is a humped 4.6 m span with a deck about 1.5 m up. Our spans run 10 to 14 m bank to bank and must be level, and models are never scaled, so the bridges are built from code: deck, bents, cribs and railings.
- **Questions in the panel:** the snapshot carries a count of open questions, not their text. A telegram therefore opens the panel with that row marked and a link to the decision card.
- **Open card with sample data:** the link goes to `/#card=<id>` on the board. The sample's card ids do not exist on the review server's empty board, so that page shows no card. `?follow=0` keeps the town page and only records the link.
- **Night mode:** not built yet. The plan is in the proposal file. It waits on your approval and on the asset agent's lit materials, whose names I have not guessed.
- **Back-street lots:** workers reach them along street 2, which has no boardwalk.
