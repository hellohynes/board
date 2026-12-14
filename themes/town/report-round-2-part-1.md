# Town round 2, Part 1: baseline proof, region on the baseline kit, roads, rail, props, fences, water

**TL;DR: The merge plan's pixel proof did not happen in round 1. The region scene was written as new modules that reused some baseline code; it did not split the baseline. It now splits the baseline: the asset agent's scene drawn from the split modules matches its own packed page to 0.033%, 0.016% and 0.010% mean difference in the three views (same 41 draw calls, 413,888 triangles, same tree counts). The region page now draws its ground, water, light, sky, grass, meadow, groves, forest stands, pines, reeds and stones with those modules. Roads wander and curve, rail has a gravel bed, ties and steel rails, props are grouped and varied, and every fence run is closed with a gate. Every old check still passes, and frames hold at mean 8.3 ms, p99 9.3 ms.**

## What I need from you

1. **Open the comparison page** and say whether the region rows read as the same world as the baseline. Open it from disk with `open ~/.board/worktrees/board/town-view/themes/town/compare/index.html`. Port 4191 does not serve `themes/`.
2. **Region framing:** at the same zoom value the region camera shows less ground than the asset agent's camera, so objects look about 1.4 times larger. It follows the round 1 camera rules (lens 30, tilt 50, zoom 0.91 to 1.12). Recommendation: keep it. Changing it would move every check that reads the camera.

## 1. The plain answer

The merge plan said to split the asset agent's scene into modules and prove the split with pixel comparisons before building on it. That proof was not run in round 1. The region scene was new code that borrowed pieces of the baseline (some functions and colors). Its lighting, ground shader, grass density, water fields and tree placement were its own, which is why it looked like a step back from the asset agent's scene.

## 2. Proof of the baseline split

Method: `prototype/compare-baseline.mjs`. A hidden headless shell loads the asset agent's packaged page (`foundry-valley.zip` from 13:04, unpacked to `baseline-snapshot/`). It also loads the same scene built from the split modules in `town/scene/kit/`. Both use the same assets, a pinned clock (12.0 s), moving pieces hidden, a 1456 x 819 viewport and pixel ratio 1.

| View | Mean difference | Pixels over 32 levels | Draw calls | Triangles | Trees (ponderosa, lodgepole, fir, aspen; far cards) |
| --- | --- | --- | --- | --- | --- |
| wide | 0.033% | 0.079% | 41 / 41 | 413,888 / 413,888 | 52, 75, 66, 69; 234 (both) |
| town | 0.016% | 0.041% | same | same | same |
| water | 0.010% | 0.026% | same | same | same |

Pass is a mean difference under 0.5%. What remains is the telegram card and a few signs anti-aliased one pixel differently.

## 3. Differences found between the old region page and the baseline, and what happened to each

| Difference | Cause | Now |
| --- | --- | --- |
| Forests | Region placed its own tree mix at its own density | Baseline woodlands, pines and forest stands in seeded 24 m chunks, at the baseline's per-square-meter densities. Groves grow behind lots and along lines, not on lots or streets |
| Water color, flow, shallows, shine | Region water shader with its own colors and a different field encoding | Baseline water shader and field encoding (r = .5 + distance/3.6, g = depth/1.3, b = ford) |
| Pale blotches on the water | The old shader mixed toward pale gray-green by the field's blue channel, and the generator filled that channel with a random rock mask | Gone: blue now carries only the ford mask, and the ford gets the baseline's riffle style with a soft rim |
| Lighting and sky | Own sun, fill and sky values | Baseline `setSky`, `addLights` and town grade |
| Shadows | Shadow box of ±48 m, soft and blurry | Baseline ±35 m box (70 m), following the view with texel snapping |
| Pixel ratio | 1.65 | Baseline cap of 1.25 |
| Grass | 17 times sparser than the baseline | Baseline tries per square meter, tinted by the meadow field |
| Ground | One baked color texture at 42 cm per texel: blurry, no ambient occlusion, no bump | Baseline baker recipe run per pixel in the ground shader from three data textures, with horizon occlusion, contact shading and bump from height |

## 4. Region against baseline, image numbers

