# Construction states, event triggers and night mode (proposal)

Round 5 items 8, 9 and 11. Nothing here is built. Joshua approves it on a card first.

## TL;DR

- **Lot states (item 8):** each lot's state comes from five board facts: the effort row, its branches and PRs, its agent runs, and the last event on its stream. Stakes until a PR is opened, a frame once one is, the model once one merges. A storey at 4 and 8 merged PRs, a wing at 12, a better sign at 20. Closed when the effort is done. Boarded up after 14 days with no event, the same 14 days the board already uses for red.
- **Vehicles (item 9):** each kind of vehicle comes from one kind of board change, with a limit per town and a cap of 4 moving vehicles per region. The scheduled train on each refresh goes away, because a refresh changes nothing. The text after "Walkers and birds" was cut off, so this file does not cover those rows.
- **Night (item 11):** a cool, low moon key light and softer shadows, not a dimmed sun. Windows are lit only where an effort has a running worker. Ambient buildings get a sparse lamplight scatter from the same stable per-slot hash as the ambient proposal. Window light is a pale warm white, kept away from the amber work cue by a measured color check.

## What I need from you

1. **Thresholds:** are 4, 8, 12 and 20 merged PRs right for storey, storey, wing and sign? Recommended: yes. They reuse today's 1 storey per 4 merged PRs, capped by the town stage.
2. **Stale:** 14 days with no event on the effort's stream and no running worker? Recommended: yes, the same number as the board's red "Updated".
3. **Refresh train:** drop it? Recommended: yes. "Never as ambient traffic" rules it out.
4. **Rate limits:** accept the table in section 2? Recommended: yes. The numbers are a starting point to tune by watching.
5. **Rest of item 9:** please send the text after "Walkers and birds".
6. **Night window color:** accept the color rule in section 3? Recommended: yes.

## 1. Construction states (item 8)

The board fields read, from the board's store (`board.db`) and the town's snapshot (`town/data/source.js` maps one onto the other):

- `efforts`: `id`, `parent_id`, `status` (`planned`, `active`, `done`), `created_at`, `stream_id`.
- `branches`: `effort`, `pushed`, `pr_number`, `pr_state` (`OPEN`, `MERGED`, `CLOSED`), `stage`, `updated_at`.
- `prs`: `task_id`, `repo`, `n`, `state` (counted per effort through its tasks).
- `agent_runs`: `effort_id`, `status` (`running`, `blocked`, others), `started_at`, `ended_at`.
- `events`: `stream_id`, `at`, `kind`.

`mergedPrs` below is the number of distinct PRs of the effort whose state is `MERGED`, from `prs` and `branches.pr_state`. A PR is counted once even if both tables hold it.

