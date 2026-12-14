# Event choreography

**TL;DR: A beat is a short animation (6s or less) that plays when the skin sees a board fact change between two refreshes. Each beat names its trigger, plays on the lot or route that fact belongs to, syncs to the animation event markers in the manifests, and always ends in exactly the still picture the new facts produce, so a beat can be skipped or cut short without drawing anything wrong.**

## What I need from you

1. **C1. Beats you missed while away.** Recommended: when you enter a town, draw the current state at once, then replay up to the 6 newest beats whose facts are newer than the board's since-line (what is new since you last looked), at double speed. Older ones are skipped. If the skin cannot read the since-line, no replay: you see only the current state and live changes. Alternative: no replay ever, which keeps the skin free of any notion of "you".
2. **C2. How loud "needs you" is.** Recommended: a flag with a vermilion tip at the lot front, the lead holding a telegram with a vermilion seal while its turquoise eye blinks, a pennant on the town's world-map pin, and one telegraph click; no sound unless sound is turned on, and nothing that repeats after the first 6s beyond the eye blink. Alternative: the pin also bounces until answered.

## How beats are detected

- On each refresh the skin compares the new board facts with the previous ones: each effort's lifecycle state, merged-PR count, the runs and their status, inbox records, and the count of closed efforts per town. Each difference is one trigger, stamped with the time of the fact (event time where the board gives one, otherwise the refresh time).
- On first load nothing plays: the town is drawn as the facts stand (C1 covers replay).
- Per town, at most 3 beats play at once. The rest queue in fact-time order. A beat queued for more than 60s jumps to its end state. Beats in a town you are not looking at play no animation; that town's world-map pin pulses once.
- Reduced motion: every beat jumps to its end state, and the pin shows a static dot instead of pulsing.

## Beats

Times are from the start of the beat. Markers in `code` are animation event markers from the manifests (see `schema/examples/`).

### Effort proposed
- **Trigger:** a new effort appears with state proposed.
- **Plays:** a surveyor walks from the land office to the effort's new lot (it already belongs to the effort, per the lot rule), drives four stakes (one per 400ms), strings the line; a rolled map appears in the land office window.
- **Ends with:** lot `staked`; land office map count +1.

### Effort starts
- **Trigger:** an effort's state becomes active, either new or from proposed.
- **Plays:** stakes pulled, the foundation outline rises from the ground over 800ms with dust from `emittersPx.dust`; the lead (if registered) walks from the town hall to the lot entrance and stays.
- **Ends with:** `construction` at the current storey count; land office map count −1 if it was proposed.

