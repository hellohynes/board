# Frontier sample models: how to sync

The frontier sample (`/town/frontier.html`) loads its models from a local cache, `town/assets/packs/<version>/`. The cache is never committed (Joshua's f10). Today's `/town` still uses the committed models in `town/assets/models`.

## The lock

`themes/town/frontier-pack.lock.json` pins one package release:

- `version`: the package release, for example `2.0.1`. A new release gets a new version; a package is never replaced in place.
- `sha256`: the full SHA-256 of the zip.
- `manifestSchema`: the manifest schema the models follow (`2.0.0`). It is separate from the package version.
- `models`: the number of model manifests.
- `source`: where the asset agent publishes the zip (read only).

## Sync

```sh
node themes/town/tools/sync-pack.mjs              # verify the locked zip and make it the active cache
node themes/town/tools/sync-pack.mjs --from <zip> # the same zip from somewhere else
node themes/town/tools/sync-pack.mjs --check      # re-verify the active cache only
```

It switches the active cache only after every check passes:

1. The zip's SHA-256 equals the lock.
2. The package's `asset-capabilities.json` names the locked release and schema.
3. Every manifest's model file exists, and its SHA-256 matches the capability file.
4. The 2.0.0 validator (`tools/validate-model.mjs`) passes every manifest.

If any check fails, nothing changes. `town/assets/packs/active.json` names the active version. The previous verified version is kept, and older ones are removed.

**Offline:** with no zip at the source, a cached copy of the locked version that verified before stays active.

## Moving to a new release

1. Change `version`, `sha256`, `models` and `source` in the lock (and `manifestSchema` if it changed).
2. Run the sync.
3. Run `node themes/town/tools/boardwalk.mjs` and `node themes/town/tools/paving.mjs`: the frontier plan imports committed copies of the pack's boardwalk planner and brick paving helper (`town/engine/frontier/boardwalk.js`, `paving.js`), and a test fails while either differs from the active pack's file.
4. Run `node themes/town/prototype/check-walks.mjs <port>` against a static server on the worktree: it compares each Main Street model's deck with its boardwalk metadata and measures the drawn walks. Run `check-streets.mjs <port>` for the street textures (3 m repeat, seams).
5. Commit the lock and the copy.

## The Main Street walk

The plan (`town/engine/frontier/plan.js`, `walksOf`) places Main Street with the pack's `planWalkRun`, from each asset's `boardwalk` metadata in the capability file: the walk's street edge on the street edge, an apron where a walk is shallower than 1.8 m, and a fill between neighboring walks. A wooden building's porch deck is its walk, and the fill is cut from the pack's `walk-straight` boards at draw time by `makeWalkFill`. Since pack 2.0.6 the planner keeps an inherited 1.78 m porch at its own depth where the target is 1.8 m (no 2 cm apron), so a walk is 1.78 m or deeper. `check-walks.mjs` reads each wooden deck with the pack's own `deck-surface.mjs` (the upward-facing triangles of its boardwalk assembly at 0.30 m) and clips the plan's fills against those triangles, so the camp porches are measured as built.

A brick block is the deck-free pack model (`brick-block-3-mid-nodeck`, `brick-block-3-end-nodeck`, pack 2.0.5): its walk is ten of the pack's `walk-brick-1-5` panels, 3 m deep from its front wall to the street edge, placed by the pack's `brickFrontage` (`paving.js`), so a block stands 1.27 m farther back than a wooden lot of the same size and the rear alleys move back by that much where blocks stand. The planner reads the block's `external` boardwalk as a 3 m deep deck, so a brick walk and a wooden deck join with the same fills. A fill beside a brick walk is cut to length from the panel's own materials (`scene/frontier/brick.js`); the panel is a fixed 1.5 x 3 m. Each run ends in the pack's `walk-steps`, or, at a brick end, two `walk-brick-step` pieces side by side across the 3 m.

## Streets

The ground shader (`scene/ground.js`) draws each street from the pack's road textures (3 m repeat): the cobblestone with its normal map at the city stage, the packed dirt with wheel lanes before. A street is a straight run (axis, centerline, from, to) taken from the plan; U runs along it and V across it from the centerline, offset 1.5 m so the wheel lanes sit 0.75 m either side of the center (PAVING.md). The grass-to-dirt blend of the town core, the lots' aprons and the trails keep the shader's own dirt. `#street=dirt` or `#street=cobble` on the page shows the other stage's surface.
