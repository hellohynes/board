# Town round 3: report

**TL;DR: All round 3 items are done and measured, and so are the two later items (model sync script, reduced-motion rules). The region opens on the asset agent's framing: the whole seat plot with country around it. Rivers now bend, pond and narrow. Roads bend and climb hills, rail has a gravel bed with steel rails, props are spaced unevenly, every fence holds something, and walls turned from the sun are darker. Every check passes, the baseline proof stays under 0.5%, and frames average 10.5 to 12.8 ms. Two differences are only partly closed: bank brows (dark on about half the cut banks at the default view, none in the closer water view) and scale (baseline buildings and trees look larger at the same framing).**

## What I need from you

1. **Look at the town on 4191** (live from this worktree, default view):
   - The seat's whole plot fits with country around it. The river beside it bends into the open south side, with brown cut banks on the far bank and sand on inner bends.
   - Pan north: hills carry trees and a little pale rock, not gray patches. Roads bend around hills instead of running the grid.
   - Zoom in on the station: gray gravel bed, light steel rails over dark ties. The corral holds a grazing horse, the field holds crop rows.
   - Turn on the system's reduced motion setting and reload: no trains or coaches run, and figures hold still.
2. **The comparison page** is at `themes/town/compare/index.html` (open from disk, 8 MB, not in git). Each view has a row of numbers, baseline against region, and captions that say what changed. It does not fully match yet: see "Open differences".
3. **Answer questions 1 to 4** at the end. Each has my recommended answer.

## Changes per item, with numbers

All numbers come from hidden headless runs on 4192 at 1440 x 900 at the default view, unless a row says otherwise. Each "before" number is from the last round 2 commit, or from the round 3 commit just before the fix.

### 1. Comparison, per captioned difference

| Difference | What I changed | Before | After | Baseline |
| --- | --- | --- | --- | --- |
| Relief (p95 to p5 height in view) | Hills rise away from plats and rail; rows sit on benches | 2.48 m | 10.1 to 10.3 m | 5.45 m (wide view) |
| Pale rock on hills | Rock follows height scaled by the relief ratio (0.55) | 7.3% of land | 2.4% | 3.0% |
| Tree cover (% of screen) | More forest on hills, then thinned to stay near the baseline | 11.6% | 14.1% (checked: 11.5 to 16%) | 11.5% (12.6% at 1456 x 819) |
| River shape (sinuosity over 60 m windows) | Bends use whichever side has room. Only lots, streets, sidings and routes block a bend, not a plat's empty margin (that margin had held the river straight in a 14 m gap between two towns) | 1.002 (river) | 1.27 (river), 1.39 (creek) | about 1.12 (creek path, same windows) |
| River width and ponds | Ponds where there is room; narrow at crossings | 7.2 m everywhere, 0 ponds | 7.2 to 33.2 m, 2 ponds per river | pond and narrow creek |
| Bank brow (cut banks darker than their grass) | Dark earth face under the grass lip, wider on cut banks; sand bars on inner bends | brow share 0.263 (all banks) | 0.46 of 11 cut banks at the default view; 0.5 of 4 (town view); 0 of 14 (water view) | dark cut brow |

The comparison page has a row per view (wide, town, water) with these numbers for both sides, plus the region-wide shapes.

### 2. Roads, rail, props, fences, water

| Item | Cause found | Fix | Before | After |
| --- | --- | --- | --- | --- |
| Roads read as grid lines | Routes ran the tile axes; ruts drew across side-by-side routes | 110 m bends plus a lean off the hills; side-by-side routes share one surface; ruts only on a road's own surface | 17.9% of route length on the tile axes | 11.8% (check: at most 14%) |
| Rail bed invisible | Gravel bed triangles were wound backwards and culled | Rewound; gray gravel; rails 0.1 m steel | bed saturation 83 (tan ground showing through), rails darker than ties (74 vs 99) | saturation 36 (check: under 45), rails 140 over ties 127 |
| Evenly spaced wagons and crates | Fixed gap and no limit per kind | Uneven gaps (35% long, 9 to 20 m), caps per kind, no two neighbors of one kind | up to 3 wagons in a town; 1 / 2 / 0 same-kind neighbor pairs (ada / dialpad / tools) | 1 wagon; 0 / 0 / 0 |
| Open fence runs | Fences enclosed nothing | Every fence is closed and holds crops or a grazing horse | field and corral fences held nothing | every fence holds something (check fails on an empty one) |
| Pale water patches | A ford's water film went clear over pale gravel | Fords keep water color over a darker bed | ford 183 against open river 55 (3.3x) | 1.44 to 1.86x (check: under 2.2); pale share 0 |

### 3. Camera

- `FRAME` is now 2.75 and the zoom range is 0.9 to 2.75. The default view centers the seat plot by projecting its corners at ground height.
- Plot fit check (new): at 1440 x 900 the plot fits with 61 px to spare and covers 28.9% of the screen; at 2560 x 1440, 97 px and 26%. At zoom 2.75 it does not fit (-620 px), which shows the check can fail.
- Camera check: 5,000 inputs, zoom stays in 0.9 to 2.75, rotation drift under 3e-8 rad.

### 4. Lighting

- Built pieces get half the fill (`BUILT_FILL` 0.5) and 1.3x the sun. Contact shade sits under eaves (0.6 m band, up to 45% darker) and porch roofs (wall band 1 m, deck strip 0.8 m).
- Wall brightness, away from the sun over sunlit: ada 0.943 to 0.718 (sunlit 128 to 107, away 121 to 77); dialpad 0.83 to 0.623. The world check fails over 0.75.
- Asset agent: requests 11 to 13 in `docs/asset-agent-requests.md` ask for flat per-wall normals, baked contact shade or an aoMap, and no glossy or glowing wall materials. I only read its folder.

