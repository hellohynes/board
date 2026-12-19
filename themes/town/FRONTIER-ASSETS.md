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
node themes/town/tools/sync-pack.mjs --r2-check   # download from R2 to a temp folder, check the hash, list it, delete it
```

On a machine without the `source` file, the script fetches the zip from the private R2 bucket `town-art` (it tries the `--from` file, the `source` file and a verified cache first). The one line it runs, with wrangler 4 already logged in to the personal Cloudflare account (never `wrangler login` from here; the bucket stays private, no public URL):

```sh
npx --yes wrangler r2 object get town-art/town-models-2.0.7.zip --file <zip> --remote
```

The download is hashed against the lock's `sha256` before anything is extracted; a mismatch stops with a plain message and leaves the cache as it was. A fresh checkout also needs `npm ci` in `themes/town/tools` (the validator's ajv).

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
3. Run `node themes/town/tools/boardwalk.mjs` and `node themes/town/tools/paving.mjs`: the frontier plan imports committed copies of the pack's boardwalk planner and brick paving helper (`town/engine/frontier/boardwalk.js`, `paving.js`), and a test fails while either differs from the active pack's file. Use the two together (PAVING.md). `paving.mjs` re-exports `makeBrickFill` from `./boardwalk.mjs`; the copy script rewrites that one specifier to `./boardwalk.js`, and the test compares against the rewritten text.
4. Run `node themes/town/prototype/check-walks.mjs <port>` against a static server on the worktree: it compares each Main Street model's deck with its boardwalk metadata and measures the drawn walks. Run `check-streets.mjs <port>` for the street textures (the pack's mapping, seams).
5. Commit the lock and the copy.

## The Main Street walk

The plan (`town/engine/frontier/plan.js`, `walksOf`) places Main Street with the pack's `planWalkRun`, from each asset's `boardwalk` metadata in the capability file: the walk's street edge on the street edge, an apron where a walk is shallower than 1.8 m, and a fill between neighboring walks. A wooden building's porch deck is its walk, and the fill is cut from the pack's `walk-straight` boards at draw time by `makeWalkFill`. Since pack 2.0.6 the planner keeps an inherited 1.78 m porch at its own depth where the target is 1.8 m (no 2 cm apron), so a walk is 1.78 m or deeper.

A brick block is the deck-free pack model (`brick-block-3-mid-nodeck`, `brick-block-3-end-nodeck`, pack 2.0.7): its walk is ten of the pack's `walk-brick-1-5` panels edge to edge, 1.8 m deep from its front wall to the street edge, placed by the pack's `brickFrontage` (`paving.js`). The block's center stands 7.5 m behind the street edge, like any 15 m lot, so the rear alleys do not move. The planner reads the block's `external` boardwalk as it is, so a brick walk and a wooden deck join with the same fills. A fill beside a brick walk is the pack's `makeBrickFill` (`boardwalk.js`), cut to length from the panel's materials. Each run ends in the pack's `walk-steps`, or, at a brick end, one `walk-brick-step` across the walk (`brickEnd`). The pack's optional 2 m walk is `planFrontier({ brickDepth: 2 })` or `#walk=2m` on the page: the `-2m` block, panel and step, same lot and setback.

Not used from the pack: the `brick-block-3-*-paved` blocks (2.0.6; they carry their own 1.8 m deck inside the 15 m building and belong to the porch-based planner, which this plan does not use for brick), `brickGap` (a legacy small repair), and the street wear overlay (`planStreetWear`, `paintStreetWear`; see Streets).

## Streets

The ground shader (`scene/ground.js`) draws each street from the pack's road textures, named by the capability file's `roadIndex` (`textures/roads.json`): the cobblestone (24 x 12 m repeat) with its normal map at the city stage, the packed dirt (12 x 12 m) with its normal map before. A street is a straight run (axis, centerline, from, to) taken from the plan; U is the distance along it over the repeat length and V the negative offset from the centerline over the repeat width (the pack's `streetUV`), so a repeat starts on the centerline and at world 0 along the street. The grass-to-dirt blend of the town core, the lots' aprons and the trails keep the shader's own dirt. `#street=dirt` or `#street=cobble` on the page shows the other stage's surface.

The base dirt has no wheel lanes in 2.0.7; they come from the wear overlay, which the plan does not draw yet, so the packed dirt street is plain.

## Checks

- `check-walks.mjs <port>`: decks read with the pack's `deck-surface.mjs` against the metadata, fills clipped against the real deck triangles, the drawn walks, panels, steps and brick fills. `WALK_DEPTH=2` runs it for the 2 m walk (writes `check-walks-results-2m.json`).
- `check-streets.mjs <port>`: the drawn street against the pack's mapping (correlation with the texture, against decoy mappings) and the seams at every repeat line, at 1440 and 2560 wide.
