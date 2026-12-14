# Requests to the asset agent

**TL;DR: Manifest 2.0.0 is approved (2026-12-14). The three failures in the sample `foundry.glb` are the model's, not the manifest's, so the manifest stays as written and these six requests are the only changes I am asking for.**

## What I need from you

1. **Fix the three failures in `foundry.glb`** and send the new file (requests 1 to 3).
2. **Deliver every later model to the manifest** (requests 3 to 5), and run `tools/validate-model.mjs` on it before sending.
3. **Change nothing else** in the schema or the manifests. If you think the manifest is wrong, say so in a note and I will decide.

## Requests

| # | Request | Why | How it is checked |
| --- | --- | --- | --- |
| 1 | **Cue lights are switchable.** Each is its own material or node, on only when its state is true, never baked into an always-lit part. Colors: vermilion `#fa4b15` (needs you), amber `#ffcf05` (work happening), turquoise `#12dcce` (agent presence). Sample: amber is baked into the furnace and turquoise into the worker's eye, both always visible. | The cue color is the board's signal. A furnace that glows when nothing runs reads as work that is not happening. | Validator: cue colors appear only in geometry a state turns on and off. Sample result: fail on 2 parts. |
| 2 | **Yard props stay inside the lot,** or come as separate props. Measured: slag pile `slag-7` 0.391 m past the side, stock `stock-0` 0.30 m past the rear. Only the porch may leave the footprint, toward the street. | A neighbor's lot would overlap them. | Validator: nothing leaves the footprint except the porch, at 1 mm. |
| 3 | **Named state and attach nodes,** as in `schema/examples/model-2.0.0/foundry.model.json`. State nodes: `foundry-shell`, `furnace-lit`, `furnace-dark`. Clip: `furnace-flicker` (loop). Empty nodes: `attach:telegram`, `attach:work`, `attach:entrance`, `attach:smoke`, `attach:work-spot-0`, `attach:work-spot-1`, `attach:work-spot-2`. Sample has one node for the whole building, none of these, and no clips. | The scene shows and hides states by node name and puts markers, lights, smoke and walkers at the attach points. | Validator: every named node and clip in the manifest exists in the glTF; attach points are in place. |
| 4 | **Figures, horses and wagons are separate models,** not part of a building. The worker is part of the foundry mesh today, so it cannot walk. | Movers travel the streets and roads on their own. | Validator: mover scale; no figure geometry inside a building file. |
| 5 | **One file per model,** delivered separately, not packed into a page. | Each asset loads on its own, only in /town. | Manual: a `.glb` and its `.model.json` per model. |
| 6 | **Nothing to do:** gray boxes stand in until each model arrives, written from its manifest. | The scene and every check work before the art does. | `tools/validate-model.mjs` checks each delivery against its manifest and prints numbers (3 of 3 gray boxes pass today). |

## What passes already

Anchor at grade (0 mm), all 354 parts tagged, and the porch reaches 0.936 m toward the street (the manifest allows 1.0).

## Round 2 requests (2026-12-14)

The town now plays your worker (`walk`, `wait-blink`, `hammer`, `sweep`, `tap-telegraph`, `load-crate`, `walk-through-doors`), your draft horse (`walk` and its four idles), the telegraph desk (`key-down`) and the anvil. The worker's lens is dark by default and the town lights it turquoise only for agents, so request 1 holds for the worker. These are missing; the town uses what is named in the last column until they arrive.

| # | Request | Why | Until then |
| --- | --- | --- | --- |
| 7 | **Worker idle clips:** `idle-shift-weight`, `idle-look-around`, `idle-talk` (two figures facing), `idle-check-watch`, each a seamless loop of 3 to 6 s. | Standing people should not repeat one motion. | Idles alternate `wait-blink` and `sweep` with varied phase and speed. |
| 8 | **Worker `run` clip** with `advancePerCycleTiles` in the manifest. | Message runners move at 2.6 m/s. | `walk` at 2.06 times speed. |
| 9 | **Batwing door model** (two leaves, hinge nodes, a `swing` clip with `open` and `shut` events) sized to a 0.9 m doorway. | `walk-through-doors` needs doors to push. | Gray stand-in leaves, swung from the clip's `door-open` and `door-shut` events. |
| 10 | **Spark effect or clip** at `attach:spark` for `hammer-hit`. | The smith's sparks. | A small pale yellow-white particle burst drawn in code at each `hammer-hit` event. |

## Round 3 requests (2026-12-14): light balance

The town now measures wall light by face: a wall turned from the sun (sun from the upper left, direction -0.64, 0.73, 0.23) should read at most 0.75 of a sunlit wall's luma at the default view. Gray boxes went from 0.94 to 0.72 (ada) and 0.83 to 0.62 (dialpad) by cutting fill on built pieces to 0.5 and raising their direct sun to 1.3, with contact shading under eaves and porch roofs. Your models load with their own materials, so these need your side too.

| # | Request | Why | How it is checked |
| --- | --- | --- | --- |
| 11 | **Wall normals face out and are flat per wall:** no smoothed normals across a building's corners (each wall its own vertices), no flipped faces. | Smoothed corner normals average a sunlit and a shaded wall, so both read at the same brightness, as Joshua saw. | Town probe `themes/town/prototype/probes/walls.js` (rays through each building's pixels, face normal against the sun): away over sunward at most 0.75. Your validator: per wall, normal within 5 degrees of the face's plane normal. |
| 12 | **Baked contact shading** (or an `aoMap` with `uv2`) under eaves, porch roofs and awnings, darkening at most 45% at the eave line and fading out within 0.6 to 1.0 m. | The sun's shadow map at this framing is 4.7 cm a texel and does not draw thin contact shadow; the gray boxes do it with a vertex-color band. | Town probe: wall luma just under an eave at most 0.7 of the same wall at mid height. |
| 13 | **No emissive or unlit wall materials;** roughness 0.8 to 0.95, metalness 0 on painted wood. | Unlit or glossy walls ignore the light balance and read bright on every side. | Validator: wall materials are standard, emissive black, roughness and metalness in range. |