The ground under the two is different by design (the region's is generated from its seed), so these numbers measure difference, not error. Mean difference per view:

| View | Round 1 region | Now | Mean RGB baseline | Mean RGB region |
| --- | --- | --- | --- | --- |
| wide | 21.4% | 21.9% | 126.7 / 136.4 / 75.4 | 152.3 / 152.9 / 94.1 |
| town | 20.3% | 20.2% | 135.1 / 137.5 / 76.7 | 176.8 / 161.8 / 105.7 |
| water | 17.1% | 20.5% | 142.6 / 152.9 / 81.4 | 123.7 / 141.5 / 81.9 |

The water view moved up because its frame now holds rail, groves and their shade where it used to hold only flat meadow. Remaining differences, captioned on the page:

- **Relief.** The baseline view is a valley whose hills shade themselves. The region is a gentle plain in full sun, so it reads lighter.
- **Tree count per view.** A town-center view has fewer trees than the baseline's tightly packed valley.
- **Bank brow.** The baseline carves a dark cut under a grass lip. The region's land grid is 1.5 m, too coarse for a brow under a meter wide.
- **River shape.** The baseline has a pond, creek and sand bars in one frame. A region river is one wide channel.
- **Buildings.** The region still draws gray boxes; model loading from manifests is not done.

## 5. Roads, rail, props, fences, water (brief items 5 to 9)

- **Roads.** The grid sets town positions only. Routes wander by a position-based function, so legs that share a corridor share one track. The wander fades on streets and near river crossings. Routes keep clear of town cores and step 1.6 m off rail. Streets wander gently over tens of meters and narrow into the tracks that leave town (half width 4.6 to 1.75 m, two wheel lanes to one). The ruts are the baseline's shader. Check: the longest run within 2 degrees of a grid axis is 3.98 m (ada), 5.98 m (dialpad), 7.91 m (tools); the limit is 9 m (3 tiles). Town streets are exempt.
- **Rail.** A continuous gravel bed (2.6 m top, 3.6 m foot) that follows bends, dark timber ties every 0.6 m, and two unbroken steel rails. On a bridge the deck carries the ties. A buffer stop closes each siding end that meets no other rail: 4 in ada, 2 in dialpad, 2 in tools.
- **Crossings.** One per line per river. Roads and rail get bridges lined up with their own line, with ramps at most 1 in 6 and a clear zone at each end. Trails ford unless a bridge is within 14 m.
  - ada: road bridges at (69.9, 69.7) (two roads and trail 2 share it) and (144, 69.8); rail bridge at (76.5, 70.2); ford at (-0.2, 68.6) for trails 3 and 4.
  - dialpad: road bridges at (-71.5, 68) and (71.2, 69.1) (trail 2 shares the second); ford at (0.2, 70.6).
  - tools: road bridges at (72.8, 68) and (143.7, 70.8); ford at (0.5, 70.1).
- **Props.** Grouped at street-1 lot frontages with gaps (34% of spots left empty). The kinds are a freight wagon with its load, a hitching rail with trough and barrel, a yard of crates and barrels, and at most one corral per town. Size and turn vary. Placement uses a seeded random, so a reload draws the same props.
- **Fences.** Posts at most 2.4 m apart with shared corner posts and two rails. Every run is closed and has a gate between two taller posts. Check: ada 2 runs, dialpad 5, tools 5; all closed with a gate; 0 open runs.
- **Water.** Baseline shader and encoding; see section 3 for the pale-blotch cause.

## 6. Checks

| Check | Result |
| --- | --- |
| Pixel proof | Pass: 0.033%, 0.016%, 0.010% (limit 0.5%) |
| Clearance at 1 mm | 0 penetrations, 0 unsupported in all three regions (8,194, 8,207 and 7,119 solids) |
| Camera | Lens 30, tilt 50, azimuth 32 read back; zoom held at 0.91 to 1.12; rotation 3e-8 rad over all inputs |
| Telegram | Size held within 0.03 px across zoom; 0 px hop with reduced motion (9 px with full motion) |
| Lanes (unit tests) | 8 of 8 pass |
| Clicks | Cmd-click opens a new tab; a plain click opens the card; back restores the view |
| Main bundle | Byte-identical: `next/` built from `origin/main` (7933ebe) and from `origin/main` merged with this branch gives the same 121 files |
| Terrain load | 353 to 383 ms generated in the browser, 16 to 23 ms from cache (budget 1.5 s). Scene ready in 1.1 to 1.2 s. One cold first run took 1,084 ms after the terrain version change; three runs since were in range |
| Network (new) | Pass in all regions: no road on a grid axis over 9 m, 0 town-core intrusions, road to rail at least 4.29 m, no line crosses a river twice |
| Fences (new) | Pass: every run closed or attached; 0 open runs |
| Image comparison (new) | See sections 2 and 4 |

## 7. Frame rate

The same method as round 1: 10 s of continuous pan and zoom on ada, headless shell at 120 Hz, M4 Pro.

| Viewport | Frames | Mean | p95 | p99 | Worst | Over 20 ms | Draw calls | Triangles |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1440 x 900 at 2x | 1195 | 8.37 ms | 9.2 | 9.4 | 25.5 | 1 | 127 | 800k |
| 1440 x 900 at 1x | 1199 | 8.34 ms | 9.2 | 9.3 | 16.6 | 0 | 128 | 800k |
| 2560 x 1600 | 1199 | 8.34 ms | 9.1 | 9.3 | 10.7 | 0 | 89 | 768k |

Round 1 was mean 8.3 ms, p99 9.4 ms at about 840 draw calls. The first run in this round, with the countryside built a whole chunk per frame, gave p99 25 ms and 8 to 20 frames over 20 ms. Chunks now build in steps (plan, each grove, plants, meadow paint, grass in two halves, flowers, rocks) within 2 ms a frame, and show when done. After a jump (10 or more chunks missing), the budget rises to 12 ms a frame. Measured on three jumps: 23 to 33 chunks filled in 0.47 to 0.86 s, with the worst frame 21 to 31 ms during the fill.

## 8. Images

All are in `themes/town/compare/`. The PNGs and `index.html` are kept out of git (about 30 MB in all); regenerate with `node prototype/compare-baseline.mjs 4192 ada` then `node prototype/compare-page.mjs`.

- `index.html`: the self-contained page (images inlined, 7.8 MB).
- Proof: `proof-{wide,town,water}-{packed,split,diff}.png`.
- Region: `{wide,town,water}-{baseline,region,diff}.png`.
- Numbers: `stats.json`, `proof-inventory.json` (committed).

## 9. Commits (local on `town-view`, not pushed)

`784e13e` baseline refresh, `d5a9017` move to `themes/town`, `9474381` kit split and proof, `0664b79` region on the kit, `7919328` roads, rail, crossings, props and fences, `5c63cb1` chunk steps, buffer stops and fence check, `c093e5b` groves behind lots, fast fill after jumps and gentle street wander, `27389ba` compare page.
