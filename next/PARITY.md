# Board parity checklist (old plain page vs Vue page)

**Done 2026-12-03: the Vue page is the board and is served from 4177 (`next/dist`). The old plain page is archived in `../_archive-old-page/`. This file is the record of the port; "4177" below means the old page and "4178" the Vue dev server, which now only exists for editing (`npm run dev`).**

Status: the Board view (phase 1) and the drawer, forms, attachments, lightbox, hash links and panel (drawer worker) are ported and verified side by side. Streams, Archived, Settings and chat are the views worker's.

- `done` = ported and checked against 4177 (how it was checked is in the Verified column).
- `todo` = not ported yet. On 4178 these routes show a "not ported yet" placeholder or a disabled button.
- `B:n` = line in `app/src/board.js` (now `_archive-old-page/app/src/board.js`) (the 4177 page). Payloads and storage keys are in `DATA-FLOW.md`.
- Shots live in `~/notes/sessions/2026-12-02/briefs/board-next-shots/`. Names: `before-<view>-<1440|400>-<light|dark>.png` from 4177, `after-...` from 4178. Only the Board view has dark shots and after shots so far; the other before shots are 1440 and 400, light.

Checks used for "done": `compare.mjs` (structure: 10 columns, 171 of 171 cards, 0 differences), `behave.mjs` (28 interaction checks, 27 identical; the one difference is the stream-filter row label, a hidden text node on 4177 and an `aria-label` on 4178), and the before/after shots below. Scripts are in the session scratchpad, not in the repo.

## 1. Board view

| # | Behavior | B | Status | Verified | Before shot |
|---|---|---|---|---|---|
| 1.1 | Columns render in COLS order, one list of cards each; counts per column | 342-432 | done | compare: 10/10 columns, 171/171 cards | `before-board-1440-light.png` |
| 1.2 | Card face: title, stream line, need line, state badge, age | 344-367 | done | compare + shots | `before-board-1440-light.png` |
| 1.3 | Chips on the card: Jira ref link, PR chips (state word, checks glyph), agent chip (working, blocked, done dot) | 155-179 | done | compare (chip text and links) | same |
| 1.4 | Answered mark and `n/m answered` progress | 194-196, 708-716 | done | compare | same |
| 1.5 | Comment count and new-reply dot (`hasNewReply`) | 180-186 | done | compare | same |
| 1.6 | Responding line (the chief has not answered yet) | 742-747 | done | compare | same |
| 1.7 | State badge colors and labels, including the idle to With chief / Blocked mapping. Ready to merge has three: Mergeable (positive), Approved, checks running (info), Approved, checks failing (critical); same words and kinds as 4177 `BADGE` | 167-172 | done | shots light and dark | same |
| 1.8 | Done column: closed cards plus the collapsible "Done, earlier" group | 399-432 | done | behave | same |
| 1.9 | Collapse and expand a column; collapsed strip is vertical on wide windows | 375-398 | done | behave: toggle, saved state after reload | `before-board-1440-light.png` (Responding is collapsed) |
| 1.10 | Default open or closed per column (`closedByDefault`, new arrivals open a closed column) | 376-391 | done | behave | same |
| 1.11 | Column width: drag the handle, keys (arrows, Shift, Ctrl or Meta, Home, End, R), double click resets | 1080-1120 | done | behave (one flaky width check, see below) | same |
| 1.12 | Header: brand, view tabs (Board, Streams, Archived n) as DtTabGroup and DtTab, waiting count badge | `index.html` header | done. Same-fixture side-by-side on a scratch board (4177 page at /old/, 4178 build at /), headless Chrome (Playwright), freshness and connection rewritten by a front server so every state shows; 32 scripted checks pass. Shots `before-header-*` (4177) and `after-header-*` (4178). Manual activation: arrows move focus and wrap, Home and End, Enter and Space open, one tab stop; tabpanel id and labelledby match; hash behavior unchanged | `before-header-live-1440-light.png`, `before-header-live-400-light.png` |
| 1.13 | Shown count text ("143 cards", "n of m" while filtering); the "board updated" time is gone (activity, not freshness) | 442 | done. Same-fixture side-by-side on a scratch board (4177 page at /old/, 4178 build at /), headless Chrome (Playwright), freshness and connection rewritten by a front server so every state shows; 32 scripted checks pass. Shots `before-header-*` (4177) and `after-header-*` (4178). | same |
| 1.14 | Search box: AND of terms, matches card text, "Match in details" for drawer-only hits, mark highlights | 99-135 | done | behave (search, clear, highlight, detail match) | same |
| 1.15 | Stream filter: split button, checkbox list, counts, Clear, arrow-key navigation, Esc closes and returns focus | 322-341, 1039-1078 | done | behave | same |
| 1.16 | `/` focuses the search box (not while typing in a field) | 1102-1120 | done | behave | same |
| 1.17 | One freshness indicator: Live, Stale (data over 5 minutes old or a source down), Offline; icon + text; threshold and wording as 4177 | `board.js` renderLive | done. Same-fixture side-by-side on a scratch board (4177 page at /old/, 4178 build at /), headless Chrome (Playwright), freshness and connection rewritten by a front server so every state shows; 32 scripted checks pass. Shots `before-header-*` (4177) and `after-header-*` (4178). Live text, stale by age, stale by source (names it and since), offline (shows data time); announced once per state, nothing on the 15 s tick | `before-header-stale-1440-light.png`, `before-header-offline-400-dark.png` |
| 1.18 | Refresh (stale) and Retry (offline) shown only in those states; `POST /api/refresh`; progress and result in the indicator; keyboard focus survives; focus moves to the open tab if the button leaves while focused | `board.js` doRefresh | done. Same-fixture side-by-side on a scratch board (4177 page at /old/, 4178 build at /), headless Chrome (Playwright), freshness and connection rewritten by a front server so every state shows; 32 scripted checks pass. Shots `before-header-*` (4177) and `after-header-*` (4178). Enter on Refresh posts once, focus stays; Retry reconnects (Reconnected note) | same |
| 1.19 | Notices for a board data error, unreadable files and card-writer warnings (the old in-flow banner) | 1138-1145 | done | behave: same scripted steps on both pages against a mock board server (see Toasts below) | same except as listed under Toasts |
| 1.19a | Notices as bottom-left toasts: icon + text, Dismiss, Retry now / Retry, count grouping, Details, dismissal memory, stay left of the card panel | 1144-1195 | done | behave (11 scenarios, results identical apart from the differences below) | same |
| 1.20 | Footer line (card writer status, tokens, last run) | 433-441 | done | footer text identical on both pages | same |
| 1.21 | Ages tick every minute without a re-render | 557-566 | done | tick compared headless 2026-12-03: 4178 keeps nodes and matches ages; 4177 rebuilds cards about every 30 s (reference behavior, not ported) | same |
| 1.21a | Focus on a card open button is kept through live pushes on 4178 (4177 loses it: node replaced; reference behavior, not ported) | | done | headless 2026-12-03: Tab to a card open button and to a Streams row button, 4 pushes, focus and order unchanged; a card moved to another column in scratch data kept focus on the same control. Cause: agent cards follow terminal order and the building column was unsorted, so a push could reorder them. Fix: stable order (ties by id; waiting sort no longer subtracts Infinity) and applyState puts focus back on the same data-open, data-archive, data-restore, data-sshow, data-smore or data-schat control when it fell to BODY | same |
| 1.22 | Narrow window (up to 760 px): columns stack top to bottom, header wraps in the same order, collapsed column becomes a row, page scrolls | `board.css` 327-365 | done | `after-board-400-light.png`, `after-board-400-dark.png` against the before shots | `before-board-400-light.png`, `before-board-400-dark.png` |
| 1.23 | Light and dark from the saved `theme` key at load | `theme.js` | done | shots in both modes | `before-board-1440-dark.png` |
| 1.24 | Card archive button on the card (hover, always shown on touch) | `board.css` 299 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; archive button POSTs `{cardId, archived:true}`, byte-identical | | `before-board-1440-light.png` (hover only; no static shot) |
| 1.25 | Click or Enter on a card opens the drawer | 344-367, 835-849 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; Enter on a focused card opens the drawer and sets `#card=`, same | 4178 only records the selection | `before-drawer-card-1440-light.png` |

