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
- `signals` has one row per element of a `data` array: `kind` is the array's name (`reviewThreads`, `events`, `items`...), `source_id` the element's own `id`/`key`/url or a hash, `person`/`title`/`text`/`url`/`at` pulled out of it generically, `payload` the element unchanged, `ord` its place in the array. `signals_fts` (FTS5) indexes title, text and person; `signal_topics` (`signal_id`, `topic_id`, `score`, `why`) files a signal under at most two topics, and only on a fact: the effort (`stream:<id>`) whose topic map holds the signal's PR, a ticket key in its title or text, or its branch, or whose name or alias appears as a whole phrase of two or more words, or whose component scope a PR title names (`why` is `ticket`, `pr`, `branch`, `alias` or `title-scope`); plus `repo:<org/repo>` for a GitHub signal's own repo and `jira:<KEY>` for a Jira ticket's own project, when that topic exists. Words shared with a topic never file a signal, so a signal that names nothing is unfiled and has no rows. The topic map is the one in section 3, rebuilt from the store (streams, tasks, PRs, branch ledger) plus the overrides file beside it. Filing is derived and best effort: a failure is logged and the ingest still succeeds. `node bin/briefing-ingest.mjs --db <board.db> --refile` clears every filing and files every stored signal again in one transaction. This is separate from the Now panel's `classify()`, which is unchanged.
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
  "generatedAt": "...", "tz": "America/New_York", "version": 1,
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
          "refs": [ { "label": "AGI-7561", "url": "..." } ],          // small references only
          "mine": true,
          "detail": { "summary": "text shown on click", "items": [ { "text": "...", "url": "...", "kind": "question | thread | agenda | issue | doc" } ] },
          "sources": [ { "system": "board | github | linear | jira | calendar | slack | drive | confluence | transcripts | holding", "link": "permalink or null", "rule": "plain words: why this line is here" } ],
          "action": { "kind": "open | draft_reply | none", "label": "Open", "draft": "drafted reply text or null" },
          "person": { "name": "...", "avatar": "url or null", "where": "Slack #channel", "noReplyNeeded": false },
          "meeting": { "start": "...", "end": "...", "attendees": ["..."] }
        }
      ],
      "grid": null
    }
  ],
  "lastTwoWeeks": { "orgs": [ { "org": "ada", "label": "Ada", "days": [ { "date": "2026-11-26", "prs": 1, "tickets": 2 } ], "totalLine": "9 PRs merged, 6 tickets closed" } ] },
  "holding": [ { "id": "...", "text": "...", "createdAt": "...", "returnsWhen": { "type": "meeting | date | effort | none", "label": "when you meet Ana Lee", "person": "name or null", "date": "date or null", "effortId": "id or null" }, "status": "holding | due | done" } ],
  "topicMap": { "...": "the merged topic map" },
  "sourceTable": [ { "source": "calendar", "org": "dialpad", "status": "connected | not_connected | error", "fetchedAt": "...", "fetched": "11 events", "errors": [] } ],
  "limits": { "needs_you": 5, "people": 6, "pushing": 5, "agenda_per_meeting": 4, "noReplyNeeded": 2 }
}
```
- The sections array has exactly the seven entries above in that order; the input box is a page element, not a section.
- A section whose sources are all `not_connected` has `status: "not_connected"`, `notConnected` listing them, and no rows. A connected section with nothing says `status: "empty"` and `emptyLine`.
- Every row has at least one entry in `sources` with a `rule`. The rule text is how the user audits why a line exists.
- Rows never lead with an id or terminal name. `refs` holds those.
- Hard limits: needs_you 5, people 6, pushing 5, agenda bullets per meeting 4, at most 2 people rows with `noReplyNeeded: true`. No bot authors anywhere.
- Rebuilds are deterministic for the same inputs. Row `id` is stable (hash of the system + source id), so the page can keep a row where it is.

## 5. Holding: `~/notes/holding/holding.json`
`[ { "id": "h_<timestamp>", "text": "ask Ana about the layout", "createdAt": "...", "returnsWhen": { "type": "meeting", "person": "Ana Lee" }, "status": "holding", "doneAt": null } ]`
Other `returnsWhen`: `{ "type": "date", "date": "2026-12-12" }`, `{ "type": "effort", "effortId": "ada-config-agent", "event": "decisions answered" }`, `{ "type": "none" }`.
The file is written only by the server's input handler (atomic write: temp file then rename). Writing it is in response to the user typing in the input box, so it is the user's own click.

## 6. Server routes (added by the builder agent, in server.mjs)
- `GET /api/briefing` -> the output above, built from live state + inputs + holding + topic map. Cheap (no network).
- `GET /api/briefing/sources` -> `sourceTable`.
- `GET /api/signals/search?q=&source=&org=&kind=&since=&limit=` -> `{ query, results: [{ id, source, org, kind, person, title, snippet, url, at, seen_at, current, topics: [{ id, name, why }] }] }` (`topics` is the signal's filing, best first, empty when unfiled), full-text over every stored signal, best match first. Read-only, same Origin gate as other reads.
- `POST /api/briefing/input` `{ text }` (same Origin + X-Board-Request gate as every state-changing call) -> `{ ok, routedTo: "holding" | "effort", holdingId?, effortId? }`. A note that names an effort (topic map match) is posted as a comment on that effort's card through the existing comment path (the agent reads it); everything else goes to Holding with `returnsWhen` parsed from the text ("when I meet Ana", "on Friday", "after config agent decisions are answered", else `none`).
- `POST /api/briefing/holding/:id/done` -> marks done.
- Nothing in these routes sends to any outside system.
