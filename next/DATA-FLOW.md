# Board data flow (the contract the Vue app keeps)

Source: `server.mjs` (S), the old page's `app/src/board.js` (B), `app/src/theme.js`, `app/src/link.cjs` (now under `_archive-old-page/app/src/`), `lib/*.mjs`, `README.md`.
Line numbers are for the files as of 2026-12-02. The Vue app changes none of this.

## TL;DR

- The page is a thin client. One JSON document (`/api/state`, about 740 KB for 179 cards) holds everything; the server pushes the **whole document again** over one SSE stream after every change. No diffs, no polling from the page.
- Writes are seven POSTs (`answer`, `comment`, `chat`, `archive`, `effort-assign`, `effort-assign-bulk`, `archive-bulk`), one refresh POST, one redeliver POST and one raw `PUT` for attachments.
- The server refuses any request whose `Host` is not `127.0.0.1:4177` / `localhost:4177`, and any state-changing request without a matching `Origin` and an `X-Board-Request: 1` header (`lib/origin.mjs`, S:319). **Anything on another port (the 4178 Vite server) must rewrite Host and Origin when it proxies.** `next/vite.config.js` does.
- localStorage and sessionStorage are per origin. `localhost:4178` starts with empty `board.layout`, `board.seen`, `theme` and `colorTheme`; it does not share the 4177 page's saved layout.

## Loading and live updates

| What | Where | Detail |
|---|---|---|
| First load | B:1188 | `GET /api/state` -> `applyState(p)`, then `openFromHash()`, then opens the stream. A failed first load shows "not reachable" and still opens the stream. |
| Live stream | S:323-327, B:1183-1187 | `GET /api/events` is `text/event-stream`. First frame is `retry: 3000`, then `event: state` with the full state JSON. `es.onerror` sets offline (banner and "Offline · reconnecting"); the browser's EventSource reconnects by itself. |
| Keep-alive | S:169 | `: keepalive` comment every 25 s. |
| What triggers a broadcast | S:125-148, 154-157 | in store mode: the database's change counter (a write by another process such as `bin/event.mjs`, polled every second), in-process writes, the scribe files, the stream files (ingested into the database when their hash changes) and session `decisions/` folders (the inputs that still come from files); in file mode also watchers on board.json, replies.json, archive.json and cards/. Each debounced 200-400 ms, plus a 30 s safety poll; live derive finishes (on startup, every 30 min as a backstop, after each GitHub notifications poll, each user-events poll (`/users/<login>/events`, work and personal login) or `POST /api/repo-event`); every send/delivery; `POST /api/refresh`. |
| Manual reload | B:1007 | `reloadState()` = `GET /api/state` -> `applyState`. Used after archive/restore and refresh. |
| Tick timers | B:561 | page-only, every 15 s: relative ages ("5m ago") and waiting timers. |

`GET /api/state` and each SSE `state` event carry the same object (S:123):

```
{ board: { version, asOf, streams[], cards[], decisionStreams },   // merged: hand cards + cards/ + decision cards + agent cards, replies, responding, answered, archive, route
  efforts[], unassigned[], effortOptions[], effortAliases{},          // efforts (sub-efforts nested in `subEfforts`), live cards no effort holds (each with its `group`: suggested, done or other), the efforts a card can be assigned to, and alias id -> canonical effort id
  stages[],                                                          // the board's columns: { id, name, kind, sort, color, builtin }, ordered by sort; the ten defaults without a store
  error, warnings[], boardAt, scribe, live, chatReplies, serverTime }
```