Known visual differences on the Board view, all from using Dialtone tokens where 4177 has raw pixels:
collapsed strip is 48 px (was 44), search box width, brand mark 24 px (was 22), resize handle offset, no letter-spacing on uppercase headings (no token exists). The "Done, earlier" count sits inside the DtCollapsible anchor text. The Settings and New chat buttons are shown but disabled on 4178 until the drawer is ported.

## 2. Streams view

| # | Behavior | B | Status | Before shot |
|---|---|---|---|---|
| 2.1 | View toggle shows Streams, `aria-pressed` | 527-537 | done | `before-streams-1440-light.png`, `before-streams-400-light.png` |
| 2.2 | Rows grouped (Active, then Paused and Done in collapsible groups; open state kept in `sGroups`) | 502-511, 538-545 | done | same |
| 2.3 | Sort: streams with waiting cards first | 501 | done | same |
| 2.4 | Row cells: status, goal, now (working agent), next step with owner, upcoming queue, stale-day coloring, counts | 516-566 | done (catch-up: one-line previews with ellipsis and title, "+N" and "N queued" markers, Missing chip, stale date with "Nd" text) | `before-streams2-1440-light-collapsed.png`, `after-streams2-1440-light-collapsed.png` (and dark) |
| 2.5 | Expand chevron toggles the detail row (`sOpen`, keyed by stream id, kept in sessionStorage `board.sOpen`) | 554-566, 637-640 | done (catch-up; replaces the old "More" button) | `before-streams2-1440-light-expanded.png`, `after-streams2-1440-light-expanded.png` |
| 2.6 | "Show on board" sets the stream filter and switches to Board | 641 | done (name button in the row header and "Show N open cards" in the detail) | same |
| 2.7 | "Message the lead" opens the chat drawer addressed to that stream's lead | 642 | done (in the detail) | same |
| 2.8 | Narrow layout: table in a focusable named scroller (`role=region`, `tabindex=0`), first column sticky, table min width 1024 px, detail text pinned to the scroller width | `board.css` 414-430 | done (catch-up) | `before-streams2-400-light-expanded.png`, `after-streams2-400-light-expanded.png` (and dark) |
| 2.9 | Semantic table per group: hidden caption, `th scope=col`, stream name as `th scope=row`, column order Stream, Waiting on, Status, Now, Next, Upcoming, Updated | 553-583 | done (catch-up; `d-table` class, Dialtone Vue has no table component) | `after-streams2-1440-light-collapsed.png` |
| 2.10 | Detail row: `aria-expanded` and `aria-controls` on the chevron, hidden `tr#sdet-<id>` spanning all 7 columns with Waiting on, Now, Next, Upcoming, About, Where it stands, Ticket order, Lead | 541-566 | done (catch-up) | same |
| 2.11 | Expand all / Collapse all (label follows state) | 574-583, 640 | done (catch-up; DtButton) | `after-streams2-1440-light-all.png`, `after-streams2-400-light-all.png` |
| 2.12 | Open rows and focus survive live pushes (keyed rows, no re-render of the table) and a reload in the same tab | 44, 574 | done (catch-up; checked headless: row open and focus on the chevron after 12 s of live pushes, and after reload) | none |
| 2.13 | "N waiting" count uses `foreground-warning-strong` (4.31:1 fix) | `board.css` 440 | done (catch-up) | `after-streams2-1440-light-collapsed.png` |
| 2.14 | Paused and Done groups stay collapsible, open state kept across a trip to the Board | 581-583, 644 | done (DtCollapsible; 4177 uses `details`) | none |

