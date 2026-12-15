# Model manifest 2.1.0: draft (f12)

For separate review. Joshua's f12: "Draft the additive manifest 2.1.0 schema for separate review. Keep 2.0.0 import working; use a companion capability file for new sockets, wheel data, light slots and wind info meanwhile."

## TL;DR

**2.1.0 moves what package 2.0.1 already ships in `asset-capabilities.json` into each manifest, as optional fields. Nothing in 2.0.0 is renamed, removed or reinterpreted, so a 2.0.0 manifest is a valid 2.1.0 manifest and today's importer keeps working. Until the asset agent ships 2.1.0 manifests, the town reads the same fields from the capability file.**

## What I need from you

1. **Approve the rule:** every new field is optional, and a reader that does not know it ignores it. Recommended: yes.
2. **Approve where light and wind data live:** per model in the manifest, with the capability file kept only as a release index (hashes, counts). Recommended: yes, once the asset agent ships 2.1.0.
3. **One open point for the asset agent:** whether a roll clip's advance is per model (the 0.5 m wheels question in `asset-dependency-list.md`). The draft records `advanceMeters` per model so either answer fits.

## Rules

- `schemaVersion` becomes `"2.1.0"`. A 2.1.0 reader accepts `"2.0.0"` manifests unchanged.
- Every field below is optional. Meters in world units at glTF scale 1, axes in the model's local frame (`axesWorld` as in 2.0.0).
- Node names are the original glTF names. Readers match the loader's sanitized names (three.js drops the colon in `attach:telegram`).
- Package version and schema version stay separate (f10): package 2.0.1 ships schema 2.0.0 manifests.

## New fields

| Field | Type | From the 2.0.1 capability file | Used by |
| --- | --- | --- | --- |
| `sizeMeters` | `[frontage, depth]` | `sizeMeters` (today: `footprintTiles` x `tileMeters`) | Planner footprints (f2: meters, not tiles) |
| `boundsMeters` | `{ min: [x,y,z], max: [x,y,z] }` | not shipped; read from the model today | Overhang and swept-clearance checks |
| `sockets` | `{ node: role }` | `sockets` (82 models) | Walk decks, wires, couplers, harness |
| `deck` | `{ x, width, lip, back, height }` | `deck` (28 storefronts) | Boardwalk joins at a storefront's porch |
| `forward` | `"+X"` or `"+Z"` | `forward` (11 models) | Facing of movers (horses +X, walkers +Z) |
| `rolling` | `{ lengthMeters, pivots: [{ node, offset }], couplers: { front, rear } }` | `lengthMeters`, `pivots` (5 models), coupler sockets | Train placement by distance; envelope sweep |
| `wheels` | `[{ node, diameterMeters, axis }]` | `wheels` (6 models) | Wheel turn from distance traveled |
| `advanceMeters` | number per roll or walk cycle | `advanceMeters`, `metersPerCycle` | Clip speed matched to travel |
| `lightSlots` | `[{ lightSlot, lightRole, nightEmission, off, dim, bright }]` | `lightSlots` (all 140) | Night lighting by building, then by pane (f8) |
| `wind` | `{ attribute: "_SWAY" }` or `{ pivots: [{ node, axis, limitDeg }] }` | `windAttribute` (13 trees); pivots still open | Tree sway; signs and flags (slice 2) |
| `burial` | fraction 0..1 | `burial` (10 rocks) | Loose rocks set into the ground |
| `habitat` | string | `habitat` (10 plants) | Vegetation by terrain |
| `variant` | integer | `variant` (50 models) | No same variant side by side |
| `wireAxes` | `{ line: "+X", crossarm: "+Z" }` | `lineAxis`, `crossarmAxis` (7 poles) | Telegraph wire runs |
| `triangles`, `primitives` | integers | same | Frame budget per model |

## Not in 2.1.0

- The model hash. It stays in the release index, so editing a manifest never changes a model's recorded hash.
- Board state (cues, efforts). Manifests describe the model only.

## Import path

1. Read `schemaVersion`. For 2.0.0, take the new fields from the capability file's entry for the model, matched by its `manifest` name (`foundry-railroad-town` is `foundry.model.json`).
2. For 2.1.0, take them from the manifest. If both have a field, the manifest wins. The sync tool should then report any difference (not built yet).
3. `themes/town/tools/sync-pack.mjs` already checks the package against its pinned SHA-256 and each model against the capability file's hash, then validates every manifest, before it replaces the active cache.
