# Working in this folder

Read `SPEC.md` first for the exact behavior: it is the spec for the board (columns, cards, drafts, header, drawer, routing, safety). `README.md` covers setup and the product view. `next/DATA-FLOW.md` covers the payload contract.

- **Run:** `npm start` (server on 4177); `npm run dev` is the Vite dev server on 4178 for editing the page only, never a second board. `npm run build` writes `next/dist`, which the server serves.
- **Check:** `npm test` (root then `next/`), `npm run lint`.
- **Data is the contract:** `board.json`, `cards/*.json`, `replies.json`, `archive.json` and the `inbox/` payloads are read by other agents and the decision-surface skill. Extend backward-compatibly; never hand-edit `live.json`.
- **Scribe:** `bin/scribe.mjs` writes card text; `scribe.off` stops every model call. Only slug card ids can have a `cards/` file.
- **Safety:** the server listens on 127.0.0.1 only; state-changing calls need the board's Origin and `X-Board-Request` header.
- **No agent attribution** in commits, PRs or comments. Do not merge PRs.

- **The board server runs under launchd** (`com.hynes.board-server`, KeepAlive, log at `~/Library/Logs/board-server.log`). Only the board's owning agent or launchd restarts it (`launchctl kickstart -k gui/$(id -u)/com.hynes.board-server`); other agents must not start, stop or restart it, and nobody runs a second copy on 4177. Tests start their own servers on port 0.
- **Agents register; cards point at roles.** Roles are `chief:dialpad`, `chief:ada` and `lead:<stream id>`. The board sends a card's answers and comments to whoever holds the card's role and is live (a lead with no live holder goes to its chief; with nobody live the send is saved as `held` and goes out when a holder registers). `BOARD_CHIEF` and `BOARD_ADA_CHIEF` only seed the registry the first time. **A chief of staff that starts, restarts or takes over (cos-handoff) must register:** `board_register role=chief:<dialpad|ada> address=<its terminal>` over MCP, or `node ~/notes/board/bin/board-register.mjs --role chief:<dialpad|ada> --address <its terminal>`. A lead does the same with `lead:<stream id>`. No card or stream is edited by hand. See `lib/agents.mjs`.
- **Worktrees are removed only through the guard:** all worktree removal, by any agent, goes through `node ~/notes/board/bin/remove-worktree.mjs <path>`. Never run `git worktree remove` (with or without `--force`), `git worktree prune` on a live worktree, or `rm -rf` on a worktree directory. A refusal means commit and push, or ask the user; never work around it. There is no force option.
