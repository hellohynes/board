# Board

A local heads-up board for work in flight across many agent sessions. One page shows what each agent needs from you, what is building, what is in review, and lets you answer, comment, or start a new effort without hunting through terminals.

![The board](docs/board.png)

It is a single-user tool that runs on your machine: a plain Node server (`server.mjs` + `lib/`) and a Vue 3 + Dialtone page in `next/`. It listens on `127.0.0.1` only.

## What it does

- **Columns for the state of work:** Responding, Building, Waiting on you, Blocked, With chief, In review, Needs changes, Ready to merge, Parked, Done. An effort that asked in several rounds is one card; its older rounds are on its History.
- **Cards that build themselves** from what your agents report: open decision folders, stream files (ingested into the database), the event ledger, PRs, Jira tickets and live terminals. The database is the source; `board.json`, `cards/`, `inbox/`, `replies.json`, `archive.json` and `events.jsonl` are read-only copies written from it.
- **A drawer to act on a card:** answer a decision form, leave a comment, attach files, archive it, or retry a failed send.
- **Rules that move cards:** a merged PR archives its card by itself, then the worktree is removed through the guard (a refusal brings the card back to Needs you), and a `Done` line is added to the stream summary. No rule archives a card because time passed: a card leaves when its PR merges, when a newer round replaces it, or when you or an agent archive it. Switches are in Settings; see `SPEC.md` (Rules).
- **Messages between agents:** `send_message` stores the message; the receiver gets it when its turn ends (a Claude Code Stop hook, `bin/hook-install.mjs`) or with `check_inbox`, and, only while Herdr is running, an idle terminal gets a one-line `hc` nudge after 20 seconds. Nothing but that count is typed. Delivery is two steps (the hook offers, its next call confirms), so a lost reply never loses a message, and a message unread for 30 minutes behind a dead holder becomes a card.
- **Delivery to the chief of staff:** a send is typed as one line into the right terminal (Dialpad chief or Ada chief) with a `reply-on-board` command, and the chief's reply lands back on the card.
- **Efforts:** each stream is an effort with one id (the stream's id); cards belong to an effort, and a sub-effort nests one level. A card no effort holds is on the Unassigned list: accept a suggested effort, archive a likely-done card, or assign or archive the rest, in batches. Only a card's own stream (or you) stores a link; a ticket, PR or folder only suggests one. `node bin/efforts-backfill.mjs [--alias <alias>=<canonical>]...` shows what the first placement would do (a dry run); `--apply` first backs up `board.db` to `backups/board-<UTC timestamp>.db`, then writes, and a second run changes nothing.
- **New effort:** a composer that starts a new card for the chief, in stream Other, without leaving the page.
- **Live updates** over SSE, drafts that survive a reload, an archive, a Streams table and a freshness indicator for GitHub, Jira and agent state.

## Run it locally

Requirements: Node 24 or newer, npm, and a macOS or Linux machine. Agent delivery additionally needs herdr's `hc` command; the page itself runs without it.

```sh
git clone https://github.com/hellohynes/board.git
cd board
npm install
npm --prefix next install
npm run build
npm start
```

Open http://127.0.0.1:4177.

On first run the board folder needs a `board.json`. The smallest one that works:

```json
{ "version": 1, "streams": [], "cards": [] }
```

By default the server reads decision pages from `~/notes/sessions` and stream files from `~/notes/memory/streams`, and takes each into the database when its content changes (the files stay as the `remember` script writes them). Point it elsewhere with the environment variables below; with none of those folders the board still runs, it just has nothing to show.

| Variable | Default | What it does |
| --- | --- | --- |
| `BOARD_PORT` | `4177` | Port to listen on (127.0.0.1 only). |
| `BOARD_DIR` | the repo folder | Where `board.json`, `cards/`, `inbox/`, `replies.json` live. |
| `BOARD_SESSIONS` | `~/notes/sessions` | Where decision folders are scanned. |
| `BOARD_STREAMS` | `~/notes/memory/streams` | Where stream markdown files are ingested from. |
| `BOARD_CHIEF` | `t1` | `hc` address that seeds the Dialpad chief of staff role the first time the store is opened. After that the agent registry decides (see Agents and roles). |
| `BOARD_ADA_CHIEF` | `t19b` | The same for the Ada chief of staff. |
| `HC_BIN` | `hc` | The herdr CLI used for delivery and terminal state. |
| `BOARD_PUBLIC_URL` | unset | The https address the page has behind a tunnel (see `docs/PHONE-ACCESS.md`); it joins the Host and Origin allowlist. |
| `BOARD_NO_DERIVE` | unset | Skip `gh`, `jira` and `hc` calls (tests). |
| `BOARD_RULES_DRY_RUN` | unset | `1`: the rules (archive on merge, cleanup, stream line) only log what they would do. |
| `BOARD_REMEMBER_BIN` | `~/notes/memory/bin/remember` | The memory script the stream line is written through. |
| `BOARD_WORKTREES` | `~/.board/worktrees` | The worktree folder for agents the board starts (`<root>/<repo>/<branch>`); it overrides the Settings field. Merge cleanup looks there and in `~/.herdr/worktrees`. |
| `CLAUDE_BIN` | `claude` | The claude command for agents the board starts; it overrides the Settings field. |

The page is built into `next/dist`; the server serves it. It rebuilds on start when `next/src` is newer than `next/dist` (`BOARD_NO_BUILD=1` skips that).

## The Now briefing and its inputs

The Now page (`GET /api/briefing`, contract in `briefing/CONTRACT.md`) is built from the board's state plus one input envelope per outside source (GitHub, Linear, Jira, calendar, Slack, transcripts, Drive, Confluence). The inputs live in `board.db` (tables `sources`, `signals`, `signals_fts`, `signal_topics`), so they can be searched as well as built into the briefing. `signal_topics` files a signal under any number of areas and projects (two-level topics, with `why` naming the rule), `signal_refs` records the tickets, PRs, branches, repos and people it names (facts to filter by, never buckets), and a signal that names nothing is unfiled. The rules are rows of `topic_rules` in the database, seeded from `briefing/topics.rules.json`: `--seed-topics` loads it, `--export-topics` writes it back, `POST /api/topics/rule` corrects one rule and refiles, and `node bin/briefing-ingest.mjs --db board.db --refile` files every stored signal again (contract section 7).

- **Fetch:** the running server refreshes GitHub, Linear and Jira every 15 minutes into the store (`node bin/briefing-fetch.mjs --db board.db` does the same by hand; `--out <dir>` writes envelope files instead).
- **Connectors:** agents that read the other sources write an envelope file to `briefing-inputs/<source>.json`, then run `node bin/briefing-ingest.mjs` (default store `board.db`, default files `briefing-inputs/*.json`). A malformed envelope is refused with the reason and left in place; an ingested file moves to `briefing-inputs/ingested/`.
- **Snapshots:** an envelope replaces what the briefing sees for its source, but older items stay in `signals` as history (`current: false` in search).
- **Search:** `GET /api/signals/search?q=tooltip&source=github` (add `ref=ticket:DLT-4007`, `pr:`, `branch:`, `repo:` or `person:` to filter by a fact), the MCP tool `board_signals`, or SQL over `signals` with `board_query`.
- **Build by hand:** `node bin/briefing-build.mjs --state http://127.0.0.1:4177 --db board.db --out <dir>`.

## Development

```sh
npm test      # server and lib tests, then next/ tests
npm run lint  # ESLint with the Dialtone plugin on next/
npm run dev   # Vite on 127.0.0.1:4178, hot reload, proxies /api to 4177
```

### The SQLite store

The board's data lives in one SQLite database (Node's own `node:sqlite`, FTS5), `board.db`. It is the only source of truth; the files beside it are read-only copies and a hand edit to one is not picked up. `import` fills a new store from the files once; `adopt` moves an existing store to this model and is safe to run again:

```sh
node bin/db.mjs import                 # one time, into a new store: board.json, cards, decisions, streams, events, inbox, replies, archive
node bin/db.mjs adopt                  # an existing store: envelope, decision folders, every copy checked
node bin/db.mjs mirrors status         # on|off|status|flush: the read-only file copies
node bin/db.mjs put-card --file card.json  # store a hand card (board.json follows)
node bin/db.mjs memory-import          # the shared memory notes (~/notes/memory): a changed note supersedes the old row
node bin/db.mjs branches-import --file branches.json  # the branch ledger snapshot: upsert by repo+branch, one branch_stage event per change
node bin/db.mjs query "SELECT stage_id, COUNT(*) n FROM tasks GROUP BY 1"
node bin/db.mjs search "sidebar"
node bin/db.mjs stats
```

`--db` picks the file (default `board.db` in the board folder); `query` and `search` open it read-only. Stages carry a `kind` (waiting, review, done…) so automation can target them while names and order stay editable.

The branch ledger's generator is not in this repo yet, so a branches import is a snapshot: re-importing the same file updates the rows in place and never duplicates them.

### Agents and roles

A card points at a role, never at a terminal. Roles are `chief:dialpad`, `chief:ada` and `lead:<stream id>`; each has at most one active holder, an agent registered at an `hc` terminal address. When the board types a send it resolves the role to its holder and checks the terminal is live: a lead with no live holder goes to its chief, and with nobody live the send is saved with status `held` (not failed) and goes out, oldest first, when a holder registers or the terminal is live again.

