#!/usr/bin/env node
// Serves the town from this checkout for review, beside the running board, at the same addresses the board uses:
//   /town/...                 the town's files
//   /api/town/effort/<id>     lib/townapi.mjs applied to the running board's GET /api/state (read only)
//   anything else             redirects to the running board (so "Open card" lands on the board page)
// It never writes and never starts a board. usage: node tools/town-serve.mjs [port=7360] [board-url=http://127.0.0.1:4177]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { townEffortResponse } from '../lib/townapi.mjs';

const TOWN = join(dirname(fileURLToPath(import.meta.url)), '..', 'town');
const port = Number(process.argv[2]) || 7360, board = (process.argv[3] || 'http://127.0.0.1:4177').replace(/\/$/, '');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm' };
const send = (res, code, body, type = 'application/json; charset=utf-8') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };

createServer(async (req, res) => {
  try {
    if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'read only' });
    const url = new URL(req.url, 'http://x'), p = url.pathname;
    if (p.startsWith('/api/town/effort/')) {
      let state; try { const r = await fetch(board + '/api/state'); if (!r.ok) throw new Error(`state ${r.status}`); state = await r.json(); } catch (e) { return send(res, 502, { ok: false, error: `the board is not reachable: ${e.message}` }); }
      const r = townEffortResponse(state, p.slice('/api/town/effort/'.length)); return send(res, r.code, r.body);
    }
    if (p === '/town') { res.writeHead(302, { location: '/town/' }); return res.end(); }
    if (p.startsWith('/town/')) {
      const rel = decodeURIComponent(p.slice('/town/'.length)) || 'index.html', abs = normalize(join(TOWN, rel));
      if (!abs.startsWith(TOWN + sep) || rel.startsWith('checks/') || rel.split('/').some(s => s.startsWith('.'))) return send(res, 404, 'not found', 'text/plain');
      return send(res, 200, await readFile(abs), MIME[extname(abs)] || 'application/octet-stream');
    }
    res.writeHead(302, { location: board + p + url.search }); res.end();
  } catch (e) { send(res, e.code === 'ENOENT' ? 404 : 500, e.code === 'ENOENT' ? 'not found' : String(e.message), 'text/plain'); }
}).listen(port, '127.0.0.1', () => console.log(`town on http://127.0.0.1:${port}/town/ (board ${board})`));
