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

1. Change `version`, `sha256` and `models` in the lock (and `manifestSchema` if it changed).
2. Run the sync.
3. Commit the lock.