A chief of staff that starts, restarts or is handed off registers itself (latest claim wins, the earlier holder is kept as history):

```sh
node bin/board-register.mjs --role chief:dialpad --address t1 [--name "Dialpad chief"] [--url http://127.0.0.1:4177]
```

or the MCP tool `board_register`, or `POST /api/agents/register {role, address, name?, session?}`. `POST /api/agents/release {role|address}`, `POST /api/agents/reassign {from, to}` (from a role or an address) and `GET /api/agents` do the rest. The tables are `agents` (the holders) and a `role` column on `inbox`.

### Worker status on a card

A card's drawer (and an effort's) shows one row per worker linked to it: name, state, how long, a one-line note, and the card's newest event under them. The board owns the model and no terminal program is assumed. Any tool writes the same fields:

```sh
node bin/agent-status.mjs --card <card id or short code> --agent <name> --state working|idle|waiting|done [--note "one line"]
```

or the MCP tool `board_agent_status`. It upserts by agent name and counts as a sign of life; call it again on each change. `waiting` means waiting on the user. Stale is never stored: the page shows a worker as stale when nothing has been written for 10 minutes (a finished worker is never stale), and the server stops sending a row after a day. The rows live in `agent_status`, apart from the role registry.

`bin/adapters/herdr-sync.mjs` is an optional adapter for Herdr: it reads `hc ls --json` and writes the same fields for terminals it can match to a card (the card whose terminal it is, else the effort whose worktree it works in, else the effort it leads). Nothing in the server, store or page uses it. Any other terminal tool can do the same with `agent-status.mjs`.

### Agent messages and the Stop hook

`send_message` only stores a message. The receiver gets it at the end of its next turn through a Claude Code Stop hook that asks the board `POST /api/hooks/stop`, or by calling `check_inbox`. A Stop hook only runs when a turn ends, so it cannot wake an idle agent: a board-started agent is resumed instead, and if a message is still unread after 20 seconds and Herdr says the terminal is live, the board types one line with `hc`, `inbox: N unread, run check_inbox`, never the message. The setting `inbox_hook` (Settings, Rules) turns the endpoint off without touching any settings file.

Install the hook into a Claude settings file, after looking at the diff:

```sh
node bin/hook-install.mjs --dry --settings ~/.claude/settings.json     # prints the diff, writes nothing
node bin/hook-install.mjs --settings ~/.claude/settings.json           # backs up to settings.json.bak-board-<time>, adds one Stop entry
node bin/hook-install.mjs --remove --settings ~/.claude/settings.json  # rollback: removes only that entry
```

The entry is a `curl` with a 2 second limit that always exits 0, so a stopped board never blocks a turn. The port is `BOARD_PORT` (default 4177). See the Agent contract section of `SPEC.md`.

### Agents the board starts

`spawn_agent` starts a headless `claude -p` worker as a detached process in a worktree, watches it, and tells the spawner when it ends. Send it a message with `send_message to=run:<id>`: a running worker gets it at its next turn end, and a finished one is woken by resuming its session. The login comes from the repo's git remote (AdaSupport is the Ada login, any other org the Dialpad login); with no remote, or a repo and ticket that disagree, the board raises a decision instead of guessing. Workers run only in the worktree folder, folders you list under Settings, or your Herdr worktrees while any are left, never your home folder or a folder above it. A worker that needs a permission your settings rules do not give it stops, and a card on its effort shows the exact command; the board never changes your Claude settings. Interactive leads and chiefs stay in Herdr. Settings has the folders, limits (4 at once, 90 minutes each), `PATH` and the claude command; the full rules are in `SPEC.md` (Spawn and wake).

### MCP server

