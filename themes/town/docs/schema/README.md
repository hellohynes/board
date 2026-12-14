# Town model manifest, schema 2.0.0 (3D)

**TL;DR: The art is now real-time 3D, so each model the asset agent delivers comes with a manifest in schema 2.0.0 (`town-model-2.0.0.schema.json`). It names the glTF file, the footprint in tiles, the anchor, facing and frontage, the states, the animation clips and the attach points for markers and cue lights. `tools/validate-model.mjs` checks each manifest against its actual glTF file and prints the numbers. Field names follow the 3D sample's `placement.json`, which the validator still reads. The pixel-set schema 1.0.0 below stays as a record; the pending 1.1.0 proposal is withdrawn.**

## What I need from you

1. **Approve schema 2.0.0 and withdraw 1.1.0.** 1.1.0 added mover direction fields and terrain color ramps for the pixel renderer. In 3D a model turns without mirroring, and the terrain and water come from the baseline's shaders, so neither applies. The merge plan (`../3d-merge-plan.md`, D1) has the context.

## Model manifest 2.0.0

Units are meters. 1 tile = 3 m. +X runs along the street, +Y is up, +Z points toward the camera.

| Field | Meaning |
| --- | --- |
| `model` | The glTF 2.0 file, relative to the manifest. The validator measures `.glb` files. |
| `footprintTiles`, `frontageTiles` | [along the street, depth]. Whole tiles for buildings; frontage equals the first number, null for movers and props. |
| `localOrigin` | The anchor: "lot center at grade" (buildings, props) or "path point at grade" (movers). Checked: the lowest point is within 10 mm of grade. |
| `facing`, `streetSide`, `frontNormalWorld` | front, far, +Z go together (the door faces the camera); back, near, −Z go together. Street facades face the camera, so Main Street buildings are front facing. |
| `kind`, `family`, `townStage`, `storeys`, `lotRules` | As in 1.0.0. Districts follow the region plan: founding, town lot, homestead, seat, rail siding, open country. |
| `porch` | Raised boardwalk height, porch roof or awning, how far it may reach past the footprint toward the street, and the assembly walkers stand on. Required on Main Street buildings. Nothing else may leave the footprint. |
| `state`, `states` | Each state lists the glTF nodes it shows, the clips it loops and the cue lights it turns on. States: staked, construction, active, idle, stale, paused, shipped, ghost for buildings; walk, stand, work, wait, stuck, run, stopped for movers. |
| `clips` | glTF animation clips by name: loop or one shot, and event markers in ms (for example `hammer-hit`). Checked: each clip exists and each event falls inside it. |
| `attachPoints` | Empty glTF nodes named `attach:<name>`: telegram (on the roofline), work and agent cue lights, entrance, smoke, work spots, and for movers rider, cargo, withers and couplers. Buildings need telegram, entrance and work-spot-0. |
| `parts` | How the clearance check finds parts: each primitive's `extras.parts` lists vertex ranges by assembly, as the sample foundry already does. Joined assemblies (joinery, fasteners) are skipped. |
| `support` | What a prop or mover rests on: terrain, lot, deck, rail or road. The scene snaps the lowest point to it and the clearance check measures the gap. |
| `movement`, `scaleCheck` | Movers: speed in tiles per second, distance per walk or wheel cycle, and a height the validator measures (figure 1.66 to 1.86 m; draft horse withers 1.6 to 1.9 m). |

Rules the validator applies beyond the schema: cue colors (`#fa4b15`, `#ffcf05`, `#12dcce`) may appear only in nodes a state turns on and off, never in always-visible geometry; the telegram attach point sits inside the footprint at least one storey (2.30 m) up; every vertex is tagged to a part.

Examples in `examples/model-2.0.0/`: the foundry, a worker and a draft horse. `tools/graybox-glb.mjs` writes a gray-box glTF from any manifest; the scene draws these until a model arrives.

Checked 2026-12-14: gray boxes from all three examples pass (3 of 3). The 3D sample's `foundry.glb` fails 3 checks against its own `placement.json` (a slag pile 0.391 m past the side, stock 0.30 m past the rear, amber and turquoise in always-visible geometry) and 5 against the 2.0.0 example, which adds 10 missing named nodes and 1 missing clip. The numbers and what the asset agent needs to change are in `../3d-merge-plan.md`.

# Pixel set, schema 1.0.0 (record; the 2D renderer is retired)

Schema 1.0.0 was approved 2026-12-13 (S1). `town-asset.schema.json` extends the foundry's `placement.json` without renaming or re-meaning any field. The proposed 1.1.0 is withdrawn (see above).

## Directions: no runtime mirroring (decided)

