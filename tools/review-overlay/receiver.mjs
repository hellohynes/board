#!/usr/bin/env node
// Receiver for the review overlay: POST /send stores one review blob as a board document and tells the chief.
//   node receiver.mjs --card <card id or code> [--stream board] [--port 4190] [--to t1] [--title "<fixed title>"]
//                     [--doc <path to doc.mjs>] [--hc <hc command>]
// Binds 127.0.0.1 only. GET /overlay.js serves the script for the bookmarklet. CORS allows any origin because
// the reviewed app is on another origin; that is why the blob is validated hard and capped at 1 MB.
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
export const MAX_BODY = 1024 * 1024;

const isStr = (v, max) => typeof v === 'string' && v.length <= max;
const isNum = v => typeof v === 'number' && Number.isFinite(v);

// Returns an error string, or null when the blob has the agreed shape.
export function validateBlob(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return 'body must be a JSON object';
  if (b.version !== 1) return 'version must be 1';
  if (!isStr(b.page, 2000)) return 'page must be a string';
  const v = b.viewport;
  if (!v || !isNum(v.w) || !isNum(v.h) || !isNum(v.dpr)) return 'viewport needs numeric w, h, dpr';
  if (!isStr(b.at, 40) || Number.isNaN(Date.parse(b.at))) return 'at must be an ISO time';
  if (!Array.isArray(b.items) || b.items.length > 500) return 'items must be an array of at most 500';
  for (const [i, it] of b.items.entries()) {
    if (!it || typeof it !== 'object') return `items[${i}] must be an object`;
    if (!isStr(it.selector, 1000) || !it.selector) return `items[${i}].selector must be a string`;
    if (!isStr(it.tag, 80) || !isStr(it.text, 200) || !isStr(it.comment, 5000)) return `items[${i}] tag, text and comment must be strings`;
    if (!it.rect || !isNum(it.rect.w) || !isNum(it.rect.h)) return `items[${i}].rect needs numeric w and h`;
    if (!Array.isArray(it.changes) || it.changes.length > 60) return `items[${i}].changes must be an array`;
    for (const c of it.changes) {
      if (!c || !isStr(c.property, 60) || !isStr(c.before, 200) || !isStr(c.after, 200)) return `items[${i}].changes need string property, before, after`;
    }
  }
  return null;
}

const title = (blob, fixed) => {
  if (fixed) return fixed;
  let path = '/';
  try { path = new URL(blob.page).pathname; } catch { /* keep "/" */ }
  return `Review: ${path.replace(/[\u0000-\u001f]/g, '').slice(0, 120)}`;
};

// run(cmd, args, stdin) -> Promise<stdout>. Arguments are an array and the blob goes in on stdin, never into a shell string.
export function defaultRun(cmd, args, stdin) {
  return new Promise((resolve, reject) => {
    const child = execFile(cmd, args, { timeout: 15000, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim().slice(0, 300))); else resolve(stdout);
    });
    if (stdin != null) child.stdin.end(stdin); else child.stdin.end();
  });
}

export function createReceiver({ card, stream = 'board', to = 't1', fixedTitle = '', docScript = join(homedir(), 'notes/board/bin/doc.mjs'), hc = 'hc', run = defaultRun, overlayPath = join(HERE, 'overlay.js') } = {}) {
  if (!card || !/^[A-Za-z0-9][A-Za-z0-9_:.-]*$/.test(card)) throw new Error('--card must be a card id or short code');
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(stream)) throw new Error('--stream must be a stream id');

  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' };
  const reply = (res, code, body, type = 'application/json') => {
    res.writeHead(code, { ...cors, 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };

  async function store(blob) {
    const out = await run(process.execPath, [docScript, 'put', '--kind', 'note', '--title', title(blob, fixedTitle), '--stream', stream, '--card', card, '-'], JSON.stringify(blob, null, 2));
    const id = (/\d+/.exec(String(out)) || [])[0];
    if (!id) throw new Error('doc put printed no id');
    let notified = true;
    try { await run(hc, ['send', to, `review: document ${id}`]); } catch { notified = false; }
    return { id, notified };
  }

  return createServer(async (req, res) => {
    const path = (req.url || '').split('?')[0];
    if (req.method === 'OPTIONS') return reply(res, 204, '', 'text/plain');
    if (req.method === 'GET' && path === '/overlay.js') {
      try { return reply(res, 200, await readFile(overlayPath), 'text/javascript; charset=utf-8'); } catch { return reply(res, 500, { error: 'overlay.js missing' }); }
    }
    if (req.method !== 'POST' || path !== '/send') return reply(res, 404, { error: 'only POST /send' });
    // Read to the end even when too big (nothing past the cap is kept), so the sender gets the 413 instead of a reset.
    const chunks = []; let size = 0, tooBig = false;
    req.on('data', c => { size += c.length; if (size > MAX_BODY) tooBig = true; else chunks.push(c); });
    req.on('end', async () => {
      if (tooBig) return reply(res, 413, { error: 'body over 1 MB' });
      let blob;
      try { blob = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return reply(res, 400, { error: 'body is not JSON' }); }
      const bad = validateBlob(blob);
      if (bad) return reply(res, 400, { error: bad });
      try { reply(res, 200, { ok: true, ...(await store(blob)) }); } catch (e) { reply(res, 502, { error: `could not store: ${e.message}` }); }
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = process.argv.slice(2), opt = {};
  for (let i = 0; i < a.length; i += 2) opt[a[i].replace(/^--/, '')] = a[i + 1];
  try {
    const server = createReceiver({ card: opt.card, stream: opt.stream, to: opt.to, fixedTitle: opt.title, docScript: opt.doc, hc: opt.hc });
    const port = Number(opt.port || 4190);
    server.listen(port, '127.0.0.1', () => console.log(`review receiver on http://127.0.0.1:${port} (POST /send, GET /overlay.js), card ${opt.card}`));
  } catch (e) { console.error(e.message); process.exit(2); }
}