| Lot state | Rule (all from the fields above) | What it looks like |
| --- | --- | --- |
| Surveyed lot | The effort exists (a sub-effort: `parent_id` set). No branch with `pushed` or a `pr_number`, and no `agent_runs` row. | Stakes and string on the lot, as today. |
| Framing | At least one PR opened (`pr_number` set, or a `prs` row), and `mergedPrs` = 0. | A frame and scaffold to the storey count, lumber on the deck (today's construction look). |
| Built | `mergedPrs` ≥ 1. | The asset model for the lot. |
| Additions | `mergedPrs` ≥ 4: a second storey. ≥ 8: a third, up to the stage's maximum. ≥ 12: a side wing where the lot is wide enough. ≥ 20: a better sign. | One step at a time, never back down. |
| Closed | `efforts.status` = `done`. | Calm and finished: no scaffold, no workers, no smoke, doors shut. The model stays at its last size. |
| Stale | Not done, no `events` row on its `stream_id` for 14 days, and no `agent_runs` row with status `running`. | Boarded windows and door, matching the ghost town. A town whose founding effort is stale is a ghost town, as today. |

Rules across states:

- A state is worked out again from the facts on every snapshot. Nothing is stored in the scene.
- A lot only moves forward through surveyed, framing, built and additions. Done and stale can come from any state.
- Leaving stale goes back to the state the facts give. A new event, or a run starting, lifts the boards.
- A PR closed without merging does not move a lot back. If nothing else happens, the lot goes stale after 14 days.
- Change playback: a short build-up of about 1.2 s. The scaffold rises, then the model rises 2 m into place with a puff of dust. Boards go on in 0.6 s. Under reduced motion every change is a 0.45 s cross-fade, with nothing moving.

## 2. Event triggers (item 9)

Vehicles appear only when something changes on the board. Each row reads one change between two snapshots, or one row in `events`.

| Board change (field) | Scene event | Limit |
| --- | --- | --- |
| A PR merged (`prs.state` or `branches.pr_state` becomes `MERGED`; `events.kind` = `pr`) | Railroad towns and up: a train arrives at the town's depot. Camps: a stagecoach. | One per town per 90 s. Merges inside that window ride the same train. |
| A sub-effort is created (new `efforts` row with `parent_id`) | A stagecoach from the seat to the town. The new lot gets its stakes when the coach arrives. | One coach per town per 60 s. Several new sub-efforts share it. |
| An agent is assigned (`events.kind` = `agent_registered`, or a new `agent_runs` row on the effort) | A stagecoach brings the worker. They walk from the depot or the edge of town to the lot, as now. | Shares the coach limit above. A second worker within 60 s walks in from the edge. |
| Work started (the effort's first `pr_number`, or `branches.stage` moves to `pushed`) | A freight wagon of lumber goes to the lot, and the frame starts. | One per lot ever (only the first time). One per town per 60 s. |
| A new question for Joshua (`events.kind` = `decision` raising the effort's open `questions`) | The telegraph runner runs from the telegraph office to the lot, and the telegram marker appears. | One runner per effort per 30 s. The marker shows at once whatever the limit. |
| A question answered (`card_answered` or `card_resolved`) | The marker leaves. No vehicle. | None. |
| A message between efforts (inbox record from one effort to another) | Train, coach or runner, as today. | One per pair of efforts per 60 s. |
| An effort done (`efforts.status` becomes `done`) | No vehicle. The lot settles to closed. | None. |
| A worker blocked (`agent_runs.status` = `blocked`) | The worker sits at the lot, as today. No vehicle. | None. |
| A board refresh (refresh count) | Nothing. The current scheduled train is removed. | Not applicable. |

Across all rows: at most 4 vehicles moving in a region at once. Later ones wait their turn in order, and anything that has waited more than 2 minutes is dropped, while its state change still shows. Under reduced motion no vehicle runs, and each change lands as its fade.

**Walkers and birds:** the item 9 text was cut off at "Walkers and birds". Nothing here covers them, and today's townsfolk (decision 13) stay as built in round 5 item 6 until the rest of the text arrives.

## 3. Night mode plan (item 11)

The rig, in `scene/kit/lighting.js` beside the day rig, switched as a whole:

- **Moon key light:** a cool blue-gray directional light (about 7000 to 8000 K) at about 25 degrees elevation, from the opposite side of the sky to the sun, at roughly a sixth of the sun's strength. It is a different light, not the sun turned down.
- **Fill and sky:** a dark blue hemisphere fill, the sky to a deep blue gradient, the fog darker and bluer, and the exposure lowered so the ground still reads.
- **Shadows:** the same fitted box and 2048 map as by day, with a wider soft filter (radius about 3 texels) and a lower shadow strength.

Window light follows the board:

- An effort building's windows are lit only while it has active work: an `agent_runs` row with status `running` on that effort or one of its sub-efforts. A blocked, done or stale lot is dark.
- Ambient buildings get a sparse, fixed lamplight. A building is lit if the stable per-slot hash from the ambient proposal, taken modulo 100, is below 20 (about 1 in 5). It is dimmer than an effort building's windows, never changes between visits, and never responds to the board.
- The asset agent is delivering emissive windows, lanterns and lit signs as switchable materials. Their names are not known yet, so the plan does not guess them. The switch is one function that takes the lit set and turns those materials on.

Window light must never read as the amber work cue (`#ffcf05`, also `CUE_COLORS.work`):

- The window color is a pale warm white, about `#ffe8c8`, with saturation 0.22 or less. The cue's saturation is 0.98.
- Measured check, added to check-3d when this is built: render the night view, sample every lit window's pixels, and require all three:
  - CIEDE2000 color difference from `#ffcf05` of at least 25 (and from the needs-you cue `#fa4b15` too);
  - HSV saturation of 0.35 or less;
  - no lit window pixel inside the cue's on-screen footprint.
- The same check runs on the lantern and sign materials when they arrive.

Order: build after items 1 to 7 are signed off and the asset agent's materials land. The day rig and today's checks stay as they are.