## 3. Archived view

| # | Behavior | B | Status | Before shot |
|---|---|---|---|---|
| 3.1 | List of archived cards, newest first, with count in the toggle (`Archived n`) | 51, 512-526 | done | `before-archived-1440-light.png`, `before-archived-400-light.png` |
| 3.2 | Row opens the card drawer (archived banner, Restore) | 512-526, 748-751 | done | `before-drawer-archived-1440-light.png` |
| 3.3 | Empty state text | 518-526 | done | none (7 archived cards today) |

## 4. Drawer (card)

| # | Behavior | B | Status | Before shot |
|---|---|---|---|---|
| 4.1 | Opens beside or over the board; title is the first focus target; Esc closes and returns focus | 835-880 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; opens, title first focus, Esc closes and focus returns to the card; shots `after-drawer-*` (1440, 400, light, dark) | `before-drawer-decision-1440-light.png`, `before-drawer-decision-400-light.png` |
| 4.2 | Drawer width drag handle, keys, saved `drawerW`; clamp to half the work area | 575-584, 1080-1120 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; drag, arrows, Shift, Home, End, R, double-click, saved `drawerW`, clamp 320 to half the work area. Default is now 33% of the window (old fixed 420), a saved width wins | same |
| 4.3 | Beside / Over panel toggle (now in Settings), saved `mode`; Over (and narrow windows) make the board inert | 567-574 | done. Same-fixture side-by-side on a mock server, puppeteer scripts (drawer worker); the toggle itself moved into Settings and is checked here: Enter and Space on Over and Beside set `board.layout` mode and `#work[data-mode]`, `aria-pressed` follows, header has no Panel group | `after-settings-panel-push-1440-light.png`, `after-settings-panel-overlay-1440-light.png`, `after-settings-panel-400-light.png` |
| 4.4 | Sticky header with hairline after scroll; archive and close buttons | 764-769, 837 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; sticky title bar, 1px hairline, stays at the top after scroll | same |
| 4.5 | Body: TL;DR, "What is waiting on you", markdown with tables (scrollable, focusable), headings kept, code blocks with Copy | 85-98, 607-650 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; full drawer text identical on 7 cards (waiting, decision, responding, other, answered); code Copy puts the same text on the clipboard | same |
| 4.6 | Blocks: title, label, path, text, items; copy buttons build fenced text | 628-650 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; blocks (link, markdown, code, evidence, matrix, unknown) render the same text; the three Copy buttons copy the same text | same |
| 4.7 | Soft re-render on state push keeps scroll, focus and drafts; only re-renders when the main signature changes | 1127-1137 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; a state push keeps scroll position, focus and drafts | none |
| 4.8 | Responding banner, archived banner, scribe note | 742-752 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; responding banner, archived banner and scribe note text identical | `before-drawer-card-1440-light.png` |
| 4.9 | Comments section: thread of comments, replies, status lines (sending, failed, delivered to, waiting since) | 204-243, 754-763 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; thread, replies, sending, failed with Retry, delivered-to and waiting-since lines identical | `before-drawer-card-1440-light.png` |
| 4.10 | `#card=<id>` opens the drawer; unknown id shows a toast; archived id switches to Archived; the bar updates with `replaceState` | 850-866, `link.cjs` | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; `#card=` opens, unknown id shows the toast and keeps the address, archived id switches to Archived and opens the card, address updates with `replaceState` | `before-drawer-decision-1440-light.png` |

## 5. Forms and payloads (must stay byte for byte; see DATA-FLOW.md)