- The engine never flips a sprite. Every direction a mover uses is drawn art in its manifest.
- Wagons and other vehicles, and trains: every direction is rendered from the 3D model with the correct light.
- Walkers: a mirror of another direction may serve as a draft. The shipped frames are repainted so the lit side faces upper left, with asymmetric details (lamp hand, tools, badges) back on the correct side.
- Ground shadows always come from an unflipped shadow layer: the state's shadow layer, or the direction's own shadow animation.
- Checked: `tools/validate.mjs` fails any direction with `mirror: true` in a 1.0.0 file. Under 1.1.0 the schema also refuses a hand-drawn vehicle or train direction, a "rendered" walker direction and any `mirror` other than false, and the validator lists `mirror-draft` directions as drafts that cannot pass batch approval.

## Terrain ramps (proposed in 1.1.0)

Terrain shapes are the engine's job (Joshua, 2026-12-13): it draws water, rivers and tailings from outlines and colors each pixel by its distance to the shore. The asset agent supplies only the color ramps, in one file per art set, `town-terrain-ramps-1.1.0.schema.json`:

```json
{ "schemaVersion": "1.1.0", "id": "terrain-ramps-gray", "palette": "palette.json",
  "ramps": { "water": { "side": "inside", "stops": [{ "toPx": 2, "color": "#9293a0" }, { "toPx": null, "color": "#3b384b" }] },
             "shore": { "side": "outside", "stops": [{ "toPx": 2, "color": "#c2c3bc" }, { "toPx": 5, "color": "#bfbac0" }] }, "...": {} } }
```

- `toPx` is the outer limit of a band in ground pixels (1 tile = 32 px), increasing. An inside ramp's last stop may be null, meaning everything deeper; an outside ramp ends at a number, which is how far the rim reaches.
- Required ramps: `water` and `tailings` (inside), `shore` and `tailings-rim` (outside). More materials may be added with lowercase names.
- Every color must be in `palette.json`. `tools/validate-ramps.mjs` checks it, and the engine also snaps each color to the nearest palette color when it loads.
- Example: `examples/proposed-1.1.0/terrain-ramps.gray.json`, the gray placeholders the prototype uses until real ramps arrive.
- Checked: the example is valid (4 ramps, 10 stops, 48-color palette). A color off the palette, a null stop in an outside ramp, and a missing ramp are each refused.

## What changed in the source while I worked

The foundry sample was revised at 12:45 today: `placement.json` gained `frontageTiles` (a number, or null for assets without frontage) and `workerScaleCheck.identityCue`; `palette.json` became an object with 48 colors and role lists (terrain, architecture, paint accent, shadow, state cue, with state cue exclusive); `STYLE-GUIDE.md` gained building states (active, idle, stale, paused, shipped), walk timing and layer rules. Schema 1.0.0 follows the revised files. Both validators read the live source folder, so a further revision shows up as a failure, not as silent drift.

## Rules carried over from the sample (unchanged)

| Field | Meaning |
| --- | --- |
| `id`, `state` | Asset id; the state the top-level layers show (the default state). |
| `footprintTiles` | [along the street axis (+32,+16), along the depth axis (−32,+16)]. For buildings the first number is the frontage. |
| `frontageTiles` | Tiles parallel to the street. Equals `footprintTiles[0]`; null for terrain, movers and props. |
| `tilePx`, `axes`, `streetAxisPx` | The ruler and camera: [64,32], [[32,16],[−32,16]], [32,16]. Fixed values. |
| `anchorPx` | The bottom vertex of the footprint: the ground corner nearest the viewer. Measured on the sample: the ground layer reaches within 2 to 6px of all four footprint vertices computed from this point, with 0 pixels outside. |
| `canvasPx`, `layers` | Every layer is a registered PNG of this size, drawn in list order. |
| `doorHeightPx`, `wallStoreyPx` | Ruler: 27 and 30. Fixed for buildings and institutions. |
| `smokeEmitterPx` | Point or null. |
| `shadowProjectionPerVerticalPixel`, `shadowKernel`, `light`, `sign` | Fixed: [0.62,0.31], [1,4,6,4,1], "upper left", "blank". |
| `paletteSize` | Colors in the master palette (48 now); checked against `palette.json`. |
| `facing`, `streetSide` | front goes with far, back with near. The schema rejects other pairs. |
| `workerScaleCheck` | Reference figure: `footPx`, `heightPx` (22 to 24), `identityCue`, `optionalLayers`. |

## Added in 1.0.0

Any file that uses a field below must declare `"schemaVersion": "1.0.0"`. A file without `schemaVersion` is read as the sample format.