- `board.cards[]` carries `effortId` (the effort that holds the card, null when none; `stream` is unchanged, and a decision head's `effort { rounds, round, key }` below is a different thing). It carries the **derived** `col` (columns.mjs, answered.mjs, responding.mjs already applied), `status`, `need`, `line`, `prs[]` (live state overlaid), `route {owner,label,note}`, optional `respond`, `was`, `pin`, `archived {at,newActivity,reason,by}`, `cleanup {jobs[]}`, `moves[]`, `quietSince`, `cleanupBlocked` (see SPEC.md, Rules), `lastReplyAt`, `comments[]`, `decision`, `drawer`, `colFrom`, `colHand`, `scribed`.
- **One card per effort** (`lib/collapse.mjs`): an older round of a decision effort stays in `board.cards[]` with `collapsedInto: <head id>`. The page keeps it out of every lane, count, the Archived list and the stream filter (`activeCards` in `store.js`), but it stays in `cardById`, so an old id or short code resolves and opens the head (`resolveCard` in `lib/effortcards.js`) with `ui.view.round` set to the id asked for. The head carries `effort { rounds, round, key }` and `decision.rounds.earlier[]` (`{ id, round, title, at, archived, history[], unanswered[] }`, newest first); History draws each as a read-only "Round N" group. `nothingOwed: true` marks an answered decision card with no evidence beyond the answer (Done, status Answered). The Decide / Do chip is page-only (`waitType`).
- `card.decision.rounds` (decision cards, `lib/rounds.mjs`): `{ open: [ids, newest round first, optional last], fresh: [ids asked after the newest send that listed what it asked], current: { id: {text, note, at} }, history: [{ id, at, files, page?, answers: [{ id, title, type, text, note, escape, noteOnly, askable, current, replaced }] }] }`. The form shows `open`; History shows `history`, newest send first. `decision.open` is unchanged (required open ids). Each `board-answers.json` send may carry `asked` (question ids) and `shown` ({ id: {title, text} }).
- `card.decision.items[].oneClick` (choice questions only, true or absent): the question is a go-ahead ("here is a plan, should I go ahead?"). When it is the ONLY open question the drawer shows its options as buttons (first option = the agent's recommendation, primary) plus "Change it…", and a click posts the normal single-choice answer `{ id, option }` at once ("Change it…" posts `{ id, escape: 'other', text }`). With any other open question the flag is ignored and the card is an ordinary form (`next/src/lib/oneclick.js`).
- `decisions.json` may carry a top-level `round` (whole number, 1 when absent). `board_ask` / `bin/ask.mjs` (`lib/ask.mjs`) append questions, add 1 to it and write a `card_round` event (`Agent opened round N: <n> questions`); the round is written to the database first, then `decisions.json` and the previous file `decisions.prev.json` are regenerated from it.
- `live` = `{ generatedAt, sources{github,jira,hc{ok,staleSince,error}}, prs{"repo#n":{state,url,checks{fail,pending,pass},unresolvedThreads,stale}}, jira{KEY:{url,status,assignee,missing}}, agents{terminal:{state,name,since}}, terminals, parents, inbox[] }`. `live.inbox` is every record sent from the page, summarized (`lib/record.mjs:55`): `{ id, clientId, kind, at, cardId, option, answers, text, to, delivery{status,target,label,at,error,redirectedFrom}, files[{name,size,type,url}] }`.
- `chatReplies` = `{ "chat:<recipient id>": [{ who, at, text }] }` (S:122).
- A **banner** shows `serverError` ("Showing the last good board. ..."), `warnings` ("Some files could not be read: ..."), and offline text (B:1138).
- Footer text comes from `scribe` (B:434).
- Compatibility shim: B:1165 moves cards still in `idle` with status "With chief" / "Blocked" to `chief` / `blocked` (old servers). Keep it.

## Endpoints

All state-changing calls send header `X-Board-Request: 1` (B:922). JSON bodies use `content-type: application/json`.

| Endpoint | Page code | Payload | Response |
|---|---|---|---|
| `GET /api/state` | B:1007, 1188 | none | state document |
| `GET /api/events` | B:1184 | none | SSE |
| `POST /api/refresh` | B:1032, 1158 | `{}` (the Live chip sends no body) | 202 `{ok,at}`; fresh state arrives over SSE; the Refresh button also calls `reloadState()` and says "Refreshed 2:31 PM" |
| `POST /api/effort-assign` | Efforts, Unassigned | `{ cardId, effortId }` (a card id or short code; the effort or one of its aliases must exist) | `{ ok, cardId, effortId }` (the canonical id); 400 for an unknown card, unknown effort or a card with no stored record; page then `reloadState()`. Page only, like every POST; there is no MCP tool |
| `POST /api/effort-assign-bulk` | Efforts, Unassigned (Accept selected) | `{ items: [{ cardId, effortId }] }` (at most 500) | `{ ok, assigned: [{ cardId, effortId }] }`; every item is checked first and one bad item gives 400 `{ error, errors }` with nothing written; one `user` event per card; page then `reloadState()` |
| `POST /api/archive-bulk` | Efforts, Unassigned (Archive selected) | `{ cardIds: [...], reason? }` (at most 500) | `{ ok, archived: [ids] }`; the same write path as `archive` (record, `card_resolved` event with actor `user`, rule hooks) once per card; an unknown id gives 400 `{ unknown }` with nothing written; page then `reloadState()` |
| `POST /api/archive` | B:1011 (postJson) | `{ cardId, archived: true\|false, reason? }` | `{ ok, archived, at }`; error 400 "unknown card" / 500; page then `reloadState()`, shows a toast ("Archived "title"" with Undo for 10 s; "Restored ..." 5 s) |
| `PUT /api/upload?name=<file>&type=<mime>` | B:933 | raw file bytes, `content-type: application/octet-stream`; 25 MB cap, 413 above | `{ ok, id, name, size }` |
| `POST /api/comment` | B:941 | `{ clientId, text, uploads:[uploadId], cardId }` | `{ ok, saved, record, delivery, error }`, 502 when delivery failed but `saved:true` |
| `POST /api/answer` (option card) | B:941, 976-981 | `{ clientId, text: notes, uploads, cardId, optionId }` (`optionId` is `null` when none) | same as comment |
| `POST /api/answer` (decision card) | B:972 | `{ clientId, text: "", uploads, cardId, optionId: null, answers:[...] }`; each answer is `{id, option}` (choice), `{id, options:[...]}` (multi), `{id, value:bool}` (toggle) or `{id, text}` (text), plus optional `note` (not for text). A note with nothing picked is `{id, note}` (choice, multi or toggle): delivered as is, with no option, and the question stays open (it is not an answer, `lib/questions.mjs` `isNoteOnly`). A choice or multi may instead be `{id, escape:'none', note?}` or `{id, escape:'other', text}` (the board's own "None of these / I don't get this" and "Other"); the server turns them into `{id, escape, text}` where `text` is exactly `None of these`, `None of these: <note>` or `Other: <text>`, with no `option`/`options`, and that is what the chief receives; server validates in `lib/decisions.mjs:95` and replies `second:true` for a repeat send | same as comment, plus `second` |
| `POST /api/chat` | B:939 | `{ clientId, text, uploads, to: "chief"\|"ada-chief"\|<stream id> }`. **4178 only, optional:** `effort: true` (New effort; `to` must be a chief, else 400 "a new effort goes to a chief of staff"): the server also writes `cards/<id>.json` once delivery succeeds. Without `effort` nothing differs from 4177. | same as comment; for an effort `record.cardId` is the new card's id (also on a failed send, where no card exists yet; Retry with the same `clientId` creates it) |
| `POST /api/redeliver` | not used by the page today (server only, S:290) | `{ recordId }` | `{ ok, record, delivery }`, 409 when already re-sent or already right |
| `POST /api/stages` | Settings, Stages (S) | `{ id?, name, kind, sort? }` (id to update, none to add; a new id is slugged from the name) | `{ ok, stage }`, 400 for a bad name/kind, 409 when the store is not on |
| `GET/POST /api/rules/settings` | Settings, Rules | POST `{ archive_on_merge?, cleanup_after_archive?, stream_line_on_archive? }` (booleans) | `{ ok, settings }`, 400 for an unknown key or a non-boolean, 409 without the store |
| `GET /api/jobs[?card=<id>]` | not used by the page (cards carry `cleanup.jobs`) | none | `{ ok, jobs[] }` |
| `POST /api/jobs/<id>/retry` | drawer, Cleanup tray | `{}` | `{ ok, job }`, 400 when there is no such job or it is not refused or failed; page then `reloadState()` |
| `DELETE /api/stages/<id>` | Settings, Stages (S) | none | `{ ok, id }`, 404 unknown, 409 when tasks still use it (the message says how many) or the store is not on |
| `GET /inbox/<recordId>/<file>` | attachment `url` in `live.inbox[].files[]` | none | the file; images inline, everything else as a download, `CSP: sandbox` (S:337) |
| `GET /`, `GET /<asset>` | static from `app/` | none | `index.html` carries a CSP (`default-src 'self'; img-src 'self' blob: data:; ...`, S:184) |

Retry rule (S:237): a `clientId` (`^[\w-]{8,80}$`) seen before is not written twice; if the record was already `sent` the server returns it, otherwise it re-delivers. The page makes one `uid()` per send (`crypto.randomUUID`, B:923) and keeps `entry.saved` and `uploadId`s so Retry never re-uploads or re-writes (B:928-947).

Message limits the server enforces: text 20,000 chars, at most 10 uploads, an upload used twice is rejected ("an attachment is missing; send it again"), "nothing to send" for an empty comment/chat (an option answer may be empty).

## Sending state machine (B:928-947)

`entry = { clientId, kind, cardId|to, text, files[], option?, answers?, at, status }`; status `sending` -> `sent` | `failed`. While in flight it is in `state.pending`; it is merged with `live.inbox` by `clientId` (`inboxAll`, B:187) and dropped from pending once the server's record shows up (B:1168-1170). Failed shows "Not delivered / Failed to send", the error text and a **Retry** button (`data-retry`, B:983). Blob URLs of sent images stay alive until the record arrives (B:279, 1169).

## Attachments, paste, drop (B:239-318)

- Limits: 10 files per message; types `image/*`, PDF, `text/plain`, `text/markdown`, `application/json`, `text/csv`; a file with empty or `application/octet-stream` type is accepted by extension (`png jpg jpeg gif webp bmp svg heic pdf txt md markdown json csv`).
- Messages: "Not attached: a, b. Images, PDF, text, markdown, JSON and CSV only." and "N more than the 10 files per message were skipped." in a `role="alert"` line.
- Paste (document-level): inside any `[data-att-zone]`, clipboard files (or items of kind `file`) are taken and the default paste is prevented. A pasted unnamed image or `image.<ext>` is named `screenshot-N.<ext>` (counter per page load).
- Drop: `dragover` on a zone adds `.is-drop`; `drop` adds files to that zone's tray.
- Zone keys: `answer:<cardId>`, `comment:<cardId>`, `chat`. Trays are per key and survive a drawer re-render (`state.att`).
- Image attachments show a thumbnail button that opens the **lightbox** (B:287-292): a modal dialog with the image, name, a Close button; Escape or a click on the backdrop closes it; Tab is trapped on the close button; focus returns to the thumbnail.

## Hash routing (B:849-864, `link.cjs`)

- Format `#card=<encodeURIComponent(card id)>`; ids look like `decision:2026-11-19/lint-chips`, `agent:t1jm`.
- `hashchange` and the first load call `openFromHash`: unknown id -> toast "No card with this id: <id>" and nothing else; archived card -> switches to the Archived view; otherwise Board view and opens the drawer. Opening a card by hand writes the hash with `history.replaceState` (no history entry, no hashchange); closing the drawer clears it.

## Local storage keys

| Key | Store | Content | Code |
|---|---|---|---|
| `board.layout` | localStorage (falls back to sessionStorage) | `{ mode: "push"\|"overlay", drawerW, colW: {colId: px}, cols: {colId: bool} }` | B:34-51 |
| `board.seen` | localStorage | `{ cardId: lastReplyAt }`, drives the "New reply" dot | B:179-186 |
| `theme` | localStorage | `system` \| `light` \| `dark` | `theme.js` |
| `colorTheme` | localStorage | one of 49 theme names (`dp` default) | `theme.js` |
| `board.draft.<card>.<comment\|note\|opt\|dec>`, `board.draft.@chat.<recipient>` | localStorage | unsent drafts, `{ card, field, v, t }`; kept 14 days; same keys and format as 4177 | `lib/drafts.js`, `lib/draftsSync.js` |
| `board.chat.to` | localStorage (falls back to sessionStorage) | the chosen chat recipient id | `store.js` |

Everything else (search text, stream filter, attachments, pending sends, Streams-view open rows, "Done, earlier" open state) lives in memory and is lost on reload.

## Theme mechanism (`app/src/theme.js`, `app/src/themes.json`)

`data-dt-mode` (light/dark, from `theme`, with `system` following `prefers-color-scheme`), `data-dt-brand` (the color theme name) and `data-dt-material` (taken from `themes.json`) are set on `<html>`. A non-default brand adds `vendor/tokens/themes/tokens-<name>-colors.css`; a non-sandstone material adds `vendor/tokens/material/tokens-<material>.css`. `themes.json` has 49 entries (`name, displayName, material, light{surface,accent}, dark{surface,accent}`), generated by `app/tools/prepare-themes.mjs` from the npm tarball and Beacon's theme order.

## Board view rules the client applies itself

- Columns come from the server's `stages` (ordered by `sort`, `COLS` when it sends none); the server decides which column a card is in (`c.col`, a stage id). A column is open if you opened it, or it has cards and you did not close it; a stage of kind done starts closed. A count going from 0 to more on a later update reopens a hand-closed column once (B:380-391).
- Waiting column sorts oldest first (B:412). Done keeps the last 24 h, older cards fold into "Done, earlier" (B:414-419).
- Search (B:101-117): lowercase terms, all must match; "card" match on title, stream name, ref, branch, status, need, PR text; "detail" match on the drawer text, decision text and thread, shown as "Match in details"; matches are wrapped in `<mark class="hit">`. Stream filter is a set of stream ids. Footer count says "N cards · board updated 2:31 PM" or "Showing X of N cards".
- Archived cards (`c.archived`) are hidden from every column, the waiting count and filters.
- `isAnswered` (B:196), `hasNewReply` (B:180), `ageMs` (B:139), `prsOf` (B:149) are pure functions of the state; the Vue port keeps them as is.

## Surprises worth knowing

1. **Full document on every event.** 740 KB per SSE message; a busy hour is many megabytes. The Vue app should replace its state object and rely on keyed rendering, not re-render everything.
2. **Host/Origin gate** blocks naive proxies and any second port (see TL;DR). Cross-origin fetches from 4178 straight to 4177 would also fail (no CORS grant).
3. **`board.layout` keys are per origin**, so layout is not shared between 4177 and the 4178 dev server. (The built page runs on 4177, the old page's origin, so saved layout, drafts and theme carry over.)
4. **Old comment says "sessionStorage".** The layout is really localStorage first (`lstore`), sessionStorage only as a fallback.
5. **`/api/redeliver` has no UI** in the current page; it is server-only today.
6. **The Live chip posts `/api/refresh` with no body** (only the `X-Board-Request` header), while the Refresh button posts `{}` and then also reloads state.
7. The old `d-badge--subtle` class alone has no CSS (Dialtone only defines `.d-badge--bulletin.d-badge--subtle`), so Idle, Done and "Closed, not merged" render as the default badge. Vue `DtBadge` type `default` renders the same.
