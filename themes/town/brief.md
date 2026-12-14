# Brief: town planning and simulation for a board skin

You are a design-and-build agent (plain Dialpad login). Work folder: `~/notes/sessions/2026-12-13/board-skin/` (create `docs/` and `prototype/` inside it). Do not edit `~/notes/board`, `~/.claude`, or the source asset folder. Read-only on:
`/Users/hynes/Documents/Codex/2026-12-12/figma-plugin-figma-openai-curated-remote/outputs/foundry-style-sample/` (STYLE-GUIDE.md, placement.json, palette.json, review.html, foundry.png, packed-earth.png, ground-shadow.png, worker-scale.png, worker-shadow.png). Copy what the prototype needs into `prototype/assets/`.

Report to the chief of staff `t1` (Joshua's chief). Joshua reviews on a board card the chief creates, so write your documents to be read cold: bold TL;DR first, then "What I need from you" (decisions and unclear rules), then detail. Plain, terse, American spelling, no em dashes.

## Context (Joshua's words)
I run a personal "board" that manages AI coding agents. Work is organized into efforts, grouped into areas (Ada, Dialpad, my own tools). Each effort has facts: merged PRs, open questions, last activity, lifecycle state (proposed, active, needs you, with agents, shipped, stale, closed, paused). Agents are workers, leads and chiefs. I want a game-style skin: each area is a frontier town, drawn in isometric pixel art, that grows from a mining camp into a brick railroad city as work is finished. Assets are being made in parallel, so use gray placeholder boxes with correct footprints for now.

## Rules already decided
- The skin never adds data. Every visual maps to a board fact.
- Closed efforts become permanent buildings. Active efforts are construction sites. The town's stage (camp, railroad town, city) follows its cumulative closed efforts, so towns only grow.
- Fixed isometric camera, pan only. Fog or forest at the edges. A world map shows the towns; click one to enter it.
- Streets run along the grid axis from upper left to lower right, (+32,+16). A building's front is its lower-left face. Front facings go on the far side of the street, back facings on the near side.
- Tiles are 64x32 diamonds. Lots have 1 to 3 tiles of frontage and 2 of depth.
- The official ruler is in STYLE-GUIDE.md: worker 23 px, door 27 px, storey 30 px, tile 64x32.
- Use the foundry sample as the first real asset in the prototype; everything else stays gray boxes sized to the ruler.

## Manifest rule (important)
The asset manifest must EXTEND the attached `placement.json` format: same field names, coordinates, anchor convention and layer order, not replace it. Add what the town needs: states, overlays, animations with per-frame ms, frontageTiles, and lot rules. Candidate fields from the original brief: id, footprint, anchor point, facing, states, overlay layers, animations (frames, per-frame ms, loop or one-shot, event markers), palette family. Keep `foundry-style-sample/placement.json` valid under your schema unchanged (prove it with a validator run). You OWN the schema. Any change to it after review goes to Joshua for approval, because the asset agent builds to it: version it (`schemaVersion`) and keep a changelog.

## Deliverables
1. **Asset manifest schema** (JSON Schema file + a short README + 3 example manifests: the foundry as-is, a gray-box building with 2 states, an animated walker/train with frames and event markers) shared with the asset agent.
2. **Town plan**: districts (Main Street, civic row, rail and industry by the river, residential, park, the mine edge), how a town grows block by block, and which effort types or states go where.
3. **Lot allocation rule**: given the board's efforts, deterministically place each one on a lot, so the same data always gives the same town, and a new effort never moves an existing building. Specify the algorithm precisely (ordering key, hash if any, what happens when a district is full, what happens to an effort whose state changes, stage upgrades that must not move buildings). Include a property test.
4. **Movement design**: walkers on boardwalks, wagons on streets, trains on a schedule plus arrivals when messages are delivered, agents walking to the lot of the effort they are working on. Include paths and how traffic avoids overlaps.
5. **Event choreography**: what plays when an effort starts, needs me, gets an answer, ships, closes, goes stale, or when a worker spawns or gets stuck. Each beat names the board fact that triggers it.
6. **Working prototype** (canvas or three.js, your pick with a one-line reason; placeholder boxes except the foundry), driven by a sample JSON of efforts and agents (make a realistic sample: about 25 efforts across 3 areas, all 8 lifecycle states, agents of each role), with movement along paths and a pan-only camera, world map with clickable towns.

## Process (do in this order)
1. **Phase 1 only first: deliverables 1 and 2 (schema and town plan), plus the lot rule (3) and the movement and choreography designs (4, 5) as documents.** Then STOP and report to `t1` with `hc send t1 "..."` (one short message with the paths). Do NOT build the prototype until `t1` tells you review is answered. Read the reply on your screen; do not poll.
2. Ask where a rule above is unclear rather than guessing: put each question in "What I need from you" with your recommended answer, one decision per question, with enough context to answer cold.
3. Phase 2 (after approval): the prototype with the sample JSON, and report with how to run it.

## Rules
- Do not ask Joshua anything directly; questions go in the documents and to `t1`.
- Do not launch visible GUI windows. Browser checks run headless (Playwright headless shell or equivalent), hidden, one at a time, hard timeout, and kill your own processes by pid at the end. Serve the prototype only with a static server you start in the background and stop when done, unless `t1` says to keep it.
- Cap memory: one test or browser process at a time; stop servers you start.
- Never use `git add -A`; this folder is not a git repo, do not init one.
- No agent attribution anywhere. Never mention other projects or products by name in the documents beyond what is above.
- Measure, do not eyeball: footprints, anchors, tile math, door and worker heights are checked in a script that reads the manifest and prints numbers.
- Report at the end of each phase: what is done, what was checked (numbers), what is unclear.
