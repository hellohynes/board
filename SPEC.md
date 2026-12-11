# Board spec

This is the exact behavior reference for the board. `README.md` covers the product and how to run it.

A live heads-up board of the work, on http://127.0.0.1:4177/ (this machine only). The page is the Vue 3 + Dialtone app in `next/`, built to `next/dist` and served by `server.mjs`. There is one board: no second port to keep running. The earlier plain-HTML page is archived in `_archive-old-page/` (rollback: `_archive-old-page/ROLLBACK.md`).

The board builds itself from files the chief of staff already keeps; `board.json` is only extra context on top.

- **Decision cards.** Every `~/notes/sessions/<date>/decisions/<folder>/` with an open decision (`decisions.json` + `state.json`) is a card in
  "Waiting on you" (`decision:<date>/<folder>`). Folders starting with `_` (`_closed`, `_held`) are ignored, so moving a folder there removes
  the card. The drawer renders the page's summary, blocks and one form per open decision (choice, multi, toggle, text; scale and rank are
  read-only with a note). Stream: a `stream` field in `decisions.json`, else `decisionStreams` in `board.json`, else the folder name's
  prefix, else "Other". "Send answers" sends ONE line, `BOARD ANSWER card=<date>/<folder> answers=<json> attachments=.. record=.. answers-file=..`,
  writes the inbox record, and writes `<folder>/board-answers.json` (one entry per send). `decisions.json` and `state.json` are never written.
  A second send to the same card is kept next to the first and the page says so. A malformed file shows in a notice; the rest still loads.
  A hand-written Waiting card whose id is the folder name (or its prefix) is hidden behind the auto card.
