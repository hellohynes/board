# Brief: town 3D, round 2 (Joshua's review of the first 3D build)

You are the town builder (plain Dialpad login, Opus). The first 3D build is done: read `report-build-3d.md` first, then `notes.md`, `docs/3d-merge-plan.md`, `docs/movement.md`, `docs/choreography.md`, `docs/lot-allocation.md`. Work folder `~/notes/sessions/2026-12-13/board-skin/`. Code worktree `~/.board/worktrees/board/town-view` (branch `town-view`, head `a74f919`, local only). Do not edit `~/notes/board`, `~/.claude`, or the asset agent's source folder (read-only).

A review server for Joshua runs from `prototype/serve-town.mjs` on port 4191 (a separate terminal, not yours). Do not stop it. Test your changes on port 4192 with your own copy of the server and stop that one when done. It reads the worktree, so Joshua may see your changes live on 4191: keep commits small and the page working at each commit.

## Joshua's words, in order

### Part 1: do this before anything else

> Before anything else: this scene looks like a regression from the asset agent's scene (no forests, flatter water and lighting). The merge plan's first step was to bring that scene in unchanged and prove it with an image comparison. Confirm whether that happened. If not, do it now, then layer the regions, towns and lots on top. Send the comparison images.
>
> Also from these screenshots:
> - Roads must not follow the grid. The grid sets town positions only. Roads are rutted tracks that follow the terrain and curve toward the next town.
> - Rail needs steel rails, dark timber ties and a gravel bed, continuous.
> - No evenly repeated props: vary wagons and crates, group them near buildings, leave gaps.
> - Fences are continuous runs enclosing something (corral, yard, field), not floating segments.
> - Fix the pale blotches on the water.

The chief's answer to "did it happen": **no**. Your first report says the pixel proof was not run, because the region scene was written as new modules that reuse some baseline code instead of splitting the baseline script. Say so plainly in your report, then:

1. **Prove the baseline.** Render the asset agent's own scene (the copy in `town/scene/baseline/`, loaded as the asset agent loads it, its own baked valley and assets from the read-only source folder) at fixed camera views, in the hidden headless browser. Render your page at the same views and the same lighting. Compare them side by side and as a difference image. List every visible difference: forests, water look (color, flow, shallows, shine), lighting, shadows, sky, grass.
2. **Bring the baseline look in unchanged.** Water, lighting, shadows, sky, grass and forests must match the baseline at the same views. Where the cause is that the region scene replaced a baseline module with a new one, switch back to the baseline module and adapt your layout to feed it. Do not reimplement what the baseline already does. Terrain is still generated in the browser from the seed (an earlier decision), so the ground shape differs; everything drawn on top of it must match in kind.
3. **Image comparison output.** Write PNGs to `~/notes/sessions/2026-12-13/board-skin/compare/` (baseline, region page, difference, for at least 3 views: a wide view, a town close view, a water close view) and a self-contained page `compare/index.html` that shows each trio, with a short caption of the remaining differences. Make the page reachable on the 4191 server if it serves the folder, otherwise say how to open it. Joshua asked for images, so images are right here; the numbers go in the report too (mean pixel difference per view).
4. **Then the other items of this part:**
   - Roads: the grid sets town positions only. Roads are rutted tracks that follow the terrain and curve toward the next town. Wheel ruts, uneven edges, no straight grid lines.
   - Rail: steel rails, dark timber ties and a gravel bed, continuous (no gaps between segments, bends keep the bed).
   - Props: no evenly repeated wagons or crates. Vary type, rotation and size, group them near buildings, leave gaps. Use a seeded random so a town looks the same each visit.
   - Fences: continuous runs that enclose something (corral, yard, field). No floating segments. Every fence ends at a post and closes or meets a building or a gate.
   - Water: remove the pale blotches. Find the cause (a texture, a blend, a flow field edge) and say it.

Write an interim report `report-round-2-part-1.md` when Part 1 is done, with the numbers and the images listed, and `hc send t1 "town round 2 part 1 done"`. Then go on to Part 2 without waiting.

### Part 2: the next round

> Good progress, and 60 fps holding is great. Next round:
>
> Movement and figures
> 1. Ambient walkers move along boardwalks, parallel to the street, crossing only at crossings. Agents heading to a lot may cross directly.
> 2. No frozen figures: every figure has idle variants (shift weight, look around, talk, sweep, check a watch).
> 3. Building actors: each finished building gets 1-2 work stations playing loops (foundry smith with sparks, shopkeeper sweeping, telegraph operator at the key, depot hand loading, saloon doors). Ambient figures never carry a cue color: agents have lit turquoise eyes, ambient workers dark eyes. Animate only figures in view.
> 4. Play the new horse clips with gait speed matched to ground speed, so hooves don't slide, and idles when wagons stop.
>
> Roads and crossings
> 5. The through road is a defined rutted track leaving town in both directions, not one large dirt patch.
> 6. One crossing per road. If the ford and bridge serve the same road, keep the bridge and drop the ford, or move the ford to a separate minor road.
> 7. A ford keeps the water flowing across it: shallower, lighter, bed visible, riffle lines over the stones. No hard edges where the river meets the gravel. Wheel ruts come down one bank and climb the other, connected to its road. Fix the dark smudge on the bank.
> 8. Place the bridge aligned with its road, with approach ramps from each bank. Keep a small clear zone of trees and props at bridge ends and along roads.
>
> Trees
> 9. Full tree models for near and mid distance. Flat stand-ins only at the far edge of the view.
> 10. Render each stand-in from its real 3D model at the fixed camera angle and lighting, so it matches the full tree.
>
> Keep reporting fps after each change.

Notes for Part 2:
- Items 3 and 4 use the asset agent's models and clips. If a model or clip you need does not exist in the source folder, draw a gray stand-in, add it to `docs/asset-agent-requests.md`, and say so. Do not invent animation for a real model.
- The cue-color rule is a hard rule: ambient figures never carry a cue color. Add a check that fails if one does.
- "Animate only figures in view": add a check that counts animated figures out of view (must be 0) and the animated figures in view.
- Part 1 items on roads and Part 2 items 5 to 8 overlap: do them together, once.
- Items 6 and 7: write down which roads have crossings today and which one you kept, per region.

## Checks and numbers

Keep every check from the first build green (clearance 0 and 0 at 1 mm, camera, telegram, lanes, main bundle byte-identical to `origin/main`, terrain load under 1.5 s). Add: the image comparison (Part 1), the cue-color check, the out-of-view animation check, a check that no road follows a grid axis for more than 3 tiles, a check that every fence run is closed or meets a post or building. **Report the frame rate (mean and p99, 10 s of pan and zoom, same method as before) after Part 1 and after each item of Part 2**, in a table. Stay at 60 fps or say what broke it.

## Rules

- Hidden headless browsers only (Playwright headless shell), one at a time, hard timeout, kill your own processes by pid. No visible windows. Cap memory: one browser or test process at a time; stop your own servers when done.
- Small local commits on `town-view`; do not push. Never `git add -A`; never stage `opencode.json`.
- Do not ask Joshua anything. Questions go in the report with your recommended answer.
- Plain, terse, American spelling, no em dashes. No agent attribution anywhere.

## Report

Write `report-round-2.md` at the end: bold TL;DR, what I need from you, what changed per item (his item numbers), checks with numbers, fps table, conflicts, what is not done. Then `hc send t1 "town round 2 done, report written"`.
