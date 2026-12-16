# Schema changelog

Every change after approval goes to Joshua first. Newest first.

## 2.0.0 (proposed 2026-12-14)
- New manifest for 3D models: `town-model-2.0.0.schema.json`, checked against the glTF file by `tools/validate-model.mjs`. Replaces the pixel-set schema for new art.
- 1.1.0 (mover directions, terrain ramps) withdrawn: both were for the pixel renderer.

## 1.1.0 (2026-12-13, proposed; withdrawn 2026-12-14 with the 2D renderer)

- Mover directions gain `source` (required: authored, rendered, mirror-repainted, mirror-draft) and optional `shadowAnimation`; `mirror` must be false. Vehicles and trains must be `rendered`; walkers `authored`, `mirror-repainted` or `mirror-draft` (a draft is reported and cannot pass batch approval). Follows the S2 decision: no runtime mirroring. Files at 1.0.x keep validating against the 1.0.0 schema.
- New file type, terrain ramps (`town-terrain-ramps-1.1.0.schema.json`): one file of color ramps the engine uses to paint water, river and tailings by distance to shore. Required ramps `water` and `tailings` (inside) and `shore` and `tailings-rim` (outside); stops are `toPx` (ground pixels, increasing; an inside ramp's last stop may be null) and a palette color. Follows Joshua's 2026-12-13 note that terrain shapes are the engine's job. No change to placement manifests or the plat.

## 1.0.0 (2026-12-13, approved 2026-12-13)

- Base: the foundry sample `placement.json` as revised 2026-12-13 12:45 (with `frontageTiles` and `workerScaleCheck.identityCue`). Every sample field keeps its name, unit and meaning; the sample validates without `schemaVersion`.
- Added, optional at the top level and gated on `schemaVersion`: `kind`, `family`, `townStage`, `storeys`, `paletteFamily`, `lotRules`, `layerRoles`, `doorPx`, `pathPointPx`, `attachPointsPx`, `emittersPx`, `states`, `overlays`, `animations`, `movement`.
- Required for buildings and institutions: `family`, `townStage`, `frontageTiles`, `storeys`, `facing`, `streetSide`, `lotRules`, `layerRoles`, `states`, `paletteFamily`; door 27px and storey 30px are fixed values. Effort buildings: frontage 1 to 3, depth 2.
- Required for movers: `pathPointPx`, `movement`, `animations`; walkers also `workerScaleCheck`.
- Building state names: construction, active, idle, stale, paused, shipped.