| # | Behavior | B | Status |
|---|---|---|---|
| 5.1 | Decision form: one block per open question, radio options, "Other" text, per-question draft saved in `state.drafts` | 662-740 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; choice, multi, toggle, text, unsupported items; per-item drafts |
| 5.2 | Decision progress meter and answered summary (`answered.sends`, matrix tables) | 651-681, 708-724 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; meter and answered summary text identical (DtProgressBar size 300 stands in for the 6 px bar) |
| 5.3 | Send answer: `POST /api/answer` `{clientId, cardId, optionId or answers[], text, uploads[]}` | 925-950 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; POST bodies byte-identical for option and decision answers (choice with note, multi, toggle, text, partial, validation errors) |
| 5.4 | Plain-card answer form (waiting body and other body) with options and free text | 585-627 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; plain-card form: option, notes, empty-pick message identical |
| 5.5 | Comment form: `POST /api/comment` `{clientId, cardId, text, uploads[]}`; Ctrl or Cmd Enter sends | 754-763, 990-1001 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; POST body identical; empty-comment message identical. Neither page sends on Ctrl or Cmd Enter (the row text was wrong; only Enter in chat sends) |
| 5.6 | Chat form: `POST /api/chat` `{clientId, to, text, uploads[]}`; target picker (Chief of staff, Ada chief, streams) | 785-827 | done
| 5.7 | Sending state machine: queue, retry on `clientId`, failure with Retry, delivered, undo toast | 923-948, 1002-1028 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; failure with `{ok:false, saved:true}`, Retry resends the same `clientId` and body, status lines identical |
| 5.8 | Drafts survive a re-render and a reload (stored in localStorage, see section 11) | 46-85 | done, see section 11 |
| 5.9 | Archive or restore a card: `POST /api/archive {cardId, archived}`, toast with Undo | 1009-1028 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; archive and restore POST `{cardId, archived}` identical; toast with Undo; focus moves to the next card |
| 5.10 | Questions first: pinned "n of m answered" (polite live region) and a jump link per question in the sticky drawer head; a jump scrolls below the head and focuses the question's first control; one question shows the count only | board.js quickHtml, jumpTo, paintAnswered | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /): UC-27688 and a single-question card, counts after each pick, jump by click and Enter, shots `board-next-shots/catchup-drawer-*` (1440 and 400, light and dark). Differences below. |
| 5.11 | Answered-count rule: same as `progress.cjs` (`lib/progress.js`), optional general notes question not in m, answers already sent count | progress.cjs | done. `next/test/progress.test.mjs` runs the same two cases on both modules. |
| 5.12 | Card-level context blocks fold into one collapsible each (closed by default, open state kept for the session); "What is waiting on you" stays open; Enter and Space toggle | board.js ctxHtml | done. Behavior identical in the headless run; chevron and anchor differ (below). |
| 5.13 | Per-question "Add note" link button (aria-expanded; opens on "I need more information", while it holds text or a draft); the general notes question is unchanged; a send folds the notes again | board.js decItemHtml, infoPick, syncNote | done. A restored draft opens its note with the text; a state push keeps text, focus and the open note. |
| 5.14 | Sticky Send answers footer with the count and the send or draft status line; hides with the form while "Answer again" is closed; the sent-progress bar shows only when the pinned count does not | board.js footHtml, decisionBody | done. Footer pinned at the drawer's bottom edge at scroll 0; scroll-padding keeps Tab and jumps clear of head and footer. Payload byte-identical on six scenarios (below). |

## 6. Attachments, paste, drop, lightbox

| # | Behavior | B | Status | Before shot |
|---|---|---|---|---|
| 6.1 | Attach button and file picker; accepted types (`ATT_TYPES`), 25 MB limit, message when refused | 239-279 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; picker, accepted types message, 26 MB file accepted on both (limit text same), 10-file cap message identical | none |
| 6.2 | `PUT /api/upload?name=&type=` with raw bytes, then the returned id goes in `uploads[]` | 280-288 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; `PUT /api/upload?name=&type=` with raw bytes: same URL, content type, header, byte count and sha256; ids go in `uploads[]` in order | none |
| 6.3 | Paste an image or file into a field adds it to that field's tray (zone key) | 295-301 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; paste adds the image to the field's zone only | none |
| 6.4 | Drag over highlights a zone; drop adds files to that zone only | 303-318 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; drop adds files to the zone it landed on only | none |
| 6.5 | Tray: thumbnails, file icon by type, size text, remove button, per-zone state | 248-279 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; tray text, remove button, per-zone trays; an empty tray has no element on 4178 (invisible) | none |
| 6.6 | Lightbox for image attachments: opens on click, closes with Esc or click, focus trap (Tab stays inside), focus returns | 289-293 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; opens on thumbnail click, Tab stays inside, Esc closes only the preview and focus returns to the thumbnail | none |
| 6.7 | Images in sent messages open the lightbox | 289-294 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; image in a sent comment opens the preview | none |

## 7. Settings drawer

| # | Behavior | B | Status | Before shot |
|---|---|---|---|---|
| 7.1 | Gear button opens it; `aria-expanded` follows | 828-834 | done | `before-settings-1440-light.png`, `before-settings-400-light.png` |
| 7.2 | Mode: Light, Dark, System (key `theme`) | 880-922 | done | same |
| 7.3 | Color theme picker: 49 themes with swatches (key `colorTheme`) | 770-784, `themes.json` | done | same |
| 7.4 | Focus returns to the right control after a re-render | 880 | done | same |
| 7.5 | Panel: Beside / Over group in Settings (`aria-label` "Panel: Beside / Over"), same key, values and behavior; check icon plus fill when on; hidden at 760 px and below | `settingsBody` | done. Same-fixture side-by-side on a scratch board (4177 page at /old/, 4178 build at /), headless Chrome (Playwright), freshness and connection rewritten by a front server so every state shows; 32 scripted checks pass. Shots `before-header-*` (4177) and `after-header-*` (4178). | none (new in 4177 after the before shots) |