| Field | Meaning |
| --- | --- |
| `kind` | building (effort lot), institution (fixed civic, rail or park lot), prop, overlay, terrain, tree, walker, vehicle, train. |
| `family` | Design family. Stage, facing and storey variants share a family and a footprint, so a stage upgrade swaps art in place. |
| `townStage` | camp, railroad-town or city: the stage this art is drawn for. |
| `storeys` | 0 to 4. Height in `wallStoreyPx` steps. |
| `paletteFamily` | material (brick, wood, iron, stone, canvas, earth, water, foliage), roof (slate, tin, cedar, copper, canvas, none), paint (forest-green, slate-blue, cream, oxblood, mustard, none). |
| `lotRules` | `districts` (main-street, residential, civic-row, rail-industry, park, mine-edge), `townStages`, `institution` (which fixed building), `setbackTiles` (apron depth in front of the wall; the foundry's is 0.41 tiles, measured from the worker's foot). |
| `layerRoles` | Render pass per layer: ground, shadow, body, door, sign, machinery, light, occluder, figure-shadow, figure, overlay. ground and shadow draw under all objects; occluder draws after figures on the lot. |
| `doorPx` | `{x, topY, thresholdY}`: where the door is measured. `thresholdY − topY` must equal 27. |
| `states` | Each state's layers, emitters, default overlays and looping animations. Must include the default state with exactly the top-level layers. Buildings and institutions use the style guide's names plus the effort site: construction, active, idle, stale, paused, shipped. |
| `overlays` | Registered layers the town turns on and off from board facts (telegram, weeds, gate), with `insertAfter` and `role`. |
| `attachPointsPx`, `emittersPx` | Named points for shared overlays; other particle sources (sparks, dust, steam). |
| `animations` | `id`, `loop` (true) or one-shot (false, holds the last frame), `replaces` (the layer it stands in for), `direction`, optional `sheet` {file, frameSizePx, columns}, and `frames` [{file or sheetIndex, `ms`, `event`, `offsetPx`}]. `event` is a marker fired when that frame starts. |
| `pathPointPx` | Movers: the ground point that follows the path (footprint center; checked to within 1px). The anchor stays the footprint's bottom vertex, as for every asset. |
| `movement` | `tilesPerSecond`, `advancePerCycleTiles` (distance moved per loop, so feet and wheels do not slide; checked against the loop's total ms), `directions` {u+, u−, v+, v−: animation, and `mirror`, which must be false or absent}, `couplersPx` {front, rear} for train cars. |

Directions: u+ travels along (+32,+16), down right on screen; u− up left; v+ along (−32,+16), down left; v− up right.

## Examples (`examples/`)

| File | What it shows |
| --- | --- |
| `foundry-style-sample.placement.json` | The live sample, byte for byte (`cmp` identical at copy time). Validates as the sample format. |
| `graybox-general-store.placement.json` | Gray-box building, 2 × 2 lot, two storeys, two states (construction, idle), three overlays (needs-you telegram, weeds, paused gate), a one-shot scaffold-down animation with `planks-drop` and `reveal` markers, and a declared door at column 48, rows 97 to 123 (measured once the gray box is drawn). |
| `walker-worker.placement.json` | Worker figure: four drawn directions, eight poses each at 100ms (style guide), idle at 150 to 900ms holds, `wait-blink` turquoise eye, hammer with a `hammer-hit` marker, stuck, board-train; 1 tile per 800ms cycle = 1.25 tiles/s. |
| `train-locomotive.placement.json` | Locomotive and tender, 3 tiles long, couplers, `arrive` (whistle, brake, stop) and `depart` (whistle, steam) one-shots; 1.08 tiles per 270ms rod cycle = 4 tiles/s. |

| `proposed-1.1.0/walker-worker.placement.json` | The same worker under 1.1.0: u+ and u− authored, v+ mirror-repainted with its own unflipped shadow animation, v− still a mirror draft (reported as a draft). |
| `proposed-1.1.0/train-locomotive.placement.json` | The locomotive under 1.1.0: both directions `rendered`. |

The PNGs the new examples name are not drawn yet; the validator lists them as "not drawn yet", and checks canvas size for any that exist.

## Checks and their numbers (run 2026-12-13)

```
node tools/validate.mjs --palette <source>/palette.json <source>/placement.json docs/schema/examples/*.json
node tools/measure.mjs --palette <source>/palette.json --door 68,80,107 <source>/placement.json
```

- Schema: all 5 manifests valid (the live sample, its copy, the three new examples). 127 semantic checks, 0 failures.
- Foundry pixels (`measure.mjs`): ground layer x 25..174, y 71..145 against footprint vertices top 84,69, left 20,101, right 180,117, bottom 116,149: inset 2, 5, 6, 3px, 0 pixels outside. Worker opaque rows 89..111, foot row 112, center x 68, **height 23 px**. Door at column 68: row 79 is wall trim, rows 80..106 are door paint (89% in the leaf color family #2e5754), row 107 is the threshold: **27 px**. Smoke emitter 143,38 sits on an opaque chimney pixel. All 5 layers use only the 48 palette colors; 46 state-cue pixels, all in `foundry.png` (the furnace light).
- Not measured: the 30px storey (the sample has no storey mark to measure against). New assets can carry a door mark (`doorPx`); a storey mark would need one more field, which I left out until a real asset needs it.

## Versioning

`schemaVersion` is semver. Patch: wording or a looser limit. Minor: a new optional field. Major: a rename, a removed field or a tighter rule that can fail an approved asset. Every change after approval goes to Joshua first and gets a line in `CHANGELOG.md`.
