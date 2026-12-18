# Review overlay

Click any element in the real running app, see and change its spacing and alignment, comment, and **Send** the list to the board. It edits only inline styles on the open page (Reset undoes them), never code.

1. **Start the receiver:** `node tools/review-overlay/receiver.mjs --card <card id or code>` (port 4190, 127.0.0.1 only).
2. **Switch it on** in the app tab, any one of: paste `overlay.js` in the DevTools console or save it as a DevTools Snippet; or make a bookmark whose URL is `javascript:(()=>{var s=document.createElement('script');s.src='http://127.0.0.1:4190/overlay.js?'+Date.now();document.documentElement.appendChild(s)})()`; or add `<script src="http://127.0.0.1:4190/overlay.js"></script>` to a dev page.
3. **Pick and send:** hold Option (or tap `I`), click an element, change numbers or alignment, write a comment, press **Send** in the panel header. Arrow keys move the selection (up parent, down first child, left and right siblings); Esc leaves pick mode, Esc again closes the panel.
4. **If the page blocks the request** (its `connect-src`), the panel copies the JSON to the clipboard and downloads `review-<time>.json` instead, and says so. A page whose `script-src` blocks the bookmarklet still takes the console or Snippet route.

The receiver stores the blob as a board note on the card (`doc.mjs put --kind note`) and messages the chief (`hc send t1 'review: document <id>'`). Options: `--stream`, `--port`, `--to`, `--title`, `--doc`, `--hc`. Test: `node --test tools/review-overlay/test/receiver.test.mjs`.
