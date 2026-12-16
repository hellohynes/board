# Town checks fixes (Addendum 11: P1, P2, Q3, Q1)

**TL;DR:** all four fixes are done, tested and committed locally (P1 and P2 share a commit). `node --test town/checks/*.test.mjs`: 42 tests, 42 pass. Each fix has a test that fails on the old code and passes on the new. The f11 gate works, but I have no valid f11 run: machine load stayed at 50 to 130 for the whole window, so every run correctly failed the bar, and the pre-fix harness failed the same way under the same load. `check-f11-results.json` still holds the passing after-3 baseline; one clean run is still needed.

## What I need from you

1. **A calm-machine f11 run.** Run it when load is under about 10: in `themes/town/prototype`, `node serve-town.mjs 4192`, then `node check-f11.mjs 4192 check-f11-results.json <label>`. Commit the result file by path. Recommended: run it at the next quiet moment; I did not overwrite the passing baseline with a load-affected failing run.

## Commits (local, not pushed)

| Commit | Fix | Files |
|---|---|---|
| `9c8c782` | P1 + P2, the f11 gate | `prototype/check-f11.mjs`, new `prototype/f11-verdict.mjs`, test `town/checks/f11-verdict.test.mjs` |
| `2870200` | Q3, checks that fail when behavior breaks | `check-frontier.mjs`, `check-network.mjs`, `check-3d.mjs`, new `frontier-checks.mjs`, `town/scene/rail-gauge.js`, test `town/checks/frontier-checks.test.mjs` |
| `38e08e7` | Q1, one delivery per message | new `town/scene/deliveries.js`, new `town/scene/snapshot-update.js`, `movers.js`, `main.js`, test `town/checks/messages.test.mjs` |
| `8ac844f` | check-3d timeouts adjustable; frontier results carry the measured rail gauge | `check-3d.mjs`, `check-frontier-results.json` |

- `town/scene/buildings.js` uses the shared rail offsets; same arithmetic, rendering unchanged.
- GEN_VERSION and FRONTIER_VERSION are unchanged.
- `node --test town/checks/` (a directory) fails on Node 24; use the glob.

## P1 and P2: the f11 gate

- **P1:** a pure `f11Verdict(run)` decides. It fails on a settling timeout, any page error, a missing camera phase, missing or disjoint GPU samples over the limit, any interval over 33 ms, and a raw-count share under 99.5%.
  - The share is an integer compare (`within*1000 >= n*995`), so 36 misses in 7199 intervals fails.
  - Camera phases compare as a multiset ("hold, default view" appears twice).
  - Exit code 1 on fail.
  - Results carry `meta`: pack version, viewport, drawing buffer, device pixel ratio, GPU renderer, day or night, cold run, warmup seconds. GPU issued, skipped while busy, disjoint, unresolved and missing are separate counts.
- **P2:** the pass counter sets `info.autoReset=false` and resets before each render. The shadow pass is measured around `shadowMap.render`; main = all minus shadow. Both dressing-wrapper restores run in a `finally`, in reverse order.
  - Results have `drawsMainPass`, `drawsAllPasses`, `drawsShadowPass` and per-phase `drawsMean {mainPass, allPasses}`. The old `draws` and `trianglesM` keys are gone.
- **Mutation proof (12 tests):** before the fix the module is missing (0 pass). The old rounded-percent verdict with no settle or phase check fails 6 of 12. autoReset left on fails 1 (`calls: 5`, expected `10`). Fixed: 12 of 12.

### f11 before and after

Before is the saved `check-f11-results.json` (after-3, 2026-12-15 12:36Z, load about 9 to 11). After is the fixed code under load 13 to 130; every after run exited 1.

| | Before (after-3) | Fixed, run 2 | Fixed, run 3 | Pre-fix harness, same load |
|---|---|---|---|---|
| Intervals | 7201 | 3202 | 4091 | 3122 |
| Within 16.7 ms | 7201 (100%) | 1499 | 2864 | 1256 (40.2%) |
| Over 33 ms | 0 | 163 | 72 | 74 |
| p95 / p99 / max (ms) | 9.7 / 10.2 / 10.4 | 33.1 / 40.8 / 224.2 | 25 / 33.5 / 100 | 26.4 / 33.8 / 426 |
| CPU p95 (ms) | 3.2 | 19.9 | 19.2 | 14.7 |
| GPU p95 (ms) | 10.08 | 48.44 | 25.24 | 46 |
| Main-pass draws min / max / mean | 234 / 471 / 427 | 234 / 471 / 425 | not recorded | 234 / 470 / 424 |
| All-pass draws mean | not measured | 769 (shadow 344) | not recorded | not measured |
| Missing GPU samples | 0 | 0 | not recorded | not measured |

