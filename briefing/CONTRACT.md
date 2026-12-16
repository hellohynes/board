# Briefing data contract

Three layers. Every agent works to this file; if a field must change, tell the lead, do not drift.

```
fetchers / connectors (read-only)  ->  envelope (JSON)  ->  ingest  ->  SQLite (sources, signals)  ->  builder  ->  /api/briefing  ->  page
board state (/api/state shape), holding.json, topic map -----------------------------------------------^
```

`<board dir>` is `~/notes/board` for the live server (tests use a temp dir). The inputs live in the board's SQLite store, `<board dir>/board.db` (gitignored: personal content). Envelope files are only the exchange format: `<board dir>/briefing-inputs/` is where a connector drops one for `node bin/briefing-ingest.mjs`, which moves it to `briefing-inputs/ingested/`.
All timestamps are ISO 8601 UTC strings. The user's time zone for "today" is America/New_York. `org` is `"ada"` or `"dialpad"` everywhere. Personal items are never written.

## 1. Inputs (one envelope per source)

Envelope, identical for every source. Connectors write it as `<source>.json`; `lib/briefing/store.mjs` `ingestEnvelope` (the only writer; `bin/briefing-ingest.mjs` and the server's fetch refresh call it) checks the shape and stores it. A malformed envelope (unknown `source`, `status` not one of the three, `fetchedAt` not an ISO string or null, `orgs`/`errors` not arrays, `fetched`/`data` not objects) is refused and nothing of it is written:

```json
{
  "source": "calendar",
  "orgs": ["dialpad"],
  "status": "connected | not_connected | error",
  "fetchedAt": "2026-12-09T23:00:00.000Z",
  "fetched": { "summary": "11 events, 2026-12-09 to 2026-12-11", "counts": { "events": 11 } },
  "errors": ["calendar ada: not connected in this session"],
  "data": { }
}
```
- `status: "not_connected"` means nothing was attempted or the tool is not available; `data` is `{}`.
- `status: "error"` means it was attempted and failed; `errors` says why. Partial results are allowed: `status: "connected"` with some `errors`.
- Never invent content. Every item carries a `url` (permalink) when the system gives one; otherwise `null`.
- Never write a token or key into an envelope.

### How the store holds it
- An envelope is a full snapshot of one source. `sources` has one row per (source, org) with `status`, `fetched_at`, `fetched`, `errors` as JSON, the non-array `data` fields (`meta`) and the names of the `data` arrays (`kinds`).
- `signals` has one row per element of a `data` array: `kind` is the array's name (`reviewThreads`, `events`, `items`...), `source_id` the element's own `id`/`key`/url or a hash, `person`/`title`/`text`/`url`/`at` pulled out of it generically, `payload` the element unchanged, `ord` its place in the array. `signals_fts` (FTS5) indexes title, text and person; `signal_topics` files a signal under areas and projects and `signal_refs` records the facts it names; both are described in section 7, and neither changes what the builder sees.
- Ingest upserts each element (`first_seen_at` kept, `seen_at` = the snapshot's `fetchedAt`) and never deletes: an element a newer snapshot lacks stays searchable as history, flagged `current: false`. The builder only gets the newest snapshot (`seen_at` equals the source's `fetched_at`), rebuilt exactly as the envelope was written, so `loadInputsFrom` over files and `readInputs` over the store give the same objects. A snapshot with an older `fetchedAt` than the stored one is skipped. A source never ingested reads as `not_connected`.
- Search: `GET /api/signals/search?q=&source=&org=&kind=&limit=` and the MCP tool `board_signals`.

### github.json (source `github`, orgs ada + dialpad, via the hynes-dialpad account)
```json
"data": {
  "me": { "login": "hynes-dialpad" },
  "mergedPrs": [ { "org": "dialpad", "repo": "dialpad/dialtone", "number": 1810, "title": "...", "mergedAt": "...", "url": "..." } ],
  "reviewThreads": [ { "org": "ada", "repo": "AdaSupport/monorepo", "number": 15706, "title": "PR title", "url": "pr url", "threadUrl": "...", "author": "konomith", "authorIsBot": false, "text": "comment text, markdown stripped of hidden html comments", "createdAt": "...", "path": "file or null", "isResolved": false, "isOutdated": false } ],
  "reviewRequests": [ { "org": "dialpad", "repo": "...", "number": 1, "title": "...", "url": "...", "requestedBy": "login", "requestedAt": "..." } ],
  "myPrComments": [ { "org": "...", "repo": "...", "number": 1, "prTitle": "...", "url": "comment url", "author": "login", "authorIsBot": false, "text": "...", "createdAt": "..." } ],
  "activity": [ { "kind": "push | commit | comment | review | merge | open", "org": "...", "repo": "...", "number": 1 , "branch": "name or null", "at": "...", "url": "..." } ]
}
```
- `reviewThreads`: unresolved threads on open PRs I authored (both orgs) whose author is not a bot (`authorIsBot` true for logins ending `[bot]` or in a small known bot list such as coderabbitai).
- `myPrComments`: comments and reviews by others (non-bot) on my open or recently merged PRs in the last 7 days.
- `activity`: my own actions in the last 14 days (pushes/commits from the events API or `gh api /users/<me>/events`, my comments, my reviews, my merges).
- `mergedPrs`: authored by me, merged in the last 14 days.

### linear.json (source `linear`, org ada; the board's keychain key via lib/linear.mjs, read-only)
```json
"data": {
  "me": { "id": "...", "name": "Joshua Hynes" },
  "milestones": [ { "kind": "project | milestone | cycle", "name": "...", "targetDate": "2026-12-15", "url": "...", "team": "AGI", "issues": [ { "id": "AGI-7561", "title": "...", "state": "In Progress", "assignee": "name or null", "mine": true, "url": "..." } ] } ],
  "completed": [ { "id": "AGI-1", "title": "...", "completedAt": "...", "url": "..." } ],
  "mentions": [ { "id": "AGI-1", "url": "comment url", "by": "name", "byAvatar": "url or null", "text": "...", "createdAt": "..." } ],
  "assigned": [ { "id": "...", "title": "...", "state": "...", "url": "...", "updatedAt": "..." } ]
}
```
- `milestones`: only those with a target date in the next 14 days (plus any overdue and still open); `issues` are the remaining (not done/cancelled) ones.
- `completed`: issues I completed in the last 14 days. `mentions`: comments that @mention me or are replies in my issues, last 14 days, not from bots.

### jira.json (source `jira`, org dialpad; Atlassian MCP or the jira CLI / REST with the existing token file, read-only)
```json
"data": {
  "resolved": [ { "key": "DDT-1234", "title": "...", "resolvedAt": "...", "url": "..." } ],
  "mentions": [ { "key": "DDT-1", "url": "...", "by": "name", "byAvatar": "url or null", "text": "...", "createdAt": "..." } ],
  "versions": [ { "name": "release name", "releaseDate": "2026-12-15", "url": "...", "issues": [ { "key": "...", "title": "...", "status": "...", "assignee": "name or null", "mine": false, "url": "..." } ] } ],
  "assigned": [ { "key": "...", "title": "...", "status": "...", "url": "...", "updatedAt": "..." } ]
}
```
- `resolved`: assigned to me and resolved in the last 14 days. `mentions`: comments that mention me or are on my tickets in the last 14 days. `versions`: fix versions / releases with a release date in the next 14 days that contain my tickets.

### calendar.json (source `calendar`, orgs dialpad (connected) and ada (not connected))
```json
"data": { "events": [ { "id": "...", "org": "dialpad", "calendar": "jhynes@dialpad.com", "title": "Config Agent Sync", "start": "...", "end": "...", "allDay": false, "attendees": [ { "name": "Ana Lee", "email": "ana@dialpad.com", "responded": "accepted | declined | tentative | needsAction" } ], "organizer": { "name": "...", "email": "..." }, "description": "plain text", "docs": [ { "title": "...", "url": "..." } ], "meetingUrl": "url or null", "url": "event link" } ] }
```
- Window: from the start of today (America/New_York) through the end of the next working day. Skip events I declined and all-day OOO/holiday entries (but keep them in a separate `data.ooo` array: `{ title, start, end, who }`).

### transcripts.json (source `transcripts`)
```json
"data": { "recaps": [ { "org": "dialpad", "title": "...", "date": "...", "attendees": ["names"], "actionItems": [ { "text": "...", "owner": "name or null" } ], "openQuestions": ["..."], "url": "...", "kind": "dialpad_meetings | wispr | other" } ] }
```
- Recaps of my meetings in the last 3 weeks (so the builder can pick my last 2 meetings with the same attendees). Not connected is an acceptable result: say which tool was missing.

### slack.json (source `slack`; Dialpad workspace connected, Ada workspace not)
```json
"data": { "items": [ { "org": "dialpad", "workspace": "Dialpad", "kind": "dm | mention | thread", "fromName": "...", "fromAvatar": "url or null", "fromIsBot": false, "channel": "#name or DM", "text": "verbatim message text", "ts": "...", "permalink": "...", "addressedToMe": true, "iReplied": false, "iReacted": false, "isQuestion": true } ],
          "mine": [ { "org": "dialpad", "channel": "...", "text": "message I sent", "ts": "...", "permalink": "..." } ] }
```
- `items`: last 3 days of DMs, @mentions and threads I'm in. Before marking `addressedToMe: true`, open the thread: set `iReplied`/`iReacted` truthfully. `mine`: my own messages in the last 5 days (so the builder can tell which efforts I touched).

### drive.json and confluence.json (sources `drive`, `confluence`; Dialpad only)
```json
"data": { "mentions": [ { "org": "dialpad", "system": "drive | confluence", "title": "doc title", "by": "name", "byAvatar": "url or null", "text": "comment text", "createdAt": "...", "url": "..." } ] }
```
- Comments, mentions and action items addressed to me in the last 14 days, not from bots.

### Connector refresh (calendar, slack, drive, confluence, transcripts)
The board server cannot call claude.ai connectors, so `lib/briefing/connectors/` asks a headless `claude -p` run for each source (`node bin/briefing-connectors.mjs [--only calendar,slack] [--dry-run]`). The server refreshes on open: when the Now panel opens (`POST /api/look` with `open`) or on `POST /api/briefing/refresh[?only=a,b][&force=1]`, it starts one background run of the stale sources, fastest first (calendar, slack, drive, confluence, transcripts). Stale means the last success is older than 30 minutes (calendar, slack) or 6 hours (the rest); a source whose last attempt failed is retried on the next open, at most once per 5 minutes. A second open while it runs does nothing. `GET /api/briefing` carries `refreshing: [{ source, state: running|queued }]`. There is no background polling unless `BOARD_CONNECTOR_INTERVALS` is set (or `BOARD_CONNECTOR_REFRESH=timer`); `BOARD_CONNECTOR_REFRESH=0` turns all of it off. Calendar and Slack run once per login (Dialpad: `~/.claude`, Ada: `~/.claude-ada`) and the records are merged into one envelope; Drive, Confluence and recaps run for Dialpad only.
- **Direct reads (calendar, confluence).** These two do not need a model: `lib/briefing/fetch/gcal.mjs` reads the primary Google Calendar through the `gws` CLI (it holds the login and refreshes its own tokens; window: start of yesterday through the end of day+3, New York; skips all-day, working-location, focus-time, out-of-office (kept in `data.ooo`), cancelled and personal self-only events; keeps my own `responded` entry) and `lib/briefing/fetch/confluence.mjs` searches Confluence Cloud with the Jira token file (mentions of me, and replies in my comment threads, last 14 days). On open a direct source is wanted after 60 s (calendar) or 5 min (confluence) and is read first, with no tokens; only when the read says the login is the problem (`not_connected`: Google or Atlassian login expired) does the headless run take over for that cycle, and then only if the last good snapshot is older than the model window (or `force`). Any other failure, or an empty calendar listing, keeps the last good snapshot, records the failure and does not start a model. The server polls them in the background (calendar every 2 minutes, confluence every 10; `BOARD_DIRECT_POLL=0` turns that off): no lock, no model, only successes are recorded. `connector_runs.path` says which way the last refresh read the source (`direct` or `connector`) and the Sources list shows it. Records of an org the direct read does not cover (Ada's calendar) are carried over.
- Read-only: `--tools ""`, `--permission-mode dontAsk`, `--allowedTools` is only read tools, `--disallowedTools` names every write tool of the same connectors. Each source file in `lib/briefing/connectors/` holds its prompt, tools, model, interval and record checks.
- The model answers `{ status, errors, checked, data }`. Code sets `source`, `orgs`, `fetchedAt`, `fetched` and each record's `org`.
- A snapshot is stored only after it parsed, passed `validateEnvelope` and the source's record checks, and was not empty (no records and `checked` 0). Otherwise the last good snapshot stays and `connector_runs` records the error and `stale_since` (the first failed attempt of the streak). `/api/briefing/sources` and `sourceTable` rows then carry `lastAttemptAt`, `staleSince` and `refreshError`.
- A login whose connector is missing, or whose tools a headless run cannot load, is listed in `errors` and left out of `orgs`; if no login is connected the snapshot is `not_connected` with no data.
- Calendar events carry the user's own answer: `calendar` is the user's own address on the event and the attendee with that email has `responded`; the builder drops events that entry declined.

## 2. Board inputs (read by the builder in-process, never fetched over HTTP)
The builder is a pure function over the same objects `statePayload()` in server.mjs already builds: `board.cards` (with `col`, `status`, `decision`, `need`, `prs`, `branch`, `stream`, `owner`, `route`, `review`, `umbrella`), `efforts` (with `name`, `tasks`), `queue`, `items`, `live.prs`, `live.terminals`. It also reads the store's events (what I did: `answered` card events, comments I sent, etc.: look at lib/events.mjs / the events table for the user actor) to decide section 6.

## 3. Topic map: `<board dir>/briefing-topic-map.json` (generated) merged with `briefing-topic-map.overrides.json` (hand-edited by the user, never overwritten)
```json
{ "generatedAt": "...", "topics": [ { "id": "ada-config-agent", "name": "config agent", "org": "ada", "streamId": "ada-config-agent", "aliases": ["Ask Ada", "chat organization"], "tickets": ["AGI-7561"], "prs": ["AdaSupport/monorepo#15706"], "branches": ["jh/..."], "terminals": ["t1jm"], "cards": ["card-id"], "source": "stream name | card | override" } ] }
```
- `name` is "my name for the work": short, lower case except proper nouns (NotifyKit, Dialtone), derived from the effort/stream name with the org prefix removed ("Ada config agent" -> "config agent"). Overrides win. A line never leads with an id or a terminal name: use `resolveTopic({ticket|pr|branch|terminal|cardId|text})`.

## 4. Output: `GET /api/briefing` (and the file `briefing.json`)
```json
{
  "generatedAt": "...", "tz": "America/New_York", "version": 1, "user": { "firstName": "first name of the signed-in user, or null" },
  "headline": { "text": "one sentence", "rule": "...", "sources": [ { "system": "board", "link": null, "rule": "top of needs_you" } ] },
  "sections": [
    {
      "id": "needs_you | schedule | people | milestones | pushing | holding | last_two_weeks",
      "title": "Needs you",
      "status": "ok | empty | not_connected",
      "notConnected": ["Ada calendar"],
      "emptyLine": "Nothing to prepare",
      "rows": [
        {
          "id": "stable key, same across rebuilds for the same thing",
          "org": "ada | dialpad | null",
          "subject": "config agent",          // the bold part, my name for the work
          "rest": " needs 4 decisions before the tickets are written", // one sentence, standalone: what, needed, why now
          "href": "board card or PR or source link, or null",
          "appHref": "optional, People rows only: the desktop-app link for href (slack://..., linear://...) when the app and, for Slack, the workspace team id are known; href stays the web link",
          "refs": [ { "label": "AGI-7561", "url": "..." } ],          // small references only
          "mine": true,
          "detail": { "summary": "text shown on click", "items": [ { "text": "...", "url": "...", "kind": "question | thread | agenda | issue | doc", "source": "optional: Schedule bullets, short label of where it came from (Card, Recap Dec 2, PR #15801, Slack, Invite)", "who": "optional: People rows", "where": "optional", "at": "optional ISO time", "quote": "optional: what they wrote, whole up to 1200 characters, newest item first" } ] },
          "sources": [ { "system": "board | github | linear | jira | calendar | slack | drive | confluence | transcripts | holding", "link": "permalink or null", "rule": "plain words: why this line is here" } ],
          "action": { "kind": "open | draft_reply | none", "label": "Open", "draft": "drafted reply text or null" },
          "person": { "name": "...", "avatar": "url or null", "where": "Slack #channel", "source": "github | slack | ...", "noReplyNeeded": false },
          "meeting": { "start": "...", "end": "...", "attendees": ["..."] }
        }
      ],
      "grid": null
    }
  ],
  "lastTwoWeeks": { "orgs": [ { "org": "ada", "label": "Ada", "days": [ { "date": "2026-11-26", "prs": 1, "tickets": 2 } ], "totalLine": "9 PRs merged, 6 tickets closed" } ] },
  "year": { "from": "2025-12-14", "to": "2026-12-16", "total": 1234, "asOf": "time of the last good read", "weeks": [ [null, null, null, 2, 0, 0, 0] ], "error": null },
  "holding": [ { "id": "...", "text": "...", "createdAt": "...", "returnsWhen": { "type": "meeting | date | effort | none", "label": "when you meet Ana Lee", "person": "name or null", "date": "date or null", "effortId": "id or null" }, "status": "holding | due | done" } ],
  "topicMap": { "...": "the merged topic map" },
  "sourceTable": [ { "source": "calendar", "org": "dialpad", "status": "connected | not_connected | error", "fetchedAt": "...", "fetched": "11 events", "errors": [] } ],
  "health": [ { "source": "slack", "label": "Slack", "state": "ok | stale | failing | off", "asOf": "time of the last good check or null", "since": "first failed attempt of the current streak, or null", "why": "scrubbed reason, or empty" } ],
  "limits": { "needs_you": 40, "needs_you_shown": 8, "people": 6, "pushing": 5, "agenda_per_meeting": 4, "noReplyNeeded": 2 }
}
```
- `year` is the past-year GitHub contribution chart of the work account, or `null` when GitHub is not connected or the chart was never read. `weeks` has 53 columns of 7 cells (Sunday first, the last column holds today). A cell is a count, or `null` for a day before the first day GitHub gave or after today. A cell's date is `from` plus 7 * column + row days. `error` is a scrubbed reason while the last read failed (then `weeks` is the last good chart, or empty), else `null`. The fetcher stores the calendar in the github envelope as `data.year` (`{ fetchedAt, total, days: [[date, count]] }`, read at most once a day) and a failed read as `data.yearError`.
- The sections array has exactly the seven entries above in that order; the input box is a page element, not a section.
- A section whose sources are all `not_connected` has `status: "not_connected"`, `notConnected` listing them, and no rows. A connected section with nothing says `status: "empty"` and `emptyLine`.
- Every row has at least one entry in `sources` with a `rule`. The rule text is how the user audits why a line exists.
- Rows never lead with an id or terminal name. `refs` holds those.
- Hard limits: needs_you 40 rows in the payload (the page shows `needs_you_shown`, 8, and folds the rest behind "Show more"), people 6, pushing 5, agenda bullets per meeting 4, at most 2 people rows with `noReplyNeeded: true`. No bot authors anywhere.
- Rebuilds are deterministic for the same inputs. Row `id` is stable (hash of the system + source id), so the page can keep a row where it is.

## 5. Holding: `~/notes/holding/holding.json`
`[ { "id": "h_<timestamp>", "text": "ask Ana about the layout", "createdAt": "...", "returnsWhen": { "type": "meeting", "person": "Ana Lee" }, "status": "holding", "doneAt": null } ]`
Other `returnsWhen`: `{ "type": "date", "date": "2026-12-12" }`, `{ "type": "effort", "effortId": "ada-config-agent", "event": "decisions answered" }`, `{ "type": "none" }`.
The file is written only by the server's input handler (atomic write: temp file then rename). Writing it is in response to the user typing in the input box, so it is the user's own click.

## 6. Server routes (added by the builder agent, in server.mjs)
- `GET /api/briefing` -> the output above, built from live state + inputs + holding + topic map. Cheap (no network).
- `GET /api/briefing/sources` -> `sourceTable`.
- `GET /api/signals/search?q=&source=&org=&kind=&since=&ref=&limit=` -> `{ query, results: [{ id, source, org, kind, person, title, snippet, url, at, seen_at, current, refs: [{ kind, value }], topics: [{ id, name, kind, parent, why }] }] }` (`topics` is the signal's filing, best first, empty when unfiled; `refs` the facts it names), full-text over every stored signal, best match first. `ref=ticket:DLT-4007` (also `pr:org/repo#12`, `branch:`, `repo:`, `person:`; repeat it, every ref must hold) narrows to signals that name that fact; with no `q` the newest come first; a bad `ref` is a 400. Read-only, same Origin gate as other reads.
- `GET /api/topics` -> `{ topics: [{ id, name, kind, parent, signals, counts: { kind: n }, rules: [{ kind, value }] }] }`: every area and project with its rules.
- `POST /api/topics/rule` `{ topic: "project:resizable", kind: "ticket", value: "DLT-4050", remove?: true }` (same Origin + X-Board-Request gate) adds or removes one rule on an existing topic, checks the whole rule set (a bad rule is a 400 with `problems`), then files every signal again in the same request -> `{ ok, topic, kind, value, changed, refiled: { signals, filed, unfiled } }`.
- `POST /api/briefing/input` `{ text }` (same Origin + X-Board-Request gate as every state-changing call) -> `{ ok, routedTo: "holding" | "effort", holdingId?, effortId? }`. A note that names an effort (topic map match) is posted as a comment on that effort's card through the existing comment path (the agent reads it); everything else goes to Holding with `returnsWhen` parsed from the text ("when I meet Ana", "on Friday", "after config agent decisions are answered", else `none`).
- `POST /api/briefing/read` `{ id, latestAt }` (same gate) -> `{ ok, id, seenAt }`. The user read a Needs-your-response row (`people` section, ids `person_<10 hex>` only). `latestAt` is the newest message time the page showed (`null`: now). The board keeps `{ id, seen }` in the table `briefing_read`; `buildBriefing({ read })` leaves a marked row out until its newest message is later than `seen`. A person row carries `latestAt` (ISO, or null) and `message` (what they wrote, whole, up to 1200 characters); a Queue row (`needs_you`) carries `count` ("4 decisions").
- Sections sent to the page: `GET /api/briefing` sends `schedule`, `needs_you` and `people`, in that order (`lib/briefing/enabled.mjs`). The builder still builds all seven and `validateBriefing` still checks all seven; set `BOARD_BRIEFING_SECTIONS` (a comma list, or `all`) to send others again. The page names `needs_you` "Queue" and `people` "Needs your response".
- Freshness (`lib/briefing/freshness.mjs`): `health` has one entry per source. `failing` means the last refresh failed (`since` is its first failed attempt, `why` the scrubbed reason; a token shape never appears); `stale` means no failure but the last check is older than the source's window; `off` means never connected. A failed GitHub, Linear or Jira fetch keeps the last good snapshot (`runAll` records the failure in `connector_runs` instead of replacing it), so rows are never dropped for an unchecked source. A `people` row carries `fresh: { source, label, state, asOf, since, why }` (the worst state and the oldest check among its sources; absent for a row with no external source); the page dims it and says so.
- `POST /api/briefing/refresh[?only=a,b][&force=1]` (same gate) -> `{ ok, started, reason?, sources, fetchers: { started, sources } }`. It answers at once and works in the background. With `force=1` it rechecks every named source (all with no `only`): the connector sources (calendar, Slack, Drive, Confluence, recaps) and the fetcher sources (GitHub, Linear, Jira); without it only stale connector sources run. Running sources show in `refreshing` of `GET /api/briefing`.
- Written summary (`lib/briefing/summary.mjs`, `writer.mjs`, `notes.mjs`): `GET /api/briefing` also carries `written` (the newest stored note: `{ hash, current, createdAt, model, headline, summary: [{ t, cites: [cardId] }], cards: { cardId: title } }`, or `null`), `writing` (`[{ kind: "summary", state: "queued" | "running" }]`, like `refreshing`) and `failed` (`{ hash, at, reason }` for the facts now, else `null`). `headline` is still the template and is what the page shows when `written` is `null`. The facts are the cards in Waiting on you (up to 8, with a handle c1, c2 ... each), card events of the last day, and the next meeting with its project; code supplies every number, name and day. The model proposes `{ headlines: [...], summary: [{ t, cites: [handle] }] }` through the scribe's model path and settings (`scribe.config.json`; `scribe.off` stops it). The server drops any cited id that is not in the `tasks` table, rejects text with a number, name or day that is not in the facts (one second try with the reason, then the template stays and `failed` is set), and stores one row per kind and input hash in `briefing_notes`. A run starts only when that hash has no stored note: on panel open (`POST /api/look` with `open`) and on a board event while the panel is open, debounced 60 s (the first note ever is not delayed), never per poll; a failed hash is not retried until the facts change or `POST /api/briefing/summary`.
- `POST /api/briefing/summary` (same gate) -> `{ ok, action }`. The failed notice's Retry: clears the failure and asks for one more run.
- `POST /api/briefing/holding/:id/done` -> marks done.
- Nothing in these routes sends to any outside system.

## 7. Topics, filing and refs (a signal's buckets and its facts)
**A ref is a fact; a topic is a bucket.** Ticket keys, PRs, branches, repos and people are facts about a signal: they go in `signal_refs` (`signal_id`, `kind` in `ticket | pr | branch | repo | person`, `value`; primary key on all three, index on `(kind, value)`), pulled from the signal's title, text, url and payload when it is ingested (a ticket key in a branch name counts; shared branches `main`, `master`, `staging`, `next`, `develop`, `development`, `head` are never refs; `UTF-8`-style look-alikes are not keys). A ref is searched and filtered by (`ref=` above, and `parseSearch(q)` in `lib/briefing/store.mjs` for a future command bar: `ticket:`, `pr:`, `branch:`, `repo:`, `person:`/`from:`, `in:` (a source, else a topic) and `since:` (a date or `7d`, `2w`, `24h`) become `filters`, the rest stays `text`). Nothing files a signal under a repo or a Jira key as a topic any more: the old `repo:` and `jira:` rows are removed by `--refile`.

**Buckets are topics at two levels.** An *area* is broad (Dialtone, Beacon, Studio, Dialpad, Dialpad Meetings, UI Kits, World Engine, Callouts, Ada Byron, Config Agent, Board, Company skills, Project skills, Dialtone MCP, Personal skills, Personal projects). A *project* is a piece of work inside one area (Dialtone lint, Data Model). Both are rows of `topics` (`id` `area:<id>` or `project:<id>`, `kind` `area` or `project`, `parent` the project's area id, null for an area; weights are never touched). A signal has any number of buckets (no cap) and may have none; a project match also gives its area. `signal_topics` (`signal_id`, `topic_id`, `score`, `why`) points at `area:`/`project:` ids only, and every row names the rule that filed it in `why`:

| why | meaning |
| --- | --- |
| `project-ref` | a ticket, PR or branch the project lists, or one of its streams' tasks, PRs or branches in the board's tables |
| `project-alias` | the project's name or an alias appears as a whole phrase (two or more words, hyphenated, snake_case or CamelCase), or as a conventional-commit scope such as `feat(beacon): ...` |
| `area-ref` | the same as `project-ref`, for a stream listed directly on an area |
| `area-repo` | the signal's repo is listed on the area |
| `area-jira` | a ticket key of a Jira (or Linear) project key listed on the area |
| `area-alias` | like `project-alias`, for an area |
| `area-via-project` | inherited: a project of this area matched (a stronger direct rule on the area wins the `why`) |

One plain word never files anything (it counts only as a commit scope), and shared branches never match. Filing is derived and best effort: a failure is logged and the ingest still succeeds.

**The rules are rows in the database, not code.** `topic_rules` (`topic_id`, `kind` in `stream | repo | jira | ticket | pr | branch | alias`, `value`; primary key on all three, index on `(kind, value)`). An area takes `stream`, `repo`, `jira`, `alias`; a project takes `stream`, `ticket`, `pr`, `branch`, `alias`. A stream is mapped by a `stream` rule (the id in the `streams` table) on its project, or on the area when it is not a project; a stream sits under one topic only. The stream importer never writes `topics` or `topic_rules`, so re-importing stream files cannot undo a mapping (`streams.area` is not used).

`briefing/topics.rules.json` is the seed and the review copy: `{ areas: [{ id, name, repos, jiraProjects, aliases, streams }], projects: [{ id, name, area, streams, tickets, prs, branches, aliases }] }`.
- `node bin/briefing-ingest.mjs --db <board.db> --seed-topics [--seed <file>]` puts it into the database: idempotent, adds what is missing, never deletes a row, never touches weights, leaves a topic's name and parent alone once a person changed them, and leaves a stream where the database already maps it. It refuses a seed that does not validate (a project whose area does not exist, a stream under two topics, a shared branch, a malformed key, PR or repo). Run `--refile` after it.
- `node bin/briefing-ingest.mjs --db <board.db> --export-topics [--out <file>] [--markdown <file>]` writes the database state back as that JSON (to stdout with no `--out`), and with `--markdown` a review table of where every stream sits. Commit the JSON to keep a correction in git.
- **To correct a filing:** `POST /api/topics/rule` (it refiles by itself), or edit the seed and run `--seed-topics` (adds only; to move or remove a rule use the route), then `node bin/briefing-ingest.mjs --db <board.db> --refile`. `--refile` clears every filing and ref and rebuilds both for every stored signal (history included) in one transaction and prints: signals, filed, unfiled, rows per area (all) and per project (top 15), refs per kind, and the old-model rows it removed.
