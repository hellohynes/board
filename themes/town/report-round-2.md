# Town round 2: report

**TL;DR: Part 1 (baseline proof) and Part 2 (items 1 to 10) are done, with four gray stand-ins where the asset agent has no model or clip yet. People and horses are the asset agent's own worker and draft horse, playing its clips. Ambient walkers keep to boardwalks and cross the street only at the plank crossing. Agents walk straight to their lot. Finished buildings have 1 or 2 work stations: smith, sweeper, telegraph operator, depot hand, saloon doors. Walk clips run at ground speed (ratio 0.99), and horses idle when the coach stops. Stand trees are the asset agent's four tree models wherever the view can reach. At the far edge they are cards baked from those same models at the town camera's angle and light. Every check passes, including the new cue-color, out-of-view, fence and road checks. Frames hold at a mean of 8.3 to 8.4 ms and a p99 of 9.3 to 10.5 ms (the display's 120 Hz floor is 8.3 ms), also at the heaviest tree view.**

## What I need from you

1. **Look at the town on 4191.** It is live from this worktree. Three things to try:
   - Pan along a main street: walkers stay on the boardwalks, and a few cross on the planks at the cross street.
   - Zoom into a finished building: a sweeper, a smith with sparks, or a figure stepping through the door.
   - Pan to the south edge of ada (`#r=ada&x=39&z=227&k=0.91`): the forest there is full tree models, with cards beyond.
2. **Model files in git (5.2 MB).** I copied the asset agent's worker, horse, desk, anvil and four tree models into `town/assets/models/` and committed them. The town server cannot serve the asset agent's folder, and the page has to work on its own. Recommendation: keep them committed and recopy when the asset agent ships new versions.
3. **Reduced motion.** With the system's reduced-motion setting on, figures hold a settled pose. Workers appear at their lots instead of walking, and townsfolk do not start trips. That conflicts with "no frozen figures". Recommendation: keep it this way. The setting asks for no motion, and the figures still differ in pose, so the scene does not look stopped.
4. **Region framing** (from Part 1, still open). At the same zoom, the region camera shows less ground than the asset agent's camera. Recommendation: keep it.

## Changes per item

**Part 1** is in `report-round-2-part-1.md`. The proof still passes after Part 2: 0.036%, 0.009% and 0.004% mean difference (limit 0.5%). There are 41 draw calls and 413,888 triangles in both.

1. **Boardwalks and crossings.**
   - Each town past the camp stage, and the seat, gets a plank boardwalk on both sides of its main street, built in 3 m sections that follow the ground. There are 9 sections in ada and 6 each in dialpad and tools.
   - Each town has one plank crossing at the cross street.
   - Ambient walkers use one-way lanes on the boardwalks, parallel to the street. They cross only at the crossing, on about one trip in three.
   - Agents walking to or from a lot take a straight path from the street, which can cross it directly.
2. **No frozen figures.**
   - Townsfolk walk a trip, then stand for 3 to 9 s, then walk again. While standing they play `wait-blink` or `sweep`, with varied phase and speed.
   - Run workers hammer and leads wait.
   - The check found 0 frozen figures in view in all regions.
   - The asset agent has no idle clips yet: shift weight, look around, talk and check watch are missing. They are request 7 in `docs/asset-agent-requests.md`.
3. **Building actors.**
   - Each finished building gets 1 or 2 stations. A second one is added when the building is wider than 5.5 m, or by chance.
   - **Smith:** the asset agent's anvil plus the `hammer` clip. Sparks fly at the clip's `hammer-hit` event. The sparks are a gray-box stand-in drawn in code (request 10).
   - **Sweeper:** the `sweep` clip.
   - **Telegraph operator:** the desk's `key-down` clip, kept in step with `tap-telegraph`. Only the seat's telegraph office has one.
   - **Depot hand:** `load-crate`, then a rest of 1.4 s. One per platform, at its east end.
   - **Saloon doors:** `walk-through-doors`, with gray stand-in leaves swung at the clip's `door-open` and `door-shut` events (request 9).
   - Counts: ada has 37 stations (17 doors, 12 sweep, 4 smith, 3 depot, 1 telegraph), dialpad 14 and tools 15.
   - Stations sit at the porch edge. Further back, the porch roof hid them from the camera.
   - Agents have the worker's lens lit turquoise. Ambient figures keep the model's dark lens.
   - Figures out of view do not advance their animation.