### Needs you
- **Trigger:** state becomes needs you (the board: an open required question, a proposal or a review request on one of the effort's cards).
- **Plays:** the lead walks to the telegraph office (in a camp: the notice board), the office clicks for 1s, the lead walks back; the flag with the vermilion tip goes up at the lot front and the lead holds the telegram (vermilion seal); the lead switches to `wait-blink` (`eye-on`, `eye-off`); a figure appears on the courthouse steps; the town's world-map pin raises its pennant.
- **Ends with:** `construction` + `needs-you-telegram`; lead in `waiting`; one figure per open decision on the courthouse steps.

### Gets an answer
- **Trigger:** state goes from needs you to with agents (the board: you answered, shown by a card-answered event, and the agent has not replied yet).
- **Plays:** the inbox record for your answer is delivered to the chief, which brings the mail beat below; a runner carries the telegram from the depot (in a camp: from the rider) to the lot; the lead takes it, the telegram with the vermilion seal comes off the post, the lead returns to idle, the courthouse figure leaves; any workers on the lot switch to `hammer` (`hammer-hit` sparks from `emittersPx.sparks`).
- **Ends with:** `construction`, no telegram; the pennant on the pin drops if no other effort in the town needs you.

### Agent replies
- **Trigger:** state goes from with agents back to active (the agent replied).
- **Plays:** the chief walks from the town hall to the lot, pauses 6s, walks back.
- **Ends with:** no change on the lot.

### PR merged
- **Trigger:** an effort's merged-PR count goes up.
- **Plays:** with the next scheduled train (M2 in `movement.md`) a crate arrives at the freight shed, a wagon takes it to the lot, stops at the frontage, unloads (`drop`): one more crate on the apron, and if the storey count goes up (T6 in `town-plan.md`), the scaffold climbs one storey over 600ms. Residential lots: a porter carries the crate from the cross street. In a camp the wagon comes down the mine road instead.
- **Ends with:** crate count and storeys match the merged-PR count (crates shown up to 3).

### Ships
- **Trigger:** state becomes shipped (the board: every linked PR merged or the ticket done).
- **Plays:** the crew stops; scaffold-down one-shot: `planks-drop` (dust), `reveal` (swap to the finished building of the effort's family, stage and storeys); bunting runs out along the eaves over 500ms and the pennant rises above them; the park bandstand plays for 4s.
- **Ends with:** `shipped`.

### Closes
- **Trigger:** state becomes closed (you closed it, or the agent finished and its worktrees were removed).
- **Plays:** bunting and pennant come down; the lead walks to the park and sits, or leaves if unregistered; the building settles to calm.
- **Ends with:** `idle`, permanent. Under T4, a never-shipped effort's site is cleared and a fence and garden are planted instead. If this close raises the town's stage, the stage beat follows.

### Goes stale
- **Trigger:** state becomes stale (the board: no activity for N days, or the work is done but the effort is still open).
- **Plays:** workers on the lot walk off to the depot; weeds creep across the approach in three steps over 1.5s; on a finished building, crossboards go across the door.
- **Ends with:** `construction` + `weeds` (unfinished) or `stale` (finished).

### Paused, and resumed
- **Trigger:** state becomes paused (the stream's status is paused); resumed when it returns to active.
- **Plays (paused):** a figure closes the low gate and folds the tarp onto it. **(resumed):** the gate opens and the tarp is carried off.
- **Ends with:** `paused`, or `construction` + `paused-gate` on an unfinished site; resumed returns to `construction`.

### Worker spawns
- **Trigger:** a run starts (a run appears with status running) for an effort in this town.
- **Plays:** it rides the next mail and passenger train (stops: `stop`, then it steps off), walks the boardwalk to its effort's lot, takes the next free work spot and starts `hammer`. In a camp it walks in from the mine road. The foundry lights (`active`) if no other run in the town was running.
- **Ends with:** worker at its work spot, `working`.

### Worker gets stuck
- **Trigger:** a run's status becomes blocked (its result lists permissions it was denied).
- **Plays:** the worker stops mid-swing, sits on a crate (`sit-stuck`), raises a hand every second (`raise-hand`); its turquoise eye stays lit.
- **Ends with:** worker `stuck` at its spot until the run is stopped (it walks to the depot and leaves) or a new run takes over (the new worker arrives and the stuck one leaves).

### Worker finishes, stops or fails
- **Trigger:** a run's status becomes finished, stopped or failed.
- **Plays:** the worker sets down its tool, walks to the depot and boards the next train (`board-train`, `gone`); failed runs walk slumped. If it was the town's last running run, the foundry fire dies down (`idle`) over 2s and the smoke stops.
- **Ends with:** the worker gone; foundry `idle` when no run is running.

### Message created, and delivered
- **Trigger:** an inbox record is created for an agent in this town (created); its delivery is recorded (delivered).
- **Plays (created):** the telegraph office clicks for 1s; in a camp, a rider sets off from the left edge. **(delivered):** the mail and passenger train (railroad town and city) or the rider arrives; a runner carries the message to the receiving agent wherever it stands, which pauses for 600ms, then the runner returns.
- **Ends with:** no change on any lot.

### Stage up
- **Trigger:** the town's count of closed efforts crosses a threshold (T3 in `town-plan.md`).
- **Plays:** a wave runs from the mine edge to the frontier over 4s: street surfaces change block by block (dirt to planks, planks to brick and cobble), each building swaps to its family's art for the new stage in place with a puff of dust; on reaching railroad town, track is laid from upper left to lower right over 2s, the depot, water tower, telegraph office and freight shed rise on their fixed lots, and the first scheduled train arrives.
- **Ends with:** the town drawn at its new stage. No lot changes.

## What never animates

Nothing plays without a trigger in the board facts. Water, tree sway, flag flutter and smoke from a lit fire are the engine's ambient motion and carry no news (M1 in `movement.md`).
