# Merging the 3D scene into /town

**TL;DR: The asset agent's 3D sample becomes the renderer for /town: its lighting, terrain and water shaders and camera are copied unchanged, then split into parts, and the 2D canvas renderer is removed. The town plan, lot rule, movement, choreography and sample data stay; the simulation stays in tiles and one bridge converts a tile to 3 m. Models arrive with a new manifest (schema 2.0.0) that a validator checks against the actual glTF file. Gray boxes stand in until each model arrives. Nothing is built yet.**

## What I need from you

1. **D1. Replace the 2D schema with model manifest 2.0.0.**
   - **Recommended:** withdraw the pending 1.1.0 proposal (mover directions and terrain color ramps no longer apply in 3D) and adopt 2.0.0 (`schema/town-model-2.0.0.schema.json`). 1.0.0 stays as the record of the pixel set.
   - **What 2.0.0 holds:** the model file (glTF), footprint in tiles, anchor, facing, frontage, states, animation clips, and named attach points for markers and cue lights, as asked. Details are in `schema/README.md`.
2. **D2. "Street facades face the camera" means one-sided streets.**
   - **Recommended:** every building's front faces the camera, so a street has buildings on its far side only, and its near side is the worn edge fading into grass. A town that needs more lots gets a second street behind the first; at the camera's 50 degree tilt a two-storey row hides only about 4 m of ground behind it, less than the 13.5 m street, so the second street shows over the first row's roofs.
   - **Effect on the town plan (R3 in `town-plan-2.md`):** a 24-tile site holds two streets of 8 lots, 16 lots, so 15 sub-efforts instead of 31. Today's largest effort has 9.
   - **Alternative:** buildings on both sides, with the near side showing its back to the camera, as in the sample's note. That keeps 31 but breaks the rule for half the town.
3. **D3. How a click opens the card.**
   - **Recommended for now:** the click goes to `/#card=<id>` in the same tab, which is how the board already opens a card from a link. The town saves its camera position, and Back returns to the same view. The main page does not change.
   - **Later:** the card over the town itself needs the board's card drawer split into a part /town can load, which changes the main bundle; I will bring that to you separately. An embedded frame is not possible: the main page forbids framing (`frame-ancestors 'none'`).
   - **Which card:** the telegram opens the effort's open decision card; a building opens the effort's own card (cards carry the effort's stream id). With sample data, the click is recorded in the debug panel and nothing opens.
4. **D4. Terrain for a whole region.**
   - **The baseline bakes its 88 m valley offline:** 9.0 MB of height and water data plus 7.6 MB of ground color. A region of 15 towns is 360 m across, about 17 times the area, so baking at the same detail would be about 280 MB per region.
   - **Recommended:** generate each region's terrain in the browser at load, with the same terrain and water code, in a background worker, on a coarser grid with the fine detail in the shader. I will measure and report the load time against a 1.5 s budget.
   - **Alternative:** bake each region at build time at lower detail, and rebake whenever a town is added.

## Plan

1. **Copy, then split.** Bring the baseline's scene code, telegram marker, clearance check, terrain and water code and textures into `town/scene/` unchanged, with a file of source paths and SHA-256 hashes. three.js stays at the baseline's version (0.139.2) for the merge; an upgrade is a separate step later. Every asset is its own file loaded only by /town, not packed into one 34 MB page. Then split the one script into renderer and lighting, camera, terrain and water, dressing (grass, plants, woods, rocks, smoke) and markers. Proof that the split changed nothing: a hidden headless capture of the baseline view before and after, compared pixel by pixel.
2. **Swap the hard-coded street for the plan's layout.** Sites, town plats and lots come from the site rule and lot rule. A tile (u, v) is (3u, 0, 3v) m, with +X along the street and +Z toward the camera, which matches the baseline's axes. Models load from their manifests; a missing model is a gray box written from its manifest (`tools/graybox-glb.mjs`).
3. **Movement.** The rules stay; the numbers are reset for 3 m tiles and a 4.5-tile street: walker 1.3 m/s, runner 2.6 m/s, wagon and team 2 m/s, train 12 m/s cruising. Wagons use one street lane each way; walkers use boardwalks and crossings; horses are draft size (withers 1.6 to 1.9 m, checked).
4. **Markers.** Start from the baseline telegram, which already keeps a fixed screen size, sits by the roofline, has a real button and stops moving under reduced motion. Add the vermilion ring with an outward ripple every few seconds, a hop about every 1.5 s with a pause and slight squash, a faint shadow on the roof, a count on the seal and a 44 px click target. Amber and turquoise lights stay small and steady at their attach points.
5. **Clicks.** One adapter takes an effort id and opens its card (D3). Buildings are picked by ray, markers by their button.
6. **Retire 2D.** One commit removes the canvas renderer, the 2D terrain painter, the pixel camera, the sprite assets and their checks.

## Checks (each prints numbers)

| Check | Pass condition |
| --- | --- |
| Model manifest (`tools/validate-model.mjs`, done) | Schema valid; named nodes and clips exist in the glTF; anchor at grade; nothing leaves the footprint except the porch, toward the street; cue colors only in geometry a state turns on and off; attach points in place; mover scale. |
| Scene clearance (decision 6) | The baseline's check, extended to every placed model and prop in a region: 0 parts intersecting and 0 props off the surface they sit on, at 1 mm, at startup and in a headless run. |
| Camera | Lens 30, tilt 50, azimuth 32 read back from the camera; zoom stays in 0.91 to 1.12 over 5000 inputs; pan never rotates. |
| Telegram | Same screen size at both zoom ends within 1 px; click target at least 44 px; 0 px of hop with reduced motion on. |
| Lots, sites, lanes | The existing property and stress checks, run on the new layout. |
| Main page | Main bundle byte-identical to `origin/main`; the main page requests nothing under /town. |

All browser runs are hidden headless, one at a time, with a hard timeout and killed by pid; my server runs on a spare port and stops when done.

## The asset agent's foundry, measured

Run on `foundry.glb` from the 3D sample, against its own `placement.json` and against the 2.0.0 example (`schema/examples/model-2.0.0/foundry.model.json`):

- **Fits:** anchor at grade (0 mm), all 354 parts tagged, porch reaches 0.936 m toward the street (the example allows 1.0).
- **Leaves the lot:** slag pile `slag-7` by 0.391 m past the side, and stock `stock-0` by 0.30 m past the rear. A neighbor's lot would overlap them.
- **Cue colors in always-visible geometry:** amber in the furnace and turquoise in the worker's eye. The furnace must go dark when no run is running, and the worker is part of the foundry mesh, so it cannot walk.
- **Not yet in the model:** one node for the whole building, no state nodes, no attach points, no clips.
- **For the asset agent:** name state nodes and `attach:*` points as in the example; deliver figures, horses and wagons as separate models; keep yard props inside the lot or deliver them as separate props; deliver files separately, not packed into a page.
- **The check can pass:** gray boxes written from all three example manifests pass (3 of 3).