4. **Horse gait.**
   - The walk clip's speed is ground speed divided by the clip's own speed (worker 1.26 m/s, horse 2.0 m/s, from the asset agent's model files). Measured clip speed against ground speed in steady travel: ratio 0.99.
   - Below 0.15 m/s for 0.4 s, people switch to `wait-blink`. Horses cycle `stand-idle`, `idle-graze`, `idle-stamp` and `idle-ear-flick`. A forced 4 s stop switched to `stand-idle`, then back to a matched walk.
   - Message runners use `walk` at 2.06 times speed until there is a `run` clip (request 8).
5. **Through road.** Done in Part 1. Streets narrow into wandering two-rut tracks that leave town both ways. The longest stretch along a grid axis is 3.98 m, 5.98 m and 7.91 m (limit 9 m).
6. **One crossing per road.** Done in Part 1, and checked again. Where a ford and a bridge served the same road, the bridge was kept: trails ford unless a bridge is within 14 m.
   - ada: road bridge at (69.9, 69.7), shared by two roads and trail 2 (trail 2 uses it, so it has no ford); road bridge at (144, 69.8); rail bridge at (76.5, 70.2); ford at (-0.2, 68.6) for trails 3 and 4.
   - dialpad: road bridges at (-71.5, 68) and at (71.2, 69.1), which trail 2 shares (trail 2 uses it, so it has no ford); ford at (0.2, 70.6) for trails 3 and 4.
   - tools: road bridge at (72.8, 68), shared by two roads and trail 2 (trail 2 uses it, so it has no ford); road bridge at (143.7, 70.8); ford at (0.5, 70.1) for trails 3 and 4.
7. **Ford.** Done in Part 1 with the baseline's ford style: shallow, light, the bed showing, riffles over the stones, and a soft rim. Wheel ruts come down one bank and climb the other. I looked at the fords in ada and dialpad again for this report: no dark smudge on either bank.
8. **Bridge.** Done in Part 1: lined up with its own road, ramps no steeper than 1 in 6, and a clear zone at each end.
9. **Full tree models near and mid distance.**
   - Groves and pines near towns were already the asset agent's 3D woodland from Part 1.
   - Forest stands (ponderosa, lodgepole, Douglas fir and aspen; about 3,100 per region) now use the asset agent's four tree models, instanced per species. This covers every stand within 58 m across and 52 m back or 36 m forward of the view's center, which is the ground the view reaches while panning.
   - Stands lie at the region edges. At the town center none are near; at the south edge of ada, 150 to 165 are full models.
10. **Cards rendered from the real models.**
    - At load, each species is rendered in four quarter turns into one texture. The render uses the town camera's fixed angle and the scene's own lights, with the same color grade applied on screen.
    - Each far tree uses the card for its own turn, sized and tinted like its model.
    - Cards against models in the same view (south edge of ada, sun shadows off on both, since the sun's 70 m shadow box never reaches the far edge): 7.2% of pixels differ by more than 24 levels, with a mean difference of 4.4 of 255. Most of that is where overlapping crowns sort differently.
    - Before the grade was applied to the cards, they read lighter and greener than the models.

## Checks

| Check | Result |
| --- | --- |
| Pixel proof (Part 1) | Pass: 0.036%, 0.009%, 0.004% (limit 0.5%), 41 draws and 413,888 triangles in both |
| Region against baseline | 22.0%, 20.7%, 20.6% mean difference, in line with Part 1 (the towns are the difference) |
| Clearance at 1 mm | 0 penetrations, 0 unsupported in all regions (8,310, 8,266 and 7,182 solids) |
| Camera | Lens 30, tilt 50, azimuth 32; zoom held at 0.91 to 1.12; rotation 3e-8 rad over 5,000 inputs |
| Telegram | Size held within 0.03 px across zoom; 0 px hop with reduced motion |
| Clicks | Cmd-click opens a new tab; a plain click opens the card; back restores the view |
| Lanes (unit tests) | 8 of 8 pass. The traffic test now passes plain stand-in figures, because the real ones need a browser. Its townsfolk count is 0, because ambient walkers need boardwalks and the test layout has none |
| Main bundle | Byte-identical, unchanged since Part 1. No file outside `town/` and `themes/town/` changed since the verified build, and nothing in `next/` reads them. `origin/main` is still 7933ebe |
| Terrain load | 367 to 382 ms generated (budget 1.5 s); scene ready in 1.14 to 1.21 s cold, 1.24 to 1.34 s on reloads at other views. Tree setup takes 20 to 23 ms of that |
| Network | Pass: longest grid-axis run 3.98, 5.98 and 7.91 m (limit 9 m); 0 town-core intrusions; road to rail at least 4.29 m |
| Fences | Pass: ada 2 runs, dialpad 5, tools 5; all closed with a gate; 0 open |
| Cue color (new) | Pass: 0 ambient figures or station effects within 60 levels of the agent, work or needs-you color. Agents lit: 10 of 10, 11 of 11, 7 of 7. A test that set the sparks to the needs-you color gave 4 hits, so the check catches it |
| Out-of-view animation (new) | Pass: 0 animated out of view in all regions. In view and animated: 15 of 62 figures (ada), 15 of 35 (dialpad), 18 of 32 (tools); 0 frozen in view |

The image comparison page is regenerated with `node prototype/compare-baseline.mjs 4192 ada`, then `node prototype/compare-page.mjs`. Open `themes/town/compare/index.html` from disk. The PNGs and `index.html` stay out of git (gitignored, about 30 MB).

## Frame rate

Method: 10 s of continuous pan and zoom on ada, headless shell at 120 Hz, M4 Pro. A 120 Hz display has a floor of 8.33 ms a frame, so means at that floor show headroom, not a limit.

| After | Viewport | Mean | p99 | Over 20 ms | Draw calls | Triangles |
| --- | --- | --- | --- | --- | --- | --- |
| Part 1 | 1440 x 900 at 2x | 8.37 ms | 9.4 | 1 | 127 | 800k |
| Part 1 | 1440 x 900 at 1x | 8.34 ms | 9.3 | 0 | 128 | 800k |
| Part 1 | 2560 x 1600 | 8.34 ms | 9.3 | 0 | 89 | 768k |
| Items 1 to 4 (one commit) | three viewports | 8.33 to 8.35 ms | 9.3 to 9.4 | 0 | 211 to 212 (2560: 90) | not recorded |
| Items 5 to 8 | no code change in Part 2 | same as Part 1 | | | | |
| Items 9 and 10, town center | 1440 x 900 at 2x | 8.34 ms | 9.4 | 0 | 224 | 821k |
| Items 9 and 10, town center | 1440 x 900 at 1x | 8.34 ms | 9.3 | 0 | 223 | 821k |
| Items 9 and 10, town center | 2560 x 1600 | 8.43 ms | 10.5 | 3 | 103 | 760k |
| Items 9 and 10, south edge (150 to 165 tree models) | 1440 x 900 at 2x | 8.36 ms | 9.4 | 1 | 126 | 1.78M |
| Items 9 and 10, south edge | 1440 x 900 at 1x | 8.33 ms | 9.3 | 0 | 125 | 1.77M |
| Items 9 and 10, south edge | 2560 x 1600 | 8.35 ms | 9.3 | 0 | 113 | 1.83M |

At 2560 at the town center, an earlier run on the same commit gave p99 9.3 ms with 0 frames over 20 ms, so that row varies between runs. Draw calls rose from about 128 to about 223 with figures: each figure is its own skinned mesh. Everything stays well inside 60 fps (16.7 ms).

## Conflicts

- **Reduced motion against "no frozen figures."** See question 3.
- **"Saloon doors"** has no saloon building in the data, so the doors station goes on any finished building that has a doorway. That gives 17 in ada. If saloons should be the only ones, it needs a building kind for them.
- **Stations under porch roofs.** "Each finished building gets 1 or 2 stations" met the porch roof, which hides anything more than about 1 m deep on the porch from the fixed camera. Stations stand at the porch edge or on the ground in front.
- **Spark color.** The stand-in sparks were orange at first. They did not fail the cue check (on screen they read as light orange, not vermilion), but they were close enough in hue to be confused with the needs-you cue. They are pale yellow-white now. The cue check now also covers the needs-you color and the station effects.

## Not done

- **Asset requests 7 to 10** (in `docs/asset-agent-requests.md`): worker idle clips, a run clip, a batwing door model, and a spark effect. Until they arrive, the town uses the stand-ins named there.
- **Buildings are still gray boxes.** Not in this brief. The asset agent has no building models yet.
- **The old painted stand cards** (`forest.meshes`) are still built and then hidden. Removing them would trim the load a little. Next small cleanup.
- **The figure check saw 0 horses in view** in its three sample views; the coach was elsewhere. Horse gait and idles were checked with a separate scripted run (ratio 0.99; idle on stop).
- **FPS per item for items 1 to 4** is one measurement, because the four items landed in one commit.

## Commits (local on `town-view`, not pushed)

Part 2:
- `1cc826e` figures, boardwalks, crossing, stations, gait, figure checks
- `11da83e` asset requests 7 to 10
- `450ae19` tree models and baked cards
- `60a1d5f` traffic test stand-ins and full check results
- `1f6b069` comparison stats
- `f350075` wider cue check and pale sparks
- `d26b72c` check results
- `c89b0aa` frames check start view

Notes: `6ca30fe`.