`node bin/mcp.mjs` speaks MCP over stdio so agents can use the board directly. List tools answer with one line per item and a total count (cheap for an agent to read); detail and SQL tools answer with JSON.

| Tool | What it does |
| --- | --- |
| `board_streams` | Streams with status, next line and task count |
| `board_tasks` | Tasks filtered by stream, stage, owner or archived |
| `board_task` | One task in full: PRs, decisions, replies, recent events |
| `board_search` | FTS5 over task titles and the event log |
| `board_events` | The event log by task, stream, kind or date |
| `board_query` | One read-only SQL query |
| `memory_search` | Preferences and learnings, superseded ones kept |
| `memory_context` | A small map of memory areas plus recent items |
| `board_event` | Older name of `post_update`: report a fact (appends `events.jsonl` and the store) |
| `board_reply` | Reply on a card (`board.json` comments or `replies.json`) |
| `start_effort` | First call of a session: create or join an effort, register the role (`chief:dialpad`, `chief:ada`, `lead:<effort>`, `worker`), store the worktree link |
| `finish` | Last call: record the outcome (`shipped`, `discarded`, `handoff`), check the worktree is clean and pushed, remove it through the guard |
| `send_message` | Store a message for a role or a terminal address; replaces `hc send` between agents (delivered at the receiver's turn end, or by `check_inbox`, or after 20 s unread by a one-line nudge) |
| `check_inbox` | Read and mark read the messages addressed to your role or address |
| `submit_proposal` | Put an accept, change or stop decision for the user on the board |
| `request_review` | Attach a PR that needs review to the effort's card |
| `post_update` | New name of `board_event`; with `effort`, `title`, `verdict` and `body` it posts a report card on the effort |
| `raise_decision` | New name of `board_ask`; asks the user something in one call: no `card` creates a decision card, `card` opens a new round (CLI: `bin/ask-new.mjs`) |
| `search_history` | New name of `board_search` |
| `spawn_agent` | Start a headless worker (profile `worker`, `worker-light` or `worker-review`) on an effort, from a repo and branch or a worktree; a chief or the effort's lead only |
| `archive_effort`, `archive_item` | Archive done work; a registered chief of staff only (role and address must match its registration), with a reason; `approved_by` records the user's word for something not done yet. Shown in the Archived view as archived by chief; the user can Undo or Restore |
| `board_runs` | The runs the board started, or one in full |
| `stop_agent` | Stop a run the board started |
| `board_calls` | The call log: every MCP and script call, by tool and time |
| `board_register` | Older name: registers a role only; held messages for it go out |
| `board_agents` | The registered agents: role, terminal, live or not, who it reports to, messages held |
| `memory_write` | Save a preference, learning, decision or fact |
| `memory_supersede` | Correct a memory: the old row is closed, never deleted |

The board's own skills (`skills/*/SKILL.md`: board-use, board-memory, board-streams, board-triage) are served over MCP with the Skills extension when the client supports it.

Register it with any MCP client. For Claude Code:

```sh
claude mcp add board -- node /path/to/board/bin/mcp.mjs
```

Or with a JSON config:

```json
{ "mcpServers": { "board": { "command": "node", "args": ["/path/to/board/bin/mcp.mjs", "--db", "/path/to/board/board.db"] } } }
```

`npm run dev` is for editing the page only; it is not a second board. `main` is the trunk: keep branches short-lived, squash into `main`, and keep the tests and lint green before pushing. Runtime data is git-ignored (see `.gitignore`), so a checkout is the app, not your board.

If the agent-board MCP did not load, a worker cannot call `post_update`. It writes its report as a markdown file to `report-inbox/<effort id>/<name>.md` in the board folder instead, and the board's 1-minute sweep posts it as a report on that effort and moves it to `done/`. The verdict is `partial` (Needs you) unless the first line is exactly `MCP not loaded`, which makes it a `fail` titled `Setup failure: <name>`; the worker's final output starts with the same line. A board-spawned run whose final result starts with `MCP not loaded` also ends as a `fail` report titled `Setup failure`.

## The exact behavior

`SPEC.md` is the detailed spec: columns and status rules, cards, drafts, header, drawer, routing, safety. `DOMAIN.md` explains the words (stream, effort, task, stage, event, memory) for agents and people. `board.schema.json` describes the data files, `openapi.yaml` the board's HTTP API, and `next/DATA-FLOW.md` the payload contract.
