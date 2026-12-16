# Town frontier slice 1: report

**TL;DR: Slice 1 is built as a separate sample page (`/town/frontier.html`) on package 2.0.1. All eight layout checks pass: the 153 m station straight, the 39 m train swept through every curve and switch, bridges square to the water, roads at 8% or less, and every building with a door route. The stage each building first appeared at is recorded once and survives reloads. Frames at 2560 are not at the f11 bar yet (96 to 97% within 16.7 ms, need 99.5%); that is slice 2's gate.**

- **Layout:** 51 buildings and 2 surveyed lots, 0 blocked, 0 without a route. 12 routes, 0 loose ends.
- **Rail (f3):** station 153 m straight and level, 39 m approaches each end, switches outside it. Main curves 300 m or more, siding 90 m minimum, grade 1.9%.
- **Train:** 39 m consist from the capability file, 2,820 positions, worst overhang 0.04 m, worst coupler 0.05 m, nearest object 0.9 m.
- **Package (f10):** 2.0.1 pinned by full SHA-256, verified before it replaces the active cache, last verified copy kept. Lock and sync instructions committed. No binaries in git.
- **Manifest 2.1.0 (f12):** drafted for separate review in `themes/town/manifest-2.1.0-draft.md`. 2.0.0 import unchanged.

## What I need from you

1. **Look at the live page** on the review server: `http://localhost:4191/town/frontier.html`
   1. **Town** (opens here): Main Street and the depot at today's camera distance. Drag to pan, scroll to zoom. Two wagon teams and people on the boardwalks sit on the street.
   2. **Diagnostic**: colored lines for roads, alleys, trails and rail. Rail is colored by curve band. The legend names each color.
   3. **Overview**: the whole site from above, for layout review.
   4. Hover a building: its effort, its recorded stage and its model.
2. **Answer these** (my recommendation first):
   1. **Turnout radius.** f3 asks for curves of 150 m or more and enforces 90 m. The siding's turnouts are 90 m with an 8 m straight between the reverse curves; the brief's sketch had 45 to 75 m. Recommended: keep 90 m. It meets the enforced minimum and the train check passes with 0.9 m clearance.
   2. **Trees on the town ground.** Groves now keep off the town pad and the yard, so the town reads as cleared land. Recommended: keep it; add a few yard and street trees as placed props in slice 2.
   3. **Draw calls.** The sample draws 1,224 calls at 2560 (the region view draws about 800). Recommended: cut draws first in slice 2 (merge walks, foundations and props per kind) before tuning anything else for f11.
   4. **Figures.** People and horses stand still in their rest pose. Recommended: leave them static until slice 2 adds animation with the frame gate.

## What slice 1 uses from 2.0.1, and what is still a fallback

- **From the package** (226 placements, 0 missing, none scaled):
  - Storefronts on Main Street at each effort's recorded stage, with alternate elevations.
  - General store, saloon, hotel, livery, theater, boarding house.
  - Town hall, courthouse, telegraph office, church, school.
  - Homes and cabins.
  - Depot, freight shed, foundry, ore bins, woodpile, coal stage, station tank, water column.
  - Boardwalk modules (`walk-straight`, `walk-steps`), survey tripods, hitch troughs.
  - Draft horses, passenger, porter, worker.
- **From the capability file:**
  - Footprints in meters, and the manifest name where an id differs (`foundry-railroad-town` uses `foundry`).
  - The consist, car lengths and truck pivots for the train check.
  - Facing for horses and walkers.
- **Still a fallback:**
  - Wagons: code-built beds on spoked wheels. The package has no standalone wagon.
  - Rail and road bridges: code-built decks and bents.
  - Figures stand still (slice 2).
  - Telegraph poles and wires: the corridors are reserved, nothing placed (slice 2).
  - Light slots, sway and wheel turning: not used yet (slice 2).

The full list, with the asset agent's tracker folded in, is `themes/town/asset-dependency-list.md`.

## Stage recorded once (f9)

- The sample has 10 efforts with sample dates: 9 first appear as camps, 1 as a railroad town.
- First load records 10 stages. A reload records 0 new ones and every stage is the same.
- An effort edited to city stage (ada-byron, land-office-city model) keeps that stage after the page is closed and reopened.
- A later snapshot with newer dates changes 0 recorded stages.
- `#reset-ledger=1` clears the record for review.

## Checks (node, no browser: `themes/town/prototype/check-frontier.mjs`)

| Part | Result |
|---|---|
| Determinism | Plan and terrain hash the same on two runs |
| Stage | 10 efforts; forced stage kept; later snapshot changes 0 |
| Rail | West main 65 m straight; station 153 m level, approaches 39 / 39; east main min radius 300 m; siding min 90 m, reverse straight 8.5 m; all 1.9%; gauge 1.44 m |
| Train | 39 m, 2,820 samples, overhang 0.04 m, coupler 0.05 m, nearest 0.9 m (engine by the water column) |
| Network | 12 routes, 0 loose; one level crossing (north trail and east main) |
| Bridges | Road and rail at 90 degrees, ends 10.5 to 12 m from water; the ford at 63 degrees |
| Grading | Roads 8% or less |
| Lots | 51 buildings, 2 surveyed lots: 0 overlaps, 0 blocked entrances, 0 without a door route |

## Page probe (headless, port 4192)

- 0 errors at 1440 and 2560.
- Clearance: 0 penetrations, 0 unsupported, out of 7,834 solids.
- Load: terrain 650 ms, models 272 ms, total 1.9 s.
- **Frames, day, 2560 x 1600** (load average 7 to 12):

| Run | Frames | Mean | p95 | p99 | Max | Within 16.7 ms | Over 33 ms | Draws | Triangles |
|---|---|---|---|---|---|---|---|---|---|
| First | 1,137 | 8.79 | 16.5 | 16.9 | 18.1 | 97.0% | 0 | 1,224 | 3.58 M |
| After the wagon fix | 1,129 | 8.86 | 16.6 | 17.1 | 18.3 | 95.9% | 0 | 1,224 | 3.55 M |

This is a short pan probe, not the f11 run (60 s, holds, pans, a train arrival, day and night). That run is slice 2's gate.

## Review images

`~/notes/sessions/2026-12-15/town/review-images-frontier-slice-1/`: gameplay, diagnostic, overview and two street views, each at 1440 and 2560. These are for my own checking; use the live page for review.

## Also done

- Round 7: added a quieter before and after frame rerun to `report-round-7.md` (load 5 to 13). p95 16.7 ms both ways, so the budget neither helped nor hurt the gentle pan.
- Shared pieces the frontier needed: a model folder, a yaw per placement and a terrain worker per page. Region terrain bytes are unchanged (hashes match HEAD before the change) and check-3d passes as in round 7.

## Next

Per Addendum 6: your sample review, then the trunk redraw (Addendum 5 checks plus the f3 and f4 items). No B2 rail bridge work before that.