## 8. Chat drawer

| # | Behavior | B | Status | Before shot |
|---|---|---|---|---|
| 8.1 | Opens with the text field focused (4177: header "New chat"; on 4178 this is the Chat drawer opened from a stream's "Message the lead", see 8.4) | 806-827 | done | `before-chat-1440-light.png`, `before-chat-400-light.png` |
| 8.2 | Thread of sent messages and replies (`chatReplies`), waiting indicator | 785-803 | done | same |
| 8.3 | Target defaults to the chief; stream chat sets `state.chat.to` | 804-810 | done | same |
| 8.4 | **Differs from 4177 on purpose.** Header button is "New effort" (4177 still says "New chat"). It opens an empty composer (`EffortView.vue`): no history, no chat list, no thread. Recipients are only the two chiefs of staff (Dialpad chief `chief`, default; Ada chief `ada-chief`), not every lead. Draft rule unchanged (key `board.draft.@chat.<recipient>`, 300 ms debounce, held until the inbox lists the send), so an unsent draft survives a refresh. A delivered send closes the panel and opens the new card the server made for it (stream Other, titled from the message's first line, the message as its first comment; the chief's replies via `reply.mjs <card id>` land there); there is no "Sent to ..." view. A send still going out or failed stays in the panel with its state and Retry. It is empty again on the next open. Payload: `POST /api/chat { clientId, text, uploads, to, effort: true }` (4177's chat post has no `effort`; the card is made server-side, see README "Waiting for a reply"). A New effort message is not listed in the Chat drawer's thread (it lives on its card). Per-stream "Message the lead" still opens the old Chat drawer (titled "Chat") with history and all recipients. | user request 2026-12-03 | done. Headless Chrome at 1440 and 2560 with the chat post intercepted; `next/test/effort.test.mjs` guards the recipient list, the no-history rule and when the panel closes; root `test/effort.test.mjs` guards one card with the right id, title and recipient, the reply-on-board text, no card from a plain chat or a failed send | none |

## 9. Keyboard and accessibility

| # | Behavior | B | Status |
|---|---|---|---|
| 9.1 | Every control reachable by Tab, visible focus ring | all | done for the Board view (behave), todo for the rest |
| 9.2 | Column header is a button with `aria-expanded`; column resize handle is a keyboard separator | 394-398, 368-374 | done |
| 9.3 | Live regions: shown count, freshness indicator (one polite line, set only when the state or the note changes), waiting count | header | done. Checked: no mutation of the polite line over a 17 s window (tick) |
| 9.4 | Esc order: popover, lightbox, then drawer | 1121-1126 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; Esc closes the preview first, then the drawer |
| 9.5 | Overlay drawer makes the board inert; focus restored to the opener on close | 567-574, 867-879 | done. Same-fixture side-by-side on a mock server (4177 page at /old/, 4178 build at /), puppeteer scripts; Over makes the page behind inert (one wrapper on 4178, the three page containers on 4177); focus returns to the opener |
| 9.6 | No signal by color alone (badges carry text, dots sit next to words) | all | done for the Board view |

## 10. Local storage and session state

| # | Key | Holds | Status |
|---|---|---|---|
| 10.1 | `board.layout` | `{mode, drawerW, colW, cols}` (local first, session fallback) | done. `colW`, `cols`, `mode` and `drawerW` all use the same key and shape; `drawerW` 0 or missing means no saved width (default is a third of the window); a saved width wins |
| 10.2 | `board.seen` | last reply time seen per card (new-reply dot) | done. Read, and written when a card with a new reply opens (same value as 4177) |
| 10.3 | `theme` | light, dark or system | done (read); the switcher is todo |
| 10.4 | `colorTheme` | one of the 49 theme ids | done (read); the switcher is todo |
| 10.5 | `board.draft.<card>.<comment\|note\|opt\|dec>`, `board.draft.@chat.<recipient>` | unsent drafts, record `{card, field, v, t}` | done, see section 11 |
| 10.6 | `board.chat.to` | chosen chat recipient | done (written when the recipient is picked in the list, as on 4177) |

4178 is a separate origin, so its keys start empty and never share values with 4177.

## 11. Drafts

Same storage keys and record format as 4177, so a draft written on one board is read by the other (different ports have separate localStorage, so they only share through the same origin; the key and record format is what is kept equal). `B:n` lines are `app/src/board.js` (drafts section after `persist()`, `softRerenderDrawer`, `chatBody`).

| # | Behavior | B | Status | Verified |
|---|---|---|---|---|
| 11.1 | Keys `board.draft.<card>.<comment\|note\|opt\|dec>`, chat `board.draft.@chat.<recipient>`; record `{card, field, v, t}` | 46-66 | done | unit check: both `drafts` modules write byte-identical keys and records, and each loads, fits, prunes and expires what the other wrote |
| 11.2 | Written 300 ms after the last edit; also on `pagehide` and when the tab is hidden | 60-66 | done | headless: stored value matches the field after a pause; reload restores |
| 11.3 | 14-day expiry (a record that does not parse is removed too) | `drafts.cjs` | done | headless: a 15-day-old comment and a 20-day-old chat draft are gone after load |
| 11.4 | A card that is gone takes its drafts; only after a clean board load (a read error never wipes them) | 81-85, 1284 | done | headless: orphan record removed after a clean load, kept while the board file was unreadable |
| 11.5 | Decision picks restored only when the option still exists | 725 | done | headless: a stored pick for a removed option and a removed tick are dropped, the text and the other ticks stay |
| 11.6 | The "Answer again" fold opens while a draft waits in it, folds again after a send | 745 | done | headless: pick inside the fold, close and reopen, reload: fold open |
| 11.7 | Status line next to the field: "Draft saved", or "Draft kept in this tab only" when storage is blocked; a warning is never overwritten | 67-80 | differs (1) | headless, storage blocked: board works from memory, no console errors |
| 11.8 | A send clears the field and its stored draft | 1009-1033 | differs (2) | headless: comment, chat and option answer cleared and not restored; a decision answer too |
| 11.9 | Chat draft per recipient; changing the recipient swaps the text, nothing carries over | 939-945 | done | headless: text for chief, other text for Ada chief, each back after switching and after reload |
| 11.10 | A state push never resets a focused or filled field (text, radio, checkbox, caret) | 1195-1210 | done | headless: caret and value kept through pushes with focus in a note, a comment, a decision text, a radio and a checkbox |

Differences from 4177:
1. The status line appears 300 ms after you stop typing (once the save is done), not while the wait runs. 4177 keeps the label while you type.
2. A send keeps its draft in storage until the server lists the send in its inbox (4177 drops it at once). The field still empties at once. A send that never reaches the server (unreachable, or refused before it was saved) therefore comes back after a reload. 4177 needs the same change (see the report); until then this row differs.
3. Logic: `src/lib/drafts.js` is a copy of `app/src/drafts.cjs` as an ES module (the .cjs is a plain script that `app/build.mjs` inlines, so Vite cannot import it). Keep the two in step; `src/lib/draftsSync.js` is the Vue side (working copy, saving, hold and confirm, fit, prune).
4. Not kept (same as 4177): attached files. Chat does not reopen itself after a reload.

## Open notes

- One behave check (column width after a drag: 336 on 4177 against 406 on 4178) differed once in an earlier run. It matched in the final run; likely leftover resize state from earlier keyboard steps. Not explained, so recheck it when the drawer is in.
- Settings and New effort buttons on 4178 are disabled placeholders until their view is registered, so the header compare treats them as a known difference. The New effort label and view differ from 4177 on purpose (8.4).


## Views worker notes (Streams, Archived, Settings, Chat)

Ids 2.1-2.8, 3.1-3.3, 5.6, 7.1-7.4 and 8.1-8.3 are `done`. Method: scripts in the session scratchpad drive 4177 and 4178 headless with the same steps and compare the results.

- Streams (2.x): text of all 36 stream rows and all 36 "More" details is identical (0 differences), including row classes, the group headings (Active and blocked 21, Paused 10, Done 5), button texts, Paused and Done group open state kept across a trip to the Board, "Show on board" (filter label, "Showing 12 of 173 cards", board view pressed), "Message the lead" (chat opens addressed to that stream, focus on the text field). Shots: `before/after-streams-{1440,400}-{light,dark}.png`, `before/after-streams-expanded-400-light.png`.
- Archived (3.x): 7 rows identical (title, stream, "Archived <time>", New activity and its tooltip, Restore), toggle text `Archived 7`, `aria-pressed`, selected row, Tab order, row click opens the card drawer with the archived banner and `#card=` hash, Restore posts `{"cardId":..., "archived":false}` with `x-board-request: 1` and shows `Restored "<title>"`, empty state "Nothing archived." (checked with the archived marks stripped from a copy of the state). Shots: `before/after-archived-{1440,400}-{light,dark}.png`.
- Settings (7.x) and Chat (8.x, 5.6): see the report to t1; payload check method and results are listed there. Shots: `before/after-settings-*` and `before/after-chat-*` at 1440 and 400, light and dark.

Differences from 4177 in these views (all of them):
1. Archived search: on 4177 the Archived list only re-filters when it is redrawn (switching to the view or a server push), so typing in the search box does not narrow it. On 4178 it filters as you type, like the Board. Kept on purpose; say if it must match 4177 exactly.
2. Chat thread: on 4177 the thread opens scrolled to the top (the scroll is set before the drawer is shown, so it has no effect), so the newest message can be out of view. On 4178 it opens scrolled to the newest message and keeps following it unless you scrolled up.
3. Streams grid: column widths use Dialtone layout tokens (128-192 px, 64 px, 80 px) where 4177 used 130-190 px, 70 px, 84 px.
4. Group headings Paused and Done are a DtCollapsible button (anchor text `Paused 10`) where 4177 used `<details><summary>`; the count is part of the button text, as the "Done, earlier" group already does.
5. Chat target picker is a DtSelectMenu (native select inside Dialtone's label and wrapper); an empty live-region div for validation messages sits next to it.
6. Settings and Chat close by removing the drawer from the page (4177 hides it). The stream-status badge colors for paused and done are the default badge, as in 4177 (its `subtle` class has no styles).

## Drawer worker: differences from 4177 (all of them)

Checked with `drv/*.mjs` scripts against a mock server (scratchpad), same fixture cards on both pages. Shots: `before-mock-drawer-*` (4177 page) and `after-drawer-*` (4178), 1440 and 400, light and dark; `after-lightbox-1440-*`.

1. Default drawer width is 33% of the window, clamped to 320 and half the work area (old: 420). A saved width wins. `drawerW` is stored as 0 until the user sets one; reset (R, double-click) goes back to 0.
2. Collapsible sections (Steps, evidence, Answer again) use Dialtone's DtCollapsible: a chevron instead of a triangle, slightly more padding.
3. Radios, checkboxes, inputs, badges and buttons are Dialtone components; the markup differs (`name` attributes and the old `#comment-text`, `#answer-notes`, `#send-status` ids are gone). Labels wrap their fields, so each field keeps its label. Payloads do not depend on them.
4. Lightbox is a DtModal: the title above the image is the file name (old: a caption under it); the close button is labeled by Dialtone ("Click to close"; old: "Close preview"). Esc, Tab trap and focus return are the same.
5. Progress meter is DtProgressBar size 300 (8 px; old 6 px).
6. Closed drawer is removed from the page (old: hidden). Over mode marks one wrapper inert (old: the three page containers); same effect.
7. Empty attachment tray has no element (old: an empty div).
8. The toast is a DtToast: same text and Undo, in Dialtone's layout (not compared pixel for pixel).


## Toasts worker: notices as bottom-left toasts (rows 1.19, 1.19a)

Ported from 4177's `noticeList`, `renderNotices` and `reconnectNow`: `src/lib/notices.js` (rules, dismissal, reconnect note), `src/components/NoticeHost.vue` (DtToast), `src/styles/notices.css`. The in-flow `DtNotice` banner is gone from `App.vue`. `store.js` now exports `reconnectNow`; the Refresh action moved to `src/lib/refresh.js` so the header button and the toasts' Retry share it; `DrawerShell.vue` also writes `--drawer-w` on the work area so the toasts stay left of the panel.

Method: scripts in the session scratchpad (`toast/run.mjs`) drive 4177's page and the built 4178 page in headless Chrome against a mock board server (a copy of the board folder on its own port, fixture files broken on purpose, 4177's page served from the copy, the Vue build behind a proxy). The same steps run on both pages and the results are compared field by field. Shots: `before-toast-*` (4177) and `after-toast-*` (4178) at 1440 and 400, light and dark; `after-recommended-*` for the Recommended badge.

Identical on both pages (checked): clean page shows nothing and the board does not move (board top 85 px with and without notices); one card-writer warning (status role, Dismiss only, no Retry); several warnings grouped with a count and the ids; unreadable files (Retry, Details); board data error (alert role, Details with the raw message, Retry posts `/api/refresh` once, fixing the file and Retry clears it); lost connection (alert role, Retry now, header says Offline; dismissed while offline, forgotten when restored; header shows "Reconnected hh:mm"; the next outage shows again); server unreachable at load (alert role, Retry now reconnects); dismissed with the same message stays dismissed across live pushes and a reload (`board.dismissedNotices` in `sessionStorage`, same key and format); dismissed then a changed message shows again; no storage (kept in memory, back after a reload); keyboard (focus is never taken: at load, and when a new notice arrives while the search box has focus; Tab order Retry, Dismiss, Details, Dismiss; Esc changes nothing; Enter on Dismiss removes it); with the card panel open in Beside and Over the toasts end left of the panel (right edge at most the panel's left edge) and are the top layer at the point they cover; at 400 wide they sit above the full-screen panel; nothing scrolls sideways.

Differences from 4177 (all of them):
1. Details is a DtCollapsible button (chevron, Dialtone size) where 4177 used `<details><summary>` (triangle, smaller text). It is built from the `anchor` slot of DtCollapsible because the component's own button does not toggle when `open` is controlled. The detail text is in the page only while open (4177 keeps it hidden in the page).
2. Toast kind for the unreachable and data-error toasts is `critical` (4177 used the legacy `error` class name); the colors are the same in the shots.
3. Toast heights differ by 1 to 3 px (Dialtone's own padding for the title and Details row).
4. The toast role sits on the message block (`role="alert"` or `"status"`), not on the outer toast box; DtToast puts it there.
5. DtToast leaves a hidden "Close" button in the page for screen readers when its own close button is off; it is hidden with `display: none` (`.notice #sr-only-close-button`) so it adds no tab stop. Dismiss is our own DtButton named "Dismiss".
6. The empty notice area is removed from the page (4177 hides it).
7. After Dismiss by keyboard the focus moves to the next toast's first Retry or Dismiss button, as on 4177. A toast opened by a state push never takes focus (same as 4177).

Recommended badge (`OptionForm.vue`, `DecisionItem.vue`, DtStack row with the default DtBadge): checked on the cards `dlt-3825` (rec. "Works, carry on") and `s8` (rec. "B. Later today or tomorrow") at 1440 and 400, light and dark. The badge sits on the same row as the option label, to its right, with readable text in all four; no change needed.

## Header worker: tabs, freshness indicator, Panel toggle (rows 1.12, 1.13, 1.17, 1.18, 4.3, 7.5, 9.3)

Files: `AppHeader.vue`, `lib/fresh.js` (rules, new), `lib/refresh.js` (unchanged API), `store.js` (`ui.skew` from `serverTime`, `ui.everFailed`, tick catches up when the tab returns), `App.vue` (the page wrapper is the tabpanel), `SettingsView.vue` (Panel section), `styles/header.css` (new; old live chip, refresh note and mode toggle rules removed from `board.css`).

Differences from 4177 (all of them):
1. Tabs are DtTabGroup and DtTab (size 100, borderless, default kind). Same keyboard behavior as 4177 (manual activation, wrap, Home and End, Enter and Space). Dialtone adds a sliding selection indicator between tabs.
2. Dialtone's tab ids are `dt-tab-<page>` and `dt-panel-<page>` (4177: `view-<page>`). The `<main>` pages stay inside one wrapper that carries `role="tabpanel"`; 4177 turned each `<main>` into the tabpanel. So the landmark `main` is nested in the tabpanel.
3. The tabpanel gets no `tabindex` (4177 same).
4. The Refresh and Retry button is removed from the page when not needed (4177 hides it); the status line is `role="status"` in a separate screen-reader-only span, as in 4177.
5. Panel buttons use DtButtonGroup and DtButton with the Dialtone check icon (4177: a hand-built group with its own check markup).
6. At 400 px the search box is 250 px wide (Dialtone layout token; 4177 used 200 px), so the stream filter shares its row and the placeholder is cut ("Search cards and detai"). Present before this change; not fixed here.
7. Header spacing differs by 1 to 3 px at 1440 (Dialtone tab and button sizes).


## Drawer worker (catch-up): questions first (rows 5.10 to 5.14)

Files: `components/drawer/DecisionQuick.vue` (pinned row), `DecisionFoot.vue` (sticky footer), `DecisionContext.vue` (folded context), `CollapseAnchor.vue`, `DecisionItem.vue` (Add note), `DecisionBlock.vue` (`bare`), `DecisionBody.vue`, `DecisionForm.vue`, `DecisionFormFields.vue`, `DrawerHead.vue` (slot `quick`), `DrawerShell.vue` (measures head and footer heights into `--drawer-head-h` and `--drawer-foot-h`), `lib/forms.js` (`decUi`, `decCount`, `formFolded`, `infoPick`), `lib/progress.js`, `styles/drawer.css`, `test/progress.test.mjs`.

Method: mock board server (live-state copy plus a mixed-type test card, its own port, stopped), 4177's page at /old/ and the built 4178 page at /, headless Chrome via puppeteer-core, the same scripted steps on both. Nothing sent to a real card.

Payload: `POST /api/answer` bodies byte-identical (clientId normalized) on six scenarios: UC-27688 with "I need more information" plus a two-line note, a padded note and the general notes answer; a partial send; an empty send (same warning text); a note without a pick (same warning text); a single-question card; a mixed card (choice with note, multi, toggle, text).

Differences from 4177 (all of them):
1. Context sections use a Dialtone DtCollapsible with a DtButton anchor; the closed chevron points right and the open one down (Dialtone's own), where 4177 used down closed and up open. The anchor is our own slot because DtCollapsible's trigger does not toggle when `open` is controlled, and it emits `update:open(true)` at mount, which opened "Answer again" on load (that bug was already on the page; fixed here by letting the button own the state).
2. "Answer again" is a DtButton anchor (chevron) where 4177 used `<details><summary>`.
3. Add note is a DtButton with the `link` prop (an `<button>` styled by `d-link`); same look as 4177.
4. Jump links are DtButton anchors (`href="#q-<id>"`, click prevented); no `✓` text node when a question is not answered (4177 keeps a hidden one).
5. The pinned row and the footer are not in the page while the form is folded (4177 keeps them hidden).
6. After "Answer again" is opened on a fully answered card, the sent-progress bar stays hidden (the pinned count shows); 4177 keeps the bar until the next redraw.
7. After a reload, focusing a restored note puts the caret at the end of the text (4177: at the start). Same text, same focus.
8. Each question's fieldset has `id="q-<id>"` (4177 has none; its jump links point at nothing). Radio groups are Dialtone's own nested fieldsets, so `closest('fieldset')` from an option finds the group, not the question; scripts use `fieldset[data-dec]`.
9. Question 1 starts 18 px higher at 1440 and a question can be up to about 50 px taller than in 4177: Dialtone radio markup and spacing (already listed above for the drawer).
10. Space on a jump link does not activate it (an anchor; the same on 4177).

Checked, no difference: counts after each pick (1 of 5 after "I need more information", jump label says "answered"); note opens on that pick and stays open after another pick; Enter on a context button and on Add note; Add note hides while the note has text; draft reload restores note, text and count with "Draft saved"; a state push keeps text, focus and the open note; folded, partly answered and fully answered cards (pinned row, footer and progress bar); Tab order (jump links, context sections, questions with their Add note, notes, Attach, Send answers, then comments; Shift+Tab from the comment box lands on Send answers); footer bottom equals the drawer bottom at scroll 0; no console errors.

Not done: the e2e script (`test/e2e.mjs`) targets 4177's DOM and was not touched. The Over and 400 px full-screen drawer were checked in shots only (dark Over at 1440, light and dark at 400), not with scripted keyboard runs.

## After the switch (2026-12-03)

- New effort: the recipient is a dropdown (DtSelectMenu, label "Send to" hidden) in the title bar next to Close, default Dialpad chief of staff; it replaces the two radio buttons. Same ids, per-recipient drafts and payload.
- Tests that covered the old page's scripts moved: clock, drafts and card-link tests now run against `next/src/lib` (`next/test`); the draft-hold test (`holds()`) has no counterpart in the Vue port and stays in `_archive-old-page/test/`. The browser e2e script is archived.
