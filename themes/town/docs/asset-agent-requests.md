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
