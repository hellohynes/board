# Construction states, event triggers and night mode (proposal)

Round 5 items 8, 9 and 11. Approved by Joshua on 2026-12-14 (card town-construction-events-night, all five choices yes), with his changes below. Nothing here is built yet: it builds after round 6 items A to D and his sign-off on them.

## TL;DR

- **Lot states (item 8):** each lot's state comes from five board facts: the effort row, its branches and PRs, its agent runs, and the last event on its stream. Stakes until a PR is opened, a frame once one is, the model once one merges. A storey at 4 and 8 merged PRs, a wing at 12, a better sign at 20. Closed when the effort is done. Boarded up after 14 days with no event, the same 14 days the board already uses for red. The first new event or running worker takes the boards down right away.
- **Vehicles (item 9):** each kind of vehicle comes from one kind of board change, with a limit per town and a cap of 4 moving vehicles per region. A vehicle a limit blocks is dropped at once, never queued. Vehicles are a flourish: every change also shows on the lot or a marker. The scheduled train on each refresh goes away, because a refresh changes nothing. Walkers and birds stay ambient: no board event drives them.
- **Night (item 11):** a cool, low moon key light and softer shadows, not a dimmed sun. Windows are lit only where an effort has a running worker. Ambient buildings get a sparse, fixed lamplight scatter from the same stable per-slot hash as the ambient proposal, measured at half the brightness of an effort window or less. Porch lanterns and lit signs on the saloon, hotel and theater stay on all night. Window light is a pale warm white, kept away from the amber work cue by a measured color check.

## What I need from you

Nothing open. The rest of item 9 arrived: walkers and birds stay ambient (section 2).

### Decided (2026-12-14)

All five choices were approved as recommended:

1. **Thresholds:** 4, 8, 12 and 20 merged PRs for storey, storey, wing and sign.
2. **Stale:** 14 days with no event and no running worker. Reversible right away (section 1).
3. **Refresh train:** dropped.
4. **Rate limits:** the table in section 2, with one change. A blocked vehicle is dropped, never queued, and every change also shows on the lot or a marker.
5. **Night color rule:** the rule in section 3, keeping the ambient scatter. Added: a brightness check, and always-on lanterns and signs on the saloon, hotel and theater.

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
- Leaving stale goes back to the state the facts give. The first new event on the stream, or the first `running` agent run, takes the boards down right away: on the next snapshot, with no wait and no minimum time boarded.
- Check when built: a lot boarded at 14 days, then given one new event (and, separately, one running agent run), shows no boards on the next snapshot and plays the boards-off change.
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

Across all rows: at most 4 vehicles moving in a region at once.

- **No queue:** a vehicle that a limit blocks (the per-town, per-lot, per-pair or region cap) is dropped at once. It is never queued or run later, so no backlog of stale trains builds up while the page is hidden or busy.
- **Vehicles are a flourish, never the only signal:** every board change that has a vehicle also shows on the lot or a marker on its own: the new stakes, the frame, the model, the telegram marker, the worker at the lot. That change lands on the snapshot that carries it, whether or not the vehicle runs.
- **Check when built:** for each row in the table that has a vehicle, apply the change with every vehicle blocked (region cap 0). The lot or marker must show the change on that snapshot. Then apply it 10 times inside one limit window and count vehicles: no more than the limit, and none start after the window closes.
- Under reduced motion no vehicle runs, and each change lands as its fade.

**Walkers and birds stay ambient.** They are not driven by board events and carry no board meaning. Today's townsfolk (decision 13) already work this way, as built in round 5 item 6. Birds, like townsfolk, are ambient scenery. Birds are not built in the town yet, and this proposal adds nothing for them.

## 3. Night mode plan (item 11)

The rig, in `scene/kit/lighting.js` beside the day rig, switched as a whole:

- **Moon key light:** a cool blue-gray directional light (about 7000 to 8000 K) at about 25 degrees elevation, from the opposite side of the sky to the sun, at roughly a sixth of the sun's strength. It is a different light, not the sun turned down.
- **Fill and sky:** a dark blue hemisphere fill, the sky to a deep blue gradient, the fog darker and bluer, and the exposure lowered so the ground still reads.
- **Shadows:** the same fitted box and 2048 map as by day, with a wider soft filter (radius about 3 texels) and a lower shadow strength.

Window light follows the board:

- An effort building's windows are lit only while it has active work: an `agent_runs` row with status `running` on that effort or one of its sub-efforts. A blocked, done or stale lot is dark.
- Ambient buildings get a sparse, fixed lamplight, as agreed, so the town is not dark between workers. A building is lit if the stable per-slot hash from the ambient proposal, taken modulo 100, is below 20 (about 1 in 5). It never changes between visits and never responds to the board.
- Ambient lamplight must stay clearly dimmer than an effort window, so the two cannot be confused. The ambient window material runs at 0.35 of the effort window's emissive intensity, the same color.
- Porch lanterns and lit signs on the saloon, hotel and theater are on all night. They are not part of the ambient scatter and not tied to any worker.
- The switch is one function that takes the lit set (effort windows, the ambient scatter, the always-on lanterns and signs) and turns those materials on.

Materials the asset agent must deliver (named in each model's contract, emissive, with emissive intensity 0 by day so the scene switches them):

- **Every effort building and every ambient building:** one window glow material on the window glass (and the door glass where there is one), separate from the day glass.
- **Saloon, hotel and theater:** a porch lantern material (glass and flame) and a lit sign material, each separate from the windows, listed in the contract as night always-on.
- **Each:** one material per role, shared by every window or lantern on the model, so a whole building switches in one change and costs no extra draw calls.

Measured brightness check, added to check-3d when this is built:

- Render the night view with one effort building lit (a running worker) and its ambient neighbors lit by the scatter.
- Take the mean relative luminance of the lit window pixels of each building, background subtracted.
- **Require:** every effort window is at least 2.0 times as bright as every ambient window. The 0.35 intensity gives about 2.9 times, so lighting and fog can eat some of it and still pass. Also require the brightest ambient window's mean to be below the dimmest effort window's mean.
- Always-on lanterns and signs are outside this ratio, but the color check below applies to them.

Window light must never read as the amber work cue (`#ffcf05`, also `CUE_COLORS.work`):

- The window color is a pale warm white, about `#ffe8c8`, with saturation 0.22 or less. The cue's saturation is 0.98.
- Measured check, added to check-3d when this is built: render the night view, sample every lit window's pixels, and require all three:
  - CIEDE2000 color difference from `#ffcf05` of at least 25 (and from the needs-you cue `#fa4b15` too);
  - HSV saturation of 0.35 or less;
  - no lit window pixel inside the cue's on-screen footprint.
- The same check runs on the lantern and sign materials when they arrive.
- Ambient lamplight uses the same color rule as effort windows. Only brightness tells them apart.

Order: build after round 6 items A to D are signed off and the asset agent's materials land. The day rig and today's checks stay as they are.
