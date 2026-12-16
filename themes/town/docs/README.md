# Board skin: town view

**TL;DR: Phase 2 runs. The town view is its own page at /town on the board server (worktree branch `town-view`, local commits only), on sample data, with a switch for live data that is not connected yet. The main page and its bundle are unchanged (both builds hash the same; the main page requests nothing from /town). Gray boxes stand in for every building but the foundry. Terrain (river, pond, tailings) is drawn by the engine from outlines with gray ramps. Two things need Joshua: approve schema 1.1.0 (directions plus terrain ramps), and decide M1 when ready (held: every figure is a board fact).**

## What I need from you

1. **Approve schema 1.1.0** ([schema](schema/README.md)): direction `source` fields for the no-mirroring rule, and the terrain ramps file for water, banks and tailings. 1.0.0 stays valid and unchanged.
2. **M1, when you are ready** ([movement](movement.md)): ambient townsfolk. The prototype keeps the recommendation (none: streets empty when nothing runs) behind one setting, `ambientPeople` in `town/config.js`.

Phase 1 decisions, as answered 2026-12-13:

| # | Decision | Answer (all as recommended unless noted) |
| --- | --- | --- |
| S1 | Approve schema 1.0.0 as the asset agent's contract ([schema](schema/README.md)) | Approved |
| S2 | Mirroring ([schema](schema/README.md)) | Decided: no runtime mirroring; vehicles rendered per direction; walker mirrors only as repainted drafts; shadows never flipped. Schema 1.1.0 proposed to check it |
| T1 | District meaning ([town plan](town-plan.md)) | Main Street = top-level efforts; residential = sub-efforts; civic, rail and park = board machinery; mine edge = unassigned work |
| T2 | Which town an effort belongs to: no effort has an area today ([town plan](town-plan.md)) | Board stores area on the effort at creation, set once; until then a fixed project-to-town table |
| T3 | Stage thresholds ([town plan](town-plan.md)) | Camp 0 to 4 closed, railroad town 5 to 14, city 15+ |
| T4 | Effort closed without shipping ([town plan](town-plan.md)) | Fenced garden on its lot; does not count toward the stage |
| T5 | Lifecycle states: your 8 vs the board's design list ([town plan](town-plan.md)) | Use your 8; paused from stream status; orphaned branches as claims at the mine edge; board derives the state, skin only reads it |
| T6 | What building size means ([town plan](town-plan.md)) | Storeys from merged PRs (1 / 2 to 4 / 5 to 9 / 10+), capped by stage; frontage and design are decorative |
| L1 | No placement memory; four set-once facts ([lot rule](lot-allocation.md)) | Accept; board keeps id, created time, town and parent set-once and never hard-deletes efforts |
| M1 | No ambient people ([movement](movement.md)) | Held: the prototype keeps "every figure and vehicle is a fact" behind the `ambientPeople` setting |
| M2 | Scheduled train = a board refresh ([movement](movement.md)) | Yes, at most one per 90s, carrying merged-PR crates |
| M3 | Which deliveries bring a mail train ([movement](movement.md)) | Any inbox record delivered in the town, one train per 20s |
| C1 | Replay beats missed while away ([choreography](choreography.md)) | Up to 6 newest since the board's since-line, at double speed |
| C2 | How loud "needs you" is ([choreography](choreography.md)) | Telegram with a vermilion seal, the lead's turquoise eye blinking, a vermilion flag tip on the map pin, one telegraph click; nothing repeats after 6s but the eye |

## Documents