- Runs 1 and 4 also failed on load (2383 of 3709 within, 149 over 33 ms; 2023 of 3389, 247).
- The main-pass draw mean (425) matches the saved 427, which validates the new counter. The old numbers undercounted: the shadow pass adds about 344 draws and 0.7 to 1.6 M triangles.
- Run 2 meta: pack 2.0.1, 2560 x 1600, DPR 1, ANGLE Metal on Apple M4 Pro, cold, day, 0 missing and 0 disjoint GPU samples.

## Q3: checks that fail

- **`check-frontier.mjs`:** `selectParts` rejects unknown or empty part names (exit 2). Before, `bogus` printed `bogus: pass` with exit 0 and `''` ran every part. The walk check is `walkFailures(plan.walks)`: both rows, both end steps, their orientation. The gauge is measured from the renderer's own rail offsets (`RAIL_OFFSETS` ±0.72 in `town/scene/rail-gauge.js`); results now hold `rail.gauge = {stated, measured: {min, max}, lines}`.
- **`check-network.mjs`:** per-region flags go through `judge`. The 5 known failures are listed in `KNOWN_NETWORK` (`regions.ada.platIntrusions`, `regions.dialpad.axisRuns`, `regions.dialpad.platIntrusions`, `regions.tools.axisRuns`, `regions.tools.platIntrusions`); any new failure fails the run, and `--strict` fails the known ones too. Before, it printed `network FAIL` and exited 0.
- **`check-3d.mjs`:** ends with `judge(out, KNOWN_3D, {strict})` and sets the exit code; `KNOWN_3D` is `world.banks`, `bridges.ada`, `bridges.tools`. New env knobs `CHECK3D_SETTLE_MS` (default 30000) and `CHECK3D_TIMEOUT_MS` (default 420000): the page settles in 30 to 40 s under load.
- **Mutation proof (15 tests):** the file fails to import before the fix. The old walk logic reported 0 failures for a removed row, removed steps and a step turned the wrong way; `walkFailures` catches all three. Offsets [-0.8, 0.8] and [-0.72, 0.5] fail "not 1.44". Fixed: 15 of 15.

| Real run | Before | After | Exit |
|---|---|---|---|
| `check-frontier.mjs`, all 8 parts | all pass; gauge a constant | all 8 pass; gauge measured 1.4400 on 4 lines | 0 |
| `check-network.mjs` | printed FAIL, exit 0 | the 5 known failures, `network: ok` | 0 |
| `check-network.mjs --strict` | n/a | fails all 5 | non-zero |
| `check-3d.mjs` (about 19 min under load) | 3 known false flags | the same 3 of 44 flags, `check-3d: ok` | 0 |

- `check-3d-results.json` was restored with `git checkout` after the run.
- No check that used to print pass now fails.

## Q1: one delivery per message

- `town/scene/deliveries.js` keeps a delivered-message ledger per open region; `tripsToStart` uses it and `movers.js` `syncMessages` iterates it.
- `town/scene/snapshot-update.js`: `pieceKey` and `moverKey` feed `planUpdate` (region, pieces or in place). `reuseLive` keeps live movers and figures across a pieces rebuild while `moverKey` is unchanged.
- `applyUpdate` clears the ledger and drops movers only on an explicit replay or a region switch. Telegrams update in place via `setEffort`. `main.js` is wired to this.
- **Mutation proof (7 tests):** before the fix the modules are missing. Always rebuilding with a fresh seen set fails 6 of 7 (`actual 'pieces' expected 'in-place'`, `actual 5 expected 1`). Ledger ignored, replay not clearing, region switch not clearing: 1 each. Fixed: 7 of 7.

| Browser probe (dialpad, 34 s of the sample script) | Before | After |
|---|---|---|
| m-2 trip starts | 9 | 3 |
| m-3 trip starts | 8 | 3 |
| m-3 restart at the 10 s question step | yes | no |

- The 3 remaining starts are the initial one and the town-state steps at 16 s (stale) and 22 s (active).
- No message finished delivery within 34 s in either run, so "one arrival" is shown by the unit tests only.
- **Known limit:** a snapshot that changes what movers read (a town going stale or active, a new stage) still replaces the movers; a trip in flight restarts once and arrives once. Resuming a trip mid-route is a follow-up.

## Housekeeping

- The checks worker's 4192 server is stopped; 4191 and 4195 were not touched.
- No stray files or node_modules symlinks.
- This report was written by the town builder from the checks worker's handback (the worker's tools refused report files). The builder reran `node --test town/checks/*.test.mjs`: 42 pass, 0 fail.