- **Streams.** The stream list and the Streams view come from `~/notes/memory/streams/*.md`; watched live, never written. `board.json` streams keep the lead
  and terminal, matched by id, by `slug` (the stream file name) or by a unique "<id>-" prefix. Files with no board stream show with no lead.
  The Streams view is a real `<table>` (Dialtone's `d-table` for borders, header and caption), one row per stream whether or not it has a card. Columns: Stream | Waiting on | Status | Now | Next | Upcoming | Updated.
  The stream name is the row header (`<th scope="row">`); its button shows that stream's cards. Collapsed rows show one line per cell (ellipsis, full text in the tooltip), plus the status badge, the "Missing: Now, Queue" chip and a
  stale-date indicator (red and a "22d" count). A chevron button in the row header (`aria-expanded`, `aria-controls`) opens a detail row under it that spans every column and holds the full Waiting on, Now, Next and Upcoming text, About,
  Where it stands, Ticket order, Lead, "Show N open cards" and "Message the lead". "Expand all / Collapse all" sits above the first group. Open rows are kept by stream id across live updates (focus stays on the button) and in the tab's
  sessionStorage. Each group (Active and blocked, Paused, Done) is its own table with a hidden caption. In a narrow window the table keeps its width inside a focusable scroll region ("... table") with the Stream column pinned, so the page
  itself never scrolls sideways; the detail text stays pinned to the visible width.
  Fields read from a stream file: frontmatter `next` (one line, 140 characters at most, owner first); `## Now` (lines like "- t1pt (lead-data-model): building Round 5-2",
  or "Nothing running (checked 2026-12-01)."); `## Queue` (lines `- <KEY or no ticket> | <title> | <feature|bug|follow-on|decision|chore> | <blocked by or needs>`,
  or one reason line such as "- Stream complete"); `## Waiting on` (lines naming who); plus the first lines of `## Where it stands` and `## Ticket order`.
  Heading names are case-insensitive and a section ends at the next `#` or `##` heading. Now shows the first two lines (with no Now section, or an empty one,
  it says "Working: <name>" when the lead's terminal is working, else "Nothing running"). Upcoming shows the count and the first two titles, or the reason line
  when there are no items. Waiting on shows the stream's "N waiting" card count and the first waiting line. "More" opens the full Now, Queue, Waiting on,
  Where it stands and Ticket order in the row. A file with no Now or Queue section is not migrated yet: Next falls back to the old `next` cut to 160 characters,
  Upcoming says "Not listed yet", and a plain chip "Missing: Now, Queue" lists what is absent (Next counts when empty). Updated turns amber after 7 days and red
  after 14 (active and blocked streams only). Active and blocked streams sort with waiting cards first, then the most stale first; Paused and Done start collapsed.
  The name button shows that stream's cards on the board. `node bin/streams-audit.mjs` (the chief runs it at each stopping point) checks every active or blocked
  stream file (`BOARD_STREAMS` overrides the folder): it prints one line per stream and exits 1 when a Dialpad stream is missing Next, Now or Queue, has a `next`
  over 140 characters, has a Queue with no items and no reason line, or was updated over 14 days ago. Streams named `ada-*` are listed under "Ada (not enforced)".
- **Efforts.** The Efforts tab (between Board and Streams) lists the store's streams as efforts, highest score first, from `efforts` in `/api/state` (also `GET /api/efforts`):
  events in the last 14 days, open tasks (not done, not archived), open PRs (state open, approved or changes on those tasks), waiting tasks, and
  `score = events + 2*openTasks + 3*openPrs + 4*waiting` (a first pass, one function in `lib/efforts.mjs`). A row is collapsed; its button (`aria-expanded`, `aria-controls`)
  opens the stream's tasks (stage order, then newest first) and a task opens its card. "Ask for an update" opens Chat with the stream as recipient and
  "Give me an update on <stream name>" in the composer; nothing is sent. A stream with no tasks and no events is left out unless it is active; with no store the
  list is empty ("Nothing active in the last two weeks"). Each effort also carries `area`, `tier` (deprecated for ranking, kept for older readers), `serves`, `window`
  (`live`, `today`, `paused` or null; effort fields on the stream, never seeded) and a `rank` from `rankOf` in `lib/efforts.mjs`: window (a carried-over card counts as
  live; then live, today, not said, paused), then possibly-moot last (nothing required open and no activity), then agent-waiting (a card opened in the last 12 hours),
  then a config agent (serves itself or the root everything serves) before a supporting one, then fewest required questions, then oldest.
  Cards filed under **Other** are listed with a suggested effort for you to confirm (`otherSuggestions` in `/api/state`, shown on the Efforts tab): the stream of their PRs
  first (from another card or a branch ledger row), then the stream of a ticket they name, then the best topic match of their text. Nothing is moved: the list is a suggestion.
  A card in a `today` effort that has waited more than 24 hours is **carried over** and ranks with live (an effort with no window counts as today for its cards). "Waiting since" is the earliest of the decision page's own
  `updatedAt`, the card's `updatedAt` and the task's `updated_at`, so a later edit never makes a card look younger. Every card also carries `review` (`lib/review.mjs`):
  true when it asks for a look. An explicit `review` field wins; otherwise the fallback matches ONLY "try it", "try the prototype", "try the page",
  "review the screens", "review the stories" and "visual review" (case-insensitive, title or decision question titles). Everything else is not a review:
  "rebase and open the PR?" never is. Agents writing a decision card should set `review: true` themselves when they ask for a build/prototype try, screens or stories, or a visual check.
  The **card queue** (`cardQueue` in `/api/state`) holds every card waiting on you (a required open question or a review), ranked by the effort's `rankOf` order, then the card's own
  carried over, then oldest. The **review session** (`reviewSession` in `/api/state`, a small section above the list) is today's review cards that are not carried over,
  plus any review card you pressed **Later** on (`POST /api/later { cardId, later }`, store mode; the button is in the drawer next to the Status menu, which holds a card until a time, pauses it or archives it; a held card sits in On hold after Paused and returns by itself: `POST /api/hold { cardId, until, reason? }`, MCP `board_hold_card` and `board_resume_card`). Live review cards stay in
  the ranked queue, not in today's sitting; paused efforts are left out. A review card whose every stored PR is merged or closed is finished even when its text still
  says "review": it leaves the review session and the card queue with no live read. **Umbrella cards** (one card for the whole effort) are never review cards: a card
  with `umbrella: true`, or at least 5 PRs on the card whose id is the effort id (or the slug of the effort's name, `UMBRELLA_MIN_PRS`, `lib/umbrella.mjs`). They are hidden from the board columns,
  the Now queue and the review session, and are listed on the Efforts tab instead. The rank is input for a later view; this one still draws score order.
  **Branch items** join the same Now rows. `node bin/db.mjs branches-import --file branches.json` upserts the branch ledger into the `branches` table (keyed by repo and branch, so a re-import updates and never duplicates) and writes one `branch_stage` event per branch whose stage changed. A branch whose next move is the user's (`who = me`) becomes an item: the merge-it rows are one "Merge N approved PRs", the close-out rows "Close out N merged branches", the keep-or-drop rows "Keep or drop N quiet branches", and the merged PRs that are not close-out candidates one "Unshipped work" item; each batch item carries its branches (repo, branch, PR number, URL) in the payload. The batches are cross-effort, so their window is always today (a batch waiting more than 24 hours is carried over). A PR with review threads is one item, "Answer N review threads on <repo> #<n>", with every thread and its drafted reply in the payload (`threads`; `thread` and `suggested` keep the first one for older readers; null when the ledger has none). A single branch's window comes from its effort: an `ada-*` effort is live, another effort or no effort is today; a today branch waiting more than 24 hours (the PR's `updated_at`, else the row's) is carried over like a card. The **combined queue** (`queue` in `/api/state`) is `cardQueue` plus the branch items in one rank order: carried over or live, then today, then not said, then paused; then the effort's rank, carried over, and the oldest wait. The batches are not review cards and never enter the review session.
- **Supersede.** A new round of the same work (same stream, and a card id that differs only by a round marker: `rev2`, `r2`, `round2`, `v2`, `proposal-2`, a trailing `-2`) makes the older open round's card superseded: it leaves the board, the effort's tasks, the card queue and the review session, and gets one `card_resolved` event ("Card superseded by <new id>"). The newest round by `decision.updatedAt` (else the card's `updatedAt`) wins. Different work under the same prefix (`onboarding-spike` beside `onboarding-rev4`) stays. `lib/supersede.mjs`.
- **The Now panel** (left, collapsible) opens on the written briefing (`briefing/SPEC.md`: date and greeting, headline, Needs you, Schedule, People, Milestones, What I'm pushing on, Holding, Last two weeks, the input box; its own scroll). A muted link at the bottom, "Everything waiting on you (N)", opens the queue described next; `?briefing=0` shows only that queue. The header badge still counts the queue. The queue: a since line ("Since <time>: N new for you, M updates on K efforts, most on X", from the last close or Seen press; expanding shows the updates grouped by effort, latest 3 each, and Seen), the pinned top item (one sentence: what is stuck, then the first required question; window, Review, area and effort chips; how long it waited; Answer, Later, Archive), "N more need you · a live, b today · c new" (expanding ranks the rest; picking one makes it the top), and the review session when not empty. New arrivals never reorder the pinned top. Later sends a review item to the review session and snoozes anything else until the next session (45 minutes of quiet). A merge batch asks for confirmation; the board never merges by itself, it hands the list to the chief in Chat. A review-thread item expands to each thread with its author, the comment and the drafted reply, and Approve / Edit / Skip per thread: Approve posts that reply (through the card comment path) only on the click, Edit makes it editable before posting, Skip leaves it. The main action button always says **Answer**. Opening and closing the panel are recorded as the last look (`POST /api/look`, the `now_last_look` meta row; closing also moves the since-line anchor). The sentences are templates in `next/src/lib/brief.js`, so a model can write them later.
- **Columns.** Every card with a PR or a terminal (hand card or `cards/` file) moves by live evidence, which beats its stored `col`. PR rules, in order,
  for the card's PR (several PRs: all merged -> Done; otherwise the furthest-behind open PR decides): merged -> Done; closed without merging -> Done, status
  "Closed, not merged"; a card in In review whose every linked PR is stored merged or closed -> Done (marked stale), even when its text was not updated and live has nothing to say; draft -> Building; approved and merge state CLEAN -> **Ready to merge** (chip "Mergeable" only when every check passed; "Approved, checks running" or "Approved, checks failing" when GitHub calls it clean but an optional check is still running or failing; failing wins; with several PRs the worst one speaks for the card); changes requested, merge conflicts (DIRTY) or failing checks ->
  **Needs changes** (chip "Changes requested", "Conflicts" or "Checks failing"; for changes it says "automated review" or "human"; no PR activity for over 14 days
  adds a Stale mark); open with no decision, or only comments -> In review; approved but blocked or checks pending -> In review ("Approved, waiting for checks").
  Then the terminal: working -> Building; idle, blocked, done (or gone, for a card stored as Building) with no PR -> Idle. Closed and merged cards fold into
  "Done, earlier" after 24 hours. The scribe never writes `col` for a card that has a PR.
  The drawer says "Column set from: ...". `"pin": true` keeps the hand column; a Done card only moves on PR evidence.
  **Waiting on you is only for cards where you have something to do right now**: a decision card, or a card with options to pick from. Any other card stored as Waiting
  (for example an event of kind `decision`, which means a decision was made, not that one is owed) goes where its PR or terminal evidence says, or to Idle. The header count is the number of cards in that column.
- **Answered decision cards and With chief.** A decision card leaves Waiting when every open question has an answer sent from the board (newest per question wins; the
  free-text "notes" question is optional; "I need more information" answers do not count; an answer sent for another page version still counts for a question that
  exists unchanged and whose answer still fits it, while a renamed question or changed options open it again).
  **With chief means the chief still owes a reply to your answer**: the card sits in the `WITH_CHIEF_COL` column in `lib/columns.mjs` (its own **With chief** column, after Blocked)
  with status "With chief" while your newest send is an answer and no reply (replies.json or a card comment) is at or after it. It is the answer-caused case of Responding, with the same condition, so the two never disagree;
  a comment of yours newer than the reply is plain Responding. Once the chief has replied at or after the answer, the card is no longer with the chief: it goes where its PR or terminal says, else **Idle** (it keeps the Answered mark).
  A new open question sends it back to Waiting. A card with options (not a decision card) works the same way from its answer record.
  After a card is re-asked, answers sent for the earlier page count only for the questions that did not change: a renamed question or one with different options
  stays Waiting as unanswered. Pinned cards stay put. Code: `lib/answered.mjs`.
  **"I need more information"** is not an answer: when every answer in a send asks for more information, the card moves to **With chief** (kind responding) instead of Waiting,
  because the next move is the chief's follow-up. When the chief replies on the card it returns to Waiting for the next round. A follow-up decision page is a new card
  (the re-ask rule above): answers to the old page count only where the question is unchanged.
- **Columns.** Left to right: Responding, Building, Waiting on you, Blocked, With chief, In review, Needs changes, Ready to merge, Idle, Done (one list, `COLS` in `next/src/lib/columns.js`).
  The board draws its columns from the server's `stages` (ordered by `sort`), editable in Settings: rename (the id never changes, so saved layouts and a card's column keep working), reorder, add a stage, and remove one only when no card uses it and it is not the last of its kind. The ten defaults above are the fallback when the server sends none; a stage of kind `done` is closed by default.
  Blocked holds the cards whose status is Blocked (a blocked terminal, or an event of kind `blocked`); they are stored in Idle, and `splitBlocked` in `lib/columns.mjs` moves them on the payload. It only draws Blocked when the card names a specific dependency (a deploy, another PR, a ticket, a handle, a person other than you): a bare "Blocked", or one that only waits on you, is Idle. A PR or ticket mention counts as a dependency when it is said as one ("waiting on PR #123", "blocked by DDT-4") or is named in `waitingOn`; a PR the card asks you to merge ("then merge #88156") is work, not a blocker.
  A column with no cards, and Done, show as a narrow strip: a button with the name and count (Enter or Space opens it; cards in a closed column are not rendered, so Tab skips them). Your open/closed choices are saved in
  localStorage (`board.layout`, key `cols`; the board works without storage). When a column's count goes from 0 to more on a live update it opens, even if you had closed it by hand, once; the first load never counts.
  Column widths are dragged (or set with the handle's keys) and saved per column (`colW`); after a drag the board asks "Do you want to update this for all columns?" with Save, Cancel and a "Save my preference. Don't ask me again." checkbox (`colAsk`, reset in Settings under Board). Save sets that width as the default for every column (`colDefault`, also `--board-column-width`); a column's own width still wins.
- **One status signal per card.** A card has at most one Dialtone badge, and it is the card's state (`status`); it is left off when it would only repeat the column's title
  (Working in Building, Awaiting you in Waiting on you, Blocked in Blocked, and so on; `COL_STATUS` in `next/src/lib/columns.js`), so a badge that shows always adds something
  (Checks failing, Changes requested, Conflicts, Approved waiting for checks, Closed not merged). The rest of the card is plain text or a mark, never a second badge:
  the stream and ticket links, up to two PR chips plus a count, the summary line, the decision progress bar, the "New reply" dot, "Stale" and "Match in details" (search only).
  The need, the agent chip, the comment count and the answered mark live in the drawer. Meaning is always in the text, never color alone.
- **Agents.** Live `hc` terminals named lead-, worker-, builder-, review- or researcher- get a small card (Building if working, else Idle)
  unless a card's `terminal` already points at them; ones done for over 6 hours are left out.

- **Responding.** When you send a comment (or answers) from a card, the card moves to the **Responding** column and says "Responding to your
  comment" with your text and the time (auto marker; the drawer says which column it goes back to). It is derived from `inbox/`: a card is
  Responding while your newest comment or answer on it is newer than the newest reply on it. A send that was not delivered does not count
  (the thread shows "Not delivered" with Retry). A card with `"pin": true` keeps its column but still shows the mark. Your comments appear in the
  drawer thread (as "You", with "Delivered to the chief") in time order with the replies; hand-typed comment times such as "Today 16:50"
  cannot be ordered, so those stay first.
- **Replying (chief of staff).** Do not edit JSON by hand: `node ~/notes/board/bin/reply.mjs <card-id> "<markdown>"` (or `-` to read stdin). Write replies as structured markdown (a bold one-line answer, then short bullets or numbered steps, blank lines between parts); `reply.mjs` refuses a reply over 450 characters with no paragraph break, list or heading.
  The card id is the one in the drawer or the inbox record (`board-mock`, `decision:2026-11-16/disk-cleanup`, `agent:t17c`). A hand card gets
  `{who:"Chief of staff", at, text}` appended to its `comments` in `board.json`; every other card gets it in `replies.json` (keyed by card id,
  merged into the drawer thread). Writes are atomic and validated, keep the last good file as `board.json.bak` / `replies.json.bak`, keep the
  layout of the chief's file, and refuse (writing nothing) on an unknown card, empty text, or a `board.json` / `replies.json` that does not
  parse. After a reply the card returns to the column it derives from and shows a "New reply" dot until you open it (remembered in this
  browser only). A malformed `replies.json` shows in a notice; the last good replies stay.

- **Header.** Left to right: the Board / Streams / Archived tabs, search, the stream filter, the card count, the freshness indicator, the "N waiting" count, Settings and New effort.
  Search takes one query and does both jobs: the columns narrow to matching cards (title, details, status) and a panel under the field lists matching events from the log, ranked (FTS5 in store mode, a term match on `events.jsonl` otherwise), newest first; each event names its time and card and opens that card. Escape closes the panel. `/` focuses the field.
  New effort (edit icon) opens the effort composer from anywhere with Cmd (or Ctrl) + Shift + K, shown in its tooltip with `DtKeyboardShortcut`; pressed again while it is open, the shortcut only focuses its text field.
  - **Tabs** are Dialtone's tab pattern (`role=tablist`, roving tabindex, each tab `aria-controls` its page, each page `aria-labelledby` its tab) with Dialtone's default manual activation:
    Left/Right move focus (and wrap), Home/End jump to the first/last tab, Enter or Space opens the focused tab. The Archived tab carries the count ("Archived 7"). The pages and the URL hash are unchanged.
  - **Freshness indicator**, one fact: how fresh what you see is. "updated 2:31 PM" is `live.generatedAt`, the last time the server re-derived GitHub, Jira and agent state (every 2 minutes). It is not the time of the last card edit.
    - **Live** (check icon): connected and the data is less than 5 minutes old. Quiet; no button.
    - **Stale** (warning icon, bold): a source (GitHub, Jira, agents) is failing, shown as "Stale · Jira unavailable since 2:10 PM", or the data is more than 5 minutes old (two missed 2-minute cycles plus slack), shown as "Stale · updated 2:21 PM". The **Refresh** button appears.
    - **Offline** (wifi-off icon, bold): the connection to the board server is down: "Offline · showing data from 2:31 PM". A **Retry** button appears (reconnect at once); the toast has the detail.
    - The button is the only place Refresh lives now. It makes the server re-read every file (board.json, cards, streams, decisions, replies, archive) and re-derive live data (`POST /api/refresh`), then the page takes the new state like any live update: the open card, typed text, scroll and filters stay. The indicator says "Refreshing…", then "Refreshed 2:31 PM" for a few seconds; when the button goes away, focus moves to the open tab.
    - A visually hidden polite status line announces a change of state ("Offline. Showing data from 2:31 PM."), never a refresh of the time. The age is re-checked every 30 seconds.
  - **Panel: Beside / Over** moved to Settings (below Mode). Same setting (`board.layout` in localStorage), same behavior; hidden on phones, where the panel is full screen.
  - "board updated hh:mm" is gone from the header: it was the newest of the board.json load, the event ledger and the card writer, a measure of activity, not freshness.
- **Archive.** "Archive" in a card's drawer (or the small icon on a card) hides it: it leaves every column, the Waiting total and the stream counts, and it is
  NOT Done. The Archived view (header) lists them with the time, "New activity" when a reply or update arrived after archiving (it stays archived), and Restore.
  Works for every card kind (hand, `cards/`, decision, agent). Stored only in `archive.json` (`{version, cards: {<id>: {at, title}}}`, atomic, last good kept as
  `archive.json.bak`); a malformed file shows in a notice and the last good map stays. Nothing else is ever written (not decisions.json, state.json, streams, Jira, GitHub).
- **Waiting for a reply.** After you send a comment the thread ends with "Sent, waiting for a reply · 4m" (ticking) until a reply exists; the reply says "replied after 12m".
  "New chat" messages work the same way: replies are written with `reply.mjs chat:chief "<text>"` (or `chat:<stream id>` for a lead) and show in the chat thread.
  **New effort** is different: `POST /api/chat` with `effort: true` (only to `chief` or `ada-chief`) also opens a card, `cards/effort-<date>-<time>-<words>.json` (`ada-effort-...` for the Ada chief, so later comments route to Ada),
  stream Other, titled from the first line (max 80 characters), the message as its first comment. The card is written once the chief has the message (a failed send leaves no card; Retry creates it).
  The chief gets `BOARD CHAT to=... new-effort card=<id> title=... text=...` ending in `reply-on-board: node ~/notes/board/bin/reply.mjs <id> "<your reply>"`; the card shows Responding until the chief replies on it. `lib/effort.mjs` holds the rules.
  Every `BOARD COMMENT`, `BOARD ANSWER` and `BOARD CHAT` line ends with `reply-on-board: node ~/notes/board/bin/reply.mjs <id> "<your reply>"`: replies only reach the page that way.
- Times are 12-hour with AM/PM everywhere (`next/src/lib/clock.js`).

- **Live beats stored.** A card's stored PR `state` never outranks live: the server overlays the live state onto every chip before the page gets it. A Waiting
  card stays Waiting only while it asks something (a decision card, or a card with options) or while any PR on it is open or not yet known; when every PR on it is
  merged or closed it goes to Done. A merged PR never finishes a card while another PR on it has no live answer yet. Responding and `pin` still win (your unanswered comment).
- **Sweep.** The scribe watcher runs `node bin/scribe.mjs sweep` at start and every 10 minutes: every PR you authored in design, dialtone, dialpad-uikits, firespotter
  and claude-code-plugins that is open, or merged in the last 7 days, and has no card gets one. A PR joins its stream's card when that stream has exactly one open
  card file; otherwise it gets its own card (merged ones start in Done, text from the title, no model call). `sweep --dry` plans without writing.
- **`node bin/audit-prs.mjs [--since 2026-11-23]`** checks the running board against GitHub: PRs with no card, chips that contradict GitHub, merged PRs on cards
  that are not Done. Exit 0 means clean.
- The scribe hash covers events and each PR's state (merged, closed, approved, changes, draft), not check counts, so a merge rewrites the card text and routine
  check churn does not spend the hourly limit; a card whose PR merged or closed is written first.
- **The board writes itself from files** (slice 4). Nobody has to write card text by hand any more:
  - `events.jsonl` is the append-only ledger of facts. After a real event the chief (or a lead) runs one short line:
    `node ~/notes/board/bin/event.mjs <card> <pr|ticket|agent|decision|note|blocked|done> "<one or two plain sentences of facts>" [--pr owner/repo#n] [--jira KEY-n] [--terminal tNN] [--stream <id>]`.
    It validates and appends one line atomically; a credential-like string, a bad id or an over-long fact is refused.
    The board also writes its own card lifecycle events (never by hand): `card_opened` when a decision card's drawer opens (the page posts `POST /api/card-event`,
    once per open), `card_answered` / `card_needs_info` when answers are sent, and `card_resolved` when a decision card is answered, stale or archived.
    Events carry the card id and its stream. `waiting_on_me` is not stored on an event: a consumer sets it true only for `card_opened`.
  - `cards/<id>.json` is one card per file (same shape as a `board.json` card). The server watches the folder; a file wins over a `board.json`
    card with the same id (that card's own comments are kept); a malformed file shows in a notice and the last good card stays; deleting a file
    removes the card. Live PR, ticket and terminal chips and the derived columns, `pin`, Responding and replies all apply to these cards too.
  - **The scribe** (`bin/scribe.mjs`, run as the hc terminal `board-scribe`) watches `events.jsonl`, the stream files and `live.json`. For each card it
    hashes the inputs (facts, live PR/ticket/terminal state, stream status) and calls a cheap model ONLY when the hash changed. The model returns
    only `title`, `need`, `line` and `drawer.changed/waitingOn/next`; code sets ids, columns (a hint from the newest event, only when no live evidence
    exists), refs, PRs, terminal and times. Ticket keys are masked in what the model sees. The style rules are in `scribe-style.md` (loaded on every call).
    Output is checked strictly (JSON only, length limits, no ticket key in a sentence, no credential-like string, no private path, no model names,
    no AI-authorship talk such as "Co-Authored-By" or "generated by Claude"; product, tool and repo names like "Claude Code" are fine). A call times out
    after `timeoutSeconds` (default 90) and is retried once after `retryDelaySeconds` (default 4); both calls count toward the hourly limit. Only when the
    retry fails too does the old card stay and a notice say so; the card is tried again on the next sweep without waiting for a new input, and the
    notice clears itself after a later successful write. Written cards carry `scribed` (shown in the drawer).
  - **Model:** `scribe.config.json` `{ "provider": "claude" | "codex", "model": "...", "effort": "low" }`. `claude` runs
    `claude -p --model claude-haiku-5-5 --effort low` with no tools, no settings, no session; `codex` runs `codex exec -m gpt-6-luna` at low effort in a
    read-only sandbox with its user config and rules ignored. Both use the existing logins; no key is read or stored. The model gets the prompt on
    stdin in an empty temp folder and writes nothing.
  - **Limits and kill switch:** at most 1 call per card per 5 minutes and 30 calls per hour (`maxCallsPerHour`, `perCardMinutes`); every call is logged with
    tokens (and dollars for Claude) in `scribe-state.json`; the page footer shows calls and tokens this hour. Create `scribe.off` in the board folder to stop
    every model call at once (delete it to resume).
  - `node bin/scribe.mjs seed [--dry] [--no-model] [--max N]` creates cards from sources: each open PR you authored in dialpad/design, dialtone, dialpad-uikits
    and firespotter that is not already on a card, and each active stream with no open card. `compare` runs the same cards through both providers and writes nothing
    to the board.
  - Columns: Done older than 24 hours folds into "Done, earlier"; Waiting cards sort oldest first.

- `board.json` is kept by hand by the chief of staff and the leads: streams, cards, drawer text (Markdown), seeded comments.
  The server watches it; a save shows up in the open page within a second, with the drawer, typed text, scroll and filters left alone.
  A mistake never blanks the page: a notice names the problem and the last good board stays up.
- Notices (the old red banner) are Dialtone toasts in the bottom-left corner of the work area. They never push the board down, never take focus, and never time out.
  - Kinds: connection lost or board server not reachable (a `role="alert"`; they go away by themselves when the connection is back, and a fresh outage shows again even if you dismissed the last one);
    board data error (the last good board stays; `role="alert"`); unreadable board files (one toast, with a count when there are several); card text the card writer could not update ("The old text stays").
    Warnings use `role="status"`, polite. Each toast has an icon plus text, a Details disclosure with the raw message, and a Dismiss button.
  - Retry: connection toasts have "Retry now" (reconnect at once). Data errors and unreadable files have "Retry" (the same as the header Refresh button: `POST /api/refresh`, re-reads every file).
    The card-writer toast has no Retry: Refresh cannot redo the write (the writer retries by itself), so it shows Dismiss only.
  - A dismissed notice stays dismissed for the browser tab session until its message changes (remembered by text in `sessionStorage`; without storage it is remembered until reload).
  - With a card panel open in Beside mode the toasts stay left of the panel; on narrow screens (full-screen panel) they sit above it. The freshness indicator in the header shows the same outage as a one-line summary ("Offline", "Stale").
- `board.schema.json` says what `board.json`, `replies.json` and `live.json` may contain. `lib/validate.mjs` checks exactly that subset.
- `live.json` is derived by the server (never edit it): PR state and checks from `gh`, Jira status and assignee from the `jira` CLI,
  agent state from `hc get <terminal>` for a card with `terminal`. Refreshed every 2 minutes, on a file change, and on Refresh.
  A failing source backs off (2 min, doubling to 30), and one dead terminal only gives its own card a "Terminal gone" chip. A failing source shows "Stale · Jira unavailable since 2:31 PM" in the freshness indicator; the page never waits on it.
- `inbox/` holds everything sent from the page: `<id>.json` plus `<id>/` with the attachments (25 MB cap each).
  Each send also types ONE line into the chief of staff's terminal (`BOARD ANSWER ...`, `BOARD COMMENT ...`; `BOARD CHAT to=<who> ...`
  goes to that lead's terminal when `streams[].lead.terminal` is set, else to the chief).

## Rules: cards that move by themselves

`lib/rules.mjs` is the rule engine; each rule is data (name, trigger, condition, action, optional setting) in its `RULES` list. Needs the SQLite store. Every firing writes a card event with `actor = rule` and `refs.rule` = the rule's name, so the card says who moved it and why. The only trigger that moves a card is a PR reaching `merged` for the first time (the deriver's `pr_final` write; no polling). Two soft rules only flag.

- **archive-on-merge** (setting `archive_on_merge`, default on): when every PR on a card is merged (read from `pr_final`) the card is archived with `by: rule`, reason `PR merged: <repo>#<n>`, and a `card_resolved` event. Not done for a paused card, a card on hold, a card whose decision still waits on the user, or a card with a refused cleanup. A card whose PR was already merged before this ran is not swept: only a PR that reaches merged after the server knows it fires the rule.
- **cleanup-after-archive** (setting `cleanup_after_archive`, default on): after a rule archive, jobs go into the `jobs` table (`id, card_id, kind worktree|branch|server, target, status queued|running|done|refused|error, detail, created_at, finished_at`, plus `meta` JSON). They run one at a time in the background and never block a request. The worktree is found among the card's branches (the merged PR's head branch, the branch ledger, the card's own branch) as a linked worktree under `~/.herdr/worktrees/<repo>/` (`BOARD_WORKTREES`); a folder outside that root is never touched. Worktree job: `removeWorktree` from `lib/worktree-guard.mjs` only (no force). Branch job: `git branch -d` in the primary clone (merged branches only; `main`, `master`, `staging`, `develop` and `next` are never queued). Server job: only when the card's terminal is named `srv-...`, stopped with `hc kill`. A job found `running` at startup is marked `error` with detail `interrupted`; queued jobs run again.
- **cleanup-refused**: when the guard refuses the worktree job (dirty tree, unpushed commits), the job is `refused` with the reason, the card is restored from the archive if a rule archived it, a `Needs you: cleanup blocked: <reason>` event is written, the card shows in Waiting on you with status "Cleanup blocked" and in Now. The card's later jobs wait. `POST /api/jobs/<id>/retry` (the drawer's Retry) runs it again; once the worktree is removed the card goes back to the archive and its later jobs run. A branch job that `git branch -d` refuses (a squash merge leaves the branch looking unmerged) is shown `refused` in the tray but does not restore the card.
- **stream-line-on-archive** (setting `stream_line_on_archive`, default on): when any card is archived (user, agent over MCP, or rule) one plain line `Done <date>: <card title>; <reason>` is added at the end of `## Where it stands` in the card's stream file (`<stream slug>.md` under `BOARD_STREAMS`), through the memory script's compare-and-swap (`remember sha`, then `remember update <file> <sha>`; exit 3 means another agent wrote first, so it re-reads and retries once). The same line is never added twice; no stream file, no line. `BOARD_REMEMBER_BIN` points at another script. The Streams table's "Where it stands" shows only the section's first line, so the stream parser also returns the section's last five `Done` lines as `done`, shown as "Done lately".
- **agent-has-not-picked-up** (soft): a decision card the user answered (the send reached the agent), with no reply and no comment for 30 minutes, gets `quietSince` on the card; the drawer says "Agent has not picked this up".
- **suggest-archive** (soft): a card with a terminal and no PR whose terminal the board first saw ended 7 days ago or more gets `archiveSuggested { since, reason }`; the drawer shows "Suggest archive" and one click archives it (reason sent with the archive call). The 7 days start when the board first sees the terminal gone, not when it really ended. The flags are re-checked every 5 minutes and on every state build.
- **Settings:** `GET /api/rules/settings`, `POST /api/rules/settings { archive_on_merge?, cleanup_after_archive?, stream_line_on_archive? }` (booleans, stored in the `meta` table as `rules.<key>`), switchable in Settings under Rules. `GET /api/jobs[?card=<id>]` lists jobs.
- **Dry run:** `BOARD_RULES_DRY_RUN=1` logs what each rule would do (`rules (dry run): would ...`) and writes no archive, jobs, events, stream lines or archive-suggestion marks.
- **On the card** (state payload, only when present): `cleanup { jobs[] }`, `moves[]` (the last rule events: `at, by: 'rule', rule, facts`), `quietSince`, `archiveSuggested`, and for a refused cleanup `cleanupBlocked`, `col: waiting`, `status: Cleanup blocked`. The drawer's Cleanup tray shows each job with a status chip, the refusal reason and Retry; "Moved by" lines carry a `Rule` chip.

## Which chief gets a send

Answers and comments are typed (one line, `BOARD ANSWER ...` / `BOARD COMMENT ...`) into the chief of staff the card belongs to. A card points at a **role**, `chief:dialpad` or `chief:ada` (`route.role` in the state payload), and the board resolves the role to the agent that currently holds it (the agent registry, `lib/agents.mjs`) when it types:

- `chief:dialpad` is the default. `BOARD_CHIEF` (hc address, default `t1`) only seeds its first holder.
- `chief:ada` is the Ada chief; `BOARD_ADA_CHIEF` (default `t19b`) only seeds its first holder. A card goes there when its stream is an `ada-*` stream, or its terminal's parent chain (`hc ls` parents, kept in `live.json` as `parents`) reaches any address that has held `chief:ada`.
- A chief that is restarted or handed off registers (`board_register`, `bin/board-register.mjs` or `POST /api/agents/register`); the latest claim wins and no card is edited. `lead:<stream id>` works the same for a stream's lead.
- Chat to a stream goes to `lead:<stream id>`; a lead with no registered, live terminal falls back to its chief (an `ada-*` stream to the Ada chief, any other to the Dialpad chief).
- When nobody in that chain is live the record is saved with status `held` (the drawer says so), the request answers 502 with `delivery.status: "held"`, and the message goes out, oldest first, when a holder registers or a held role's terminal is live again (a sweep every 20 s). The inbox row's `role` column is the role it was for; `delivered_to` is the address that actually got it.
- A card with no stream and no terminal evidence goes to `chief:dialpad` as before; the drawer says "Owner unknown".
- The drawer names the target above the send button, and "Delivered to" names it ("the Ada chief of staff" or "the chief"). Chat has a "Ada chief of staff" recipient; an `ada-*` stream lead without a terminal falls back to the Ada chief.
- Before typing, the board runs `hc get <address>` on the role's holder and treats a terminal that is not live as no holder; `hc send` still refuses one blocked on a dialog. A refused or failed send is saved and shows Retry; a send with no live holder is saved as held.
- `POST /api/agents/register {role, address, name?, session?}` claims a role (refused only when `hc ls` can be read and lists no such terminal), `POST /api/agents/release {role|address}` steps down, `POST /api/agents/reassign {from, to}` moves one role (from = the role) or every role an address holds (from = the address), `GET /api/agents` lists holders with `live`, `reportsTo` and `held`. Each claim is an `agent_registered` event in the store. The board_register and board_agents MCP tools do the same; there is no approval step, any caller may claim a role.
- `POST /api/redeliver {recordId}` re-sends a saved answer or comment once to the chief its card belongs to now, only when that terminal is not working or blocked. Otherwise the record shows Failed + Retry for the new target.

## Decision pages in the drawer

The drawer lays out a decision card like the decision page: each markdown block has its heading above a bordered box with a Copy button (Copy sends the block's markdown), link blocks that could not be copied show a path with Copy path, evidence blocks are boxed, and headings and nested lists inside a block keep their levels. A table wraps on spaces, keeps a readable first column and scrolls inside its own region when the panel is narrow; long names such as package paths break at slashes. A "N/M answered" bar shows in the drawer and on the card: decisions already decided in decisions.json plus the open ones answered from the board. The decision page counts picks kept in its own browser tab, which the board cannot see, so the two counts match only after the answers are sent from the board.

Order on a decision card: "In short" (the summary), the questions, then the background and the plan. Evidence, markdown and code blocks are the background: a Dialtone collapsible each, open by default (a button with `aria-expanded`, Enter or Space toggles). A `link` block whose path is a markdown or text file under `~/notes` or the board repo is copied onto the card when the card syncs (up to 200 KB, marked as cut when larger) and shown in full under a "Plan" heading, one collapsible per block, closed by default, rendered as markdown with the block's label as its title. The copy is kept in the card's stored data, so it stays after the file is deleted; while the file exists, an edit replaces the copy. A file that is missing, outside those folders, or not text is not copied: the block shows its path and says why. Which sections you opened is remembered while the page is open, so a live update never closes one.

**Authoring the summary.** A decision `summary` is one bold lead sentence, then 3 to 6 bullets that each start with a bold label. Outcome first, plain language, no hashes, slice counts or jargon, and say how many questions are waiting. The board does not rewrite a summary that is long prose; it shows what the author wrote.

- **Pinned header.** For a card with a form, the sticky drawer header carries "n of m answered" (a polite live region: it speaks when the number changes, not on every keystroke) and a jump link per question (1, 2, 3, then Notes for the optional general notes question). A jump link scrolls the question below the header and moves focus to its first control; answered questions show a check mark. With one question there are no jump links, only the count. A jump link shows the number the question's title starts with, so it matches the heading after other questions left for History. The count and the links cover only the open questions in the form; with none open the header row and the footer are hidden.
- **What counts as answered.** The rule the send uses: a picked option, a toggle value, a multi pick inside its min and max, or non-blank text. A question sent earlier is not in the form (it is in History), so it is not counted; a question you reopen counts again only when you answer it again. m is every question in the form except the optional free-text "notes" question (it is optional, so it never holds the count back). A question the board cannot answer (scale, rank) stays in m, so the count matches the card's own n/m. The sent-progress bar is not shown while the pinned count is, since the count includes what was sent.
- **Rounds: open questions first, History below.** The form always holds only the card's open (unanswered) questions. A question that arrived after your last send (the agent re-rendered `decisions.json` with new ids) goes first and carries a "New question" badge; the rest keep the file order, the optional notes question last. "Answer again" no longer exists. An answered question leaves the form and goes into **History** below it: collapsed by default, one group per send (newest first, "Sent <time>"), each answer with its question, the answer, the note and any files, plus "Decided on the decision page" for answers the agent already merged into `decisions.json`. An answer that a newer send replaced says so. **Change this answer** moves the question back to the top of the form (its earlier answer stays visible there with "Keep this answer", and in History until a new one is sent); a draft typed for an answered question keeps it in the form through a reload. With nothing open the section says "All answered" and History stays. A separate round card (`...-r2`) is a different card: `supersede.mjs` resolves the older one and the new card starts with its own questions. The server derives this as `decision.rounds` (`lib/rounds.mjs`); each send in `board-answers.json` also records `asked` (the question ids on the card then) and `shown` (each answered question's title and answer text), so History keeps its question even after a re-render drops it.
- **"None of these" and "Other".** The board adds both to every choice and multi-select at display time; they are never stored in `decisions.json` and never preselected. Picking one clears the other picks. "None of these / I don't get this" takes an optional note; "Other" takes free text and needs it. The agent receives `{ id, escape: "none", text: "None of these" }` or `{ id, escape: "none", text: "None of these: <note>" }`, and `{ id, escape: "other", text: "Other: <text>" }`, with no `option` or `options`. `none` is a request for a clearer question, not an answer: the question stays open and the card waits for the chief's follow-up (the same path as "I need more information"); `other` is a real answer. Toggles and text questions have no escape. These answers cannot be merged into `decisions.json` with decision-surface's `--answers` (it only knows option ids), so the agent reads them from the BOARD ANSWER message or `board-answers.json`.
- **Spacing.** Questions are separated by space, not a rule (a rule on the fieldset ran out from the numbered heading), with a larger gap between questions and between options.
- **Add note.** Each question's Notes field is behind a link-style "Add note" button (`aria-expanded`). It opens by itself when "I need more information" is picked, when the field holds text (including a saved draft), or when you opened it; it stays open while you type, through a live update, and the button is hidden while there is text. Field names, ids and the sent payload are unchanged. The final general notes question has no button.
- **Partial sends.** Nothing has to be answered to send. A send holds any mix of answers, notes on questions with nothing picked, and the card-level notes box; "Send answers" is never disabled by an incomplete form, and the line beside it says what the send holds ("3 answers and 1 note; 2 questions stay open"). A note on a question with nothing picked is delivered as `{ id, note }` with no `option`, `options`, `value`, `text` or `escape`: it is a note, not an answer, so the question stays open, the card keeps waiting, and the note shows in History ("Left open, with a note."). It does not replace an earlier answer and does not count as "I need more information". A send of only notes writes no `card_answered` event. A half-finished pick (a multi-select outside its range, "Other" without its text) is not sent; it stays in the form and the line says so. Only an empty form is refused ("Nothing to send yet"). The server refuses an entry that has neither an answer nor a note, and a text question without its text.
- **Footer.** "Send answers", what the send holds, the count and the send/draft status line sit in a sticky footer at the bottom of the drawer, right after the form, so it is visible from the top of the card and scrolls away only after the form ends. Tab order: jump links, the questions in order (options, Add note), the background and plan sections, Send answers, then comments.

## Card links and answer keys

- `http://127.0.0.1:4177/#card=<card id>` opens that card's drawer (ids are URL-encoded: `decision:2026-11-19/lint-chips`, `agent:t1jm`). An archived card opens in the Archived view. An unknown id shows "No card with this id" and changes nothing. Opening a card by hand puts its link in the address bar (no history entry).
- Every answer sent from a decision card stores the page's content key (`key`) in the inbox record and in its `board-answers.json` entry. It is the value the decision page embeds in its answer block (`contentKey` in decision-surface `render.mjs`), over all decisions in `decisions.json`. Compare it with the key of the page being answered to tell a re-asked question from the original: a different key does not throw every answer away, each answer counts only while its question still exists unchanged (same id, type and options). Older entries have no key and are left as they were.

## Run

    hc run --bg --outlive-parent --keep --name board-server --cwd ~/notes/board env PATH="$PATH" "$(which node)" server.mjs

Environment: `BOARD_RULES_DRY_RUN=1` (rules only log), `BOARD_REMEMBER_BIN` (the memory script the stream line uses), `BOARD_WORKTREES` (where cleanup looks for worktrees, default `~/.herdr/worktrees`), `BOARD_PORT` (4177), `BOARD_CHIEF` (hc address for answers and comments, default `t1`), `BOARD_DIR`, `BOARD_SESSIONS` (default `~/notes/sessions`), `BOARD_STREAMS` (default `~/notes/memory/streams`). `bin/reply.mjs`, `bin/event.mjs` and `bin/scribe.mjs` read `BOARD_DIR` too (tests point them at copies); the scribe also reads `BOARD_STREAMS`.

Scribe terminal: `hc run --bg --outlive-parent --keep --name board-scribe --cwd ~/notes/board env PATH="$PATH" "$(which node)" bin/scribe.mjs`
The page: `npm run build` (in `~/notes/board`, or `npm run build` in `next/`) writes `next/dist`, which the server serves at `/`. The server also rebuilds on start when `next/src` is newer than `next/dist` (set `BOARD_NO_BUILD=1` to skip), keeps the last build if a rebuild fails, and stops with a message if there is no build at all. After editing `next/src`, rebuild and reload; no server restart is needed for a rebuild alone.
Changing the page: `npm run dev` (in `next/`, port 4178, hot reload, proxies `/api` and `/inbox` to the server on 4177). It is for editing only: stop it when you are done, it is not a second board.

## Safety

Listens on 127.0.0.1 only. Every request must have the board's own Host; anything that changes state must also carry the board's own
Origin and an `X-Board-Request` header, so a web page on another site cannot post or read. Uploaded files are served with
`Content-Security-Policy: sandbox` and as downloads unless they are images. Jira and GitHub are read with their own CLIs; tokens are
read for the one call and never logged.

## Drafts

Text and choices you have not sent are kept in this browser's localStorage, so a reload, a rebuild of the board or a discarded tab does not lose them. Kept: the comment box, the answer notes and option, every field of a decision form, and the chat message (one per recipient). Not kept: attached files.

- Keys: `board.draft.<card id>.<field>` with field `comment`, `note`, `opt` or `dec`; chat is `board.draft.@chat.<recipient id>`. Written 300 ms after you stop typing.
- The status line next to the field says "Draft saved" while one exists. Without storage it says "Draft kept in this tab only" and the board works from memory.
- Cleared when you send (the field empties), when the card no longer exists, and after 14 days without an edit. A saved pick whose option is gone is not restored.
- A send empties the field but keeps the stored draft until the server lists the send, so a send that failed because the server was unreachable is back in the field after a reload. Typing again meanwhile wins.
- A live update never resets a field you have typed in: the drawer keeps text, choices, focus and caret when it redraws.

## Tests

    npm test        # server and lib tests (schema, inbox record writer, origin check, decision scanner and answers, stream parser, column rules, archive store and endpoint), then next/ tests (12-hour times, draft storage rules, card links, the answered count, New effort rules)
    npm run lint    # ESLint with the Dialtone plugin on next/

The old browser end-to-end script is archived with the old page (`_archive-old-page/test/e2e.mjs`); it drove the old DOM.

## Known edges

- A failed delivery is saved once; Retry re-delivers it (also after a server restart: the inbox is read back on start).
- Scale and rank decisions cannot be answered on the board yet.
- Agent cards guess their stream from the terminal name; most land in "Other".
- Linear tickets (Ryte, `RYT-`) are not in Jira: the key shows unlinked.
- Terminal addresses in `board.json` are hand-kept; if a terminal is gone its chip shows "Terminal gone".