### 5. Proof and frames

- Baseline proof: 0.033%, 0.012% and 0.006% mean difference (limit 0.5%).
- Frames while panning (budget 60 fps, 16.7 ms):

| Viewport | Mean | p95 | p99 | Over 20 ms | Draw calls | Triangles |
| --- | --- | --- | --- | --- | --- | --- |
| Before the frame fixes, 1440 x 900 at 2x | 15.97 ms | 24.8 | 28.1 | 16% | 551 | 9.3M |
| 1440 x 900 at 2x | 11.18 ms (89 fps) | 17.2 | 19.3 | 0.8% | 644 | 3.0M |
| 1440 x 900 at 1x | 10.52 ms (95 fps) | 17.0 | 18.2 | 0.6% | 635 | 3.1M |
| 2560 x 1600 | 12.81 ms (78 fps) | 18.5 | 25.1 | 3.5% | 696 | 2.8M |

- The wider framing first cost 1,067 full tree models. Fixes:
  - Full tree models now cover a reach tied to zoom: the baseline's reach at full zoom-in, about the seat plot at the default zoom. Beyond that, cards baked from the same models and toned to match them.
  - Country chunks fill fast only after a real jump, not on every pan.
  - Grass builds in quarter steps.
  - Country stones use 12 x 8 spheres.
  - Result: 36 near models and 3.0M triangles.
- Two runs differ: one 2560 run gave p95 23.7 ms.

### Checks that would have failed before

New world rules:
- relief at least the baseline's;
- trees 11.5 to 16%;
- pale rock at most 4.5%;
- routes on the tile axes at most 14%;
- rail bed and rails;
- fords and pale water;
- cut-bank brow at least 0.4;
- river sinuosity at least 1.1, at least 1 pond, max width over 1.5x min;
- walls at most 0.75.

New check parts:
- plot fit;
- props (caps, same-kind neighbors);
- fences (hold something);
- reduced motion.

Every part passes. Two probes changed after I looked at what they sampled, so I state them plainly:
- **The water probe** counted grass and an autumn tree hiding the far river at the screen edge as "pale water". Pale now means light and near gray, as the old ford blotches were.
- **The bank probe** read its grass reference off trees and shadows (luma 33 to 209). It now draws land and water only. It counts cut banks apart from sand bars, since bars on inner bends are pale in the baseline too.

Other results:
- Load: terrain 445 to 526 ms, scene 1.43 to 1.64 s; 0 penetrations, 0 unsupported.
- Network check passes. Unit tests 13 of 13. Clicks, telegram size (0.10 px across the zoom range) and figures pass.

## The two later items

**Model sync script** (`themes/town/tools/sync-models.mjs`):
- `node tools/sync-models.mjs 2.0.0` unpacks `town-models-2.0.0.zip` from the asset agent's folder, read only (`--from <zip>` takes another), and runs the 2.0.0 validator on every model the town uses.
- On any failure it copies nothing. On success it copies the models and writes `town/assets/models/VERSION` with the pack version, the zip's sha256, the validator result and a hash per file.
- I ran it: 8 of 8 manifests pass, and `worker.glb` changed from the hand copy. Figures and load checks pass with it.
- The folder is 5.0 MB. LFS is not needed; the script prints the LFS proposal if the folder passes 50 MB.

**Reduced motion:**
- An arriving agent fades in at its lot (0.45 s); a leaving one fades out.
- A message's train, coach or runner trip runs without being drawn, so the delivery shows only as its marker or state change.
- Figures hold their pose, and smoke stays a still plume (already the case in round 2).
- The new check part `reduced` measures this. Before: 0 fade frames (a pop) and the vehicle drawn for a frame. After: 46 fade frames from opacity 0, 0 trips drawn (1 started), 0 animated figures.

## Open differences (not closed)

- **Bank brow:** dark on 46% of cut banks at the default view, but 0 of 14 in the closer water view. The baseline carves a cut under a meter wide; the region's land grid is 1.5 m, so a sharp brow cannot be drawn in the ground texture. Closing it takes a thin bank strip mesh along cut banks (about a day). Measure it with the same cut-bank probe at all three views.
- **Scale at the same framing:** a region town is about 2.5x the baseline's town in meters, so at the agreed framing its buildings, trees and figures look smaller. Options are in question 1.
- **Relief** is about twice the baseline's (10.1 m against 5.45 m). The brief asked for at least the baseline's.
- **Cards** read flatter than the models up close, though their mean color matches within about 15%. They only show beyond the model reach.
- **Rut lines** on streets are closer to the baseline's style but still visible as faint lines at the default view.

## Questions (my recommended answer first)

1. **Scale.** Keep the 3 m tile and the plot-fits framing until real buildings arrive, then judge. The other option is a 2 m tile, so a plot is 48 m and buildings read larger at this framing. That moves every lot and route and reruns every check.
2. **Relief.** Keep about 10 m: the hills give roads something to bend around. Or cap it near 7 m to sit closer to the baseline.
3. **Bank brow.** Build the bank strip mesh next round (about a day).
4. **Frames at 2560.** Accept p95 18.5 ms. Or halve the shadow map (4096 to 2048), which I expect to bring p95 under 16.7 ms at some cost to shadow edges.

## Commits

Small local commits on `town-view`, from `997b623` to `0032570`, not pushed. `opencode.json` was never staged.
