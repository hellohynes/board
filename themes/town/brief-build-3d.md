# Brief: build the 3D /town (phase 3, approved)

You are the town builder (plain Dialpad login, Opus). The earlier town agent was closed to free memory; everything it knew is in files. Read these first, in order:

1. `~/notes/sessions/2026-12-13/board-skin/notes.md` (history)
2. `docs/3d-merge-plan.md` (the plan; D1 to D4 are now decided, see below)
3. `docs/town-plan-2.md` (region of small towns), `docs/lot-allocation.md`, `docs/movement.md`, `docs/choreography.md`, `docs/schema/README.md`
4. Joshua's answers: `~/notes/sessions/2026-12-13/decisions/board-skin-phase1/board-answers.json` (the board relayed them to the chief; the text below is the same)

Work folder: `~/notes/sessions/2026-12-13/board-skin/`. Code worktree: `~/.board/worktrees/board/town-view` (branch `town-view`, last commit `caa34ae`, local only). Do not edit `~/notes/board` itself, `~/.claude`, or the asset agent's source folder (read-only: `/Users/hynes/Documents/Codex/2026-12-12/figma-plugin-figma-openai-curated-remote/outputs/`, including the frontier 3D sample). Never `git add -A` in the worktree; never leave a `node_modules` symlink there. No push, no PR: local commits only.

## Decisions (Joshua's answers, 2026-12-14)

1. **Manifest 2.0.0: approved.** The three foundry failures are the foundry's, not the manifest's. Cue lights must be switchable materials, on only when the state is true, never baked into always-lit parts. Do not change the real asset; write a short request note for the asset agent (`docs/asset-agent-requests.md`): cue lights switchable, slag pile and stock inside the lot, named state nodes and `attach:*` points, figures/horses/wagons as separate models. Gray boxes stand in until models arrive.
2. **One-sided streets.** Buildings on the far side only. Dress the near side with low pieces that do not hide the street: hitching rails, troughs, a corral fence, wagons, crates. 15 slots per site, largest effort today is 9.
3. **Card click: same tab** with the saved camera view; **Cmd or Ctrl click opens a new tab**, like a normal link.
4. **Terrain: generated in the browser from a seed.** Deterministic, so a region looks identical every visit; cache the result in the browser (IndexedDB or Cache) so repeat visits skip the generation. Report load time against the 1.5 s budget.
5. **Site size 24 tiles.** No "full" marker. When a town runs out of lots, older finished buildings merge into larger brick blocks, so the town gets denser. Nothing moves (extend `lot-allocation.md` with the merge rule and a property test: same data gives the same town, a new effort never moves a building, a merge never moves a neighbor).
6. **Region navigation: switcher plus inset map.** Show the vermilion count on each region button.
7. **Town position: grid rings.** Add a small deterministic offset inside each plot so towns do not read as a checkerboard, and generate the terrain around the towns, routing rivers and roads so towns sit at crossroads and crossings. The order stays fixed; the land adapts to it.
8. **Region seat: the seat.** Keep it consistent with earlier mappings: unassigned cards are dead letters at the post office; orphaned branches are unregistered diggings at the region edge, not the mine. Confirm those mappings in the docs, or say why the mine is better (one paragraph in `town-plan-2.md`).
9. **Supporting links: add supports.** It is a board change, not a skin change; the skin never adds data. Write a small board-rebuild proposal (`docs/supports-proposal.md`): probably an optional `supports` parameter on `start_effort`, with the reason and the sample. Use sample data only until it is approved. Do not touch the board code.
10. **Town stage thresholds 3 / 20 / 10 / 80** (as in the plan). Lint (23 merged) and the config agent (42) become railroad towns today.
11. **Small and stale towns: as described.** Abandoned and finished are different.
12. **Messages between towns: train, coach, runner** (as in the plan).
13. **Townsfolk: few.**
14. **Start building: go.**

Scene notes to carry into the build: no grass animation; gradual grass edges; banks with real height so the camera hides near shallows; stronger water; submerged rocks; pine and aspen forests at the edges; bridges only at real crossings; steady 60 fps on a laptop, measured and reported (how: a hidden headless run that records frame times for 10 s of pan and zoom; say what hardware).

## Build

Follow the plan in `docs/3d-merge-plan.md` steps 1 to 6 (copy then split, swap the street for the plan's layout, movement, markers, clicks, retire 2D), using decisions above where they change it. Keep the checks table of the plan and print numbers for each. Main page rule: main bundle byte-identical to `origin/main`; the main page requests nothing under /town.

Work in small local commits on `town-view`. If something in the decisions conflicts with a rule in the docs, follow the decision and list the conflict in the report.

## Rules

- Hidden headless browsers only (Playwright headless shell), one at a time, hard timeout, kill your own processes by pid. No visible windows.
- Cap memory: one browser or test process at a time; the server runs on a spare port (4191) and you stop it when done unless the chief says to keep it.
- Do not ask Joshua anything. Questions go in the report with your recommended answer.
- Plain, terse, American spelling, no em dashes. No agent attribution anywhere.
- Never mention other products by name beyond what the docs already say.

## Report

Write `~/notes/sessions/2026-12-13/board-skin/report-build-3d.md`: bold TL;DR, what I need from you, what was built, checks with numbers (including 60 fps and terrain load time), conflicts, what is not done. Add a section "How to run it" with the exact command. Then `hc send t1 "town 3D build done, report at <path>"`. If you must stop early, write the report with what is done and say so.
