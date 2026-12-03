# Rollback: serve the old plain-HTML page on 4177 again

Archived 2026-12-03 when the Vue app in `next/` became the only board. Nothing was deleted.

What is here:
- `app/`: the old page (`src/`, `vendor/` fonts, tokens and Dialtone CSS, `build.mjs`, `tools/`).
- `server.mjs.old`, `package.json.old`: the server and scripts that built and served `app/` (the current `server.mjs` serves `next/dist` instead).
- `stylelint.config.mjs`, `test/` (`e2e.mjs`, `clock`, `drafts`, `progress`, `links` tests): the old page's lint config and tests. `links.test.mjs` here is the original; the copy in `../test/` keeps only its `contentKey` tests.

One step (run from a terminal):

```sh
cd ~/notes/board && \
cp server.mjs _archive-old-page/server.mjs.vue && cp package.json _archive-old-page/package.json.vue && \
cp _archive-old-page/server.mjs.old server.mjs && cp _archive-old-page/package.json.old package.json && \
mv _archive-old-page/app app && mv _archive-old-page/stylelint.config.mjs . && \
cp _archive-old-page/test/*.mjs test/ && \
hc kill $(hc ls | node -e 'const t=JSON.parse(require("fs").readFileSync(0,"utf8")).terminals.find(x=>x.name==="board-server");console.log(t?t.address:"")') ; \
hc run --bg --outlive-parent --keep --name board-server --cwd ~/notes/board /Users/hynes/.local/share/fnm/aliases/default/bin/node server.mjs
```

(If `hc kill` finds no board-server terminal it prints an error: harmless. Run `hc rm <address>` on the old one afterwards.)

The old server builds `app/` on start and serves it at `/`. The API, `bin/` scripts and data files are unchanged, so cards, answers and events carry over. Saved drafts, layout and theme are in the browser's localStorage for the 4177 origin and are shared by both pages.

To go back to the Vue page afterwards: `cp _archive-old-page/server.mjs.vue server.mjs && cp _archive-old-page/package.json.vue package.json && mv app _archive-old-page/app && mv stylelint.config.mjs _archive-old-page/ && cd next && npm run build`, then restart the server the same way. (`cp _archive-old-page/test/*.mjs test/` also copied `clock`, `drafts`, `progress` and `e2e` into `test/`; delete those four from `test/` and restore `links.test.mjs` from git history or the backup if you want the Vue-era `test/` back. They are harmless to leave: `npm test` runs them against the old page files.)