| File | What it is |
| --- | --- |
| [schema/README.md](schema/README.md) | Schema 1.0.0: what carried over, what was added, examples, checks and numbers, versioning. |
| [schema/town-asset.schema.json](schema/town-asset.schema.json) | The JSON Schema (draft 2020-12). |
| [schema/CHANGELOG.md](schema/CHANGELOG.md) | Schema history. |
| [schema/examples/](schema/examples/) | The live foundry sample (byte for byte), a gray-box building with two states, a walking worker, a locomotive. |
| [town-plan.md](town-plan.md) | World map, camera, plat, districts, growth, stages, lot visuals by state, art selection, asset count. |
| [lot-allocation.md](lot-allocation.md) | The placement algorithm, its guarantee and limits, a worked example, the property test. |
| [movement.md](movement.md) | Movers and their facts, lanes, overlap avoidance, trains, draw order. |
| [choreography.md](choreography.md) | Every beat with its triggering board fact and its end state. |

Code in `../tools/`: `validate.mjs` (schema and rules), `measure.mjs` (pixels), `plat.mjs` (the town plat), `lots.mjs` (the lot rule), `lots.test.mjs` (property test), `png.mjs` (PNG reader).

## What was checked

- **Schema:** 5 manifests valid (the live sample, its copy and the three new examples); 127 rule checks, 0 failures. The sample changed at 12:45 today (it gained `frontageTiles`, `identityCue`, palette roles and building states); the schema follows the revised version and the checks run against the live files.
- **Foundry pixels:** worker 23px (rows 89 to 111, foot row 112); door 27px (rows 80 to 106 at column 68); ground layer inside the footprint computed from `anchorPx` with 0 pixels outside and 2 to 6px inset at the vertices; smoke emitter on the chimney; all pixels in the 48-color palette, state-cue colors: 6 px in the furnace core, 1 px (the turquoise eye) in the worker figure, as revised 13:21. The 30px storey is not measured: the sample has no storey mark.
- **Lot rule:** 5 of 5 property tests pass over 400 seeded towns each; the "never moves" property fails as it should when the ordering key drops the created time.

## Phase 2: the town view

- **Where:** `town/` in the board repo worktree `~/.board/worktrees/board/town-view`, branch `town-view` from `origin/main`. The server change is one route: `/town` redirects to `/town/`, which serves `town/` (not `town/checks/`). Nothing in `next/` changed.
- **Run it:** `node prototype/serve-town.mjs 4191` starts an isolated copy of the server (temp data, background jobs off), then open `http://127.0.0.1:4191/town/`. World map, click a town, drag or scroll to pan, Play sample script, D for the debug panel.
- **Data:** `town/data/source.js` gives one interface with two sources: `sample` (the JSON plus a 16-step script) and `live` (throws "not connected"). The page's Data switch offers only sample. The mapping to the board's read API and event stream is written at the top of that file.
- **Sample:** 27 efforts in 3 towns (Dialpad railroad town, my tools and Ada camps), all 8 states, 3 chiefs, 8 leads, 7 workers; the script makes two towns grow to railroad towns. Built by `tools/make-sample.mjs`.

| Check (`town/checks/`) | Numbers (2026-12-13) |
| --- | --- |
| `camera.mjs` pan-only camera | scale 1, 2, 3 by device height; 5000 inputs: 0 scale changes, 0 moves from 1250 pinch inputs, 0 fractional positions, 0 views past bounds |
| `lots.test.mjs` lot determinism | 5 of 5 property tests, 400 seeded towns each |
| `lanes.mjs` lane overlap | sample script 240 s: 0 shared cells, 0 stuck passes, 0 lots moved; stress 36 trips: 0 shared cells, closest same-lane gap 0.61 tiles, 0 touching figures outside crossings, lots and the 2 stuck passes |
| `foundry.mjs` foundry sizes | worker 23 px, door 27 px, ground 0 px outside the footprint, 0 off-palette px; drawn footprint on the lot diamond, worst offset 0 px |
| `terrain.mjs` terrain | 0 off-palette px and 0 px on lots, streets or track in each town; 118 to 173 ms per town |
| Main bundle | `next/` built at `origin/main` and at the branch: 121 files each, hash diff empty; headless load of `/`: 5 requests, 0 under /town |
| Browser | headless load of /town: 0 page errors, 19 requests, all under /town |

Renderer: a 2D canvas, drawn at 1 art pixel and scaled by a whole number with smoothing off.
