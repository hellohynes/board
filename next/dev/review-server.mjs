// A review copy of the board page: serves next/dist and answers the API from saved files, so nothing reaches the live board.
//   node dev/review-server.mjs <state.json> <organize.json> [port=7350]
// Reads come from the files. Writes are accepted and kept in memory only (the Done auto-archive setting round-trips); every other write answers ok and changes nothing.
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const [stateFile, organizeFile, portArg] = process.argv.slice(2);
if (!stateFile || !organizeFile) { console.error('usage: node dev/review-server.mjs <state.json> <organize.json> [port]'); process.exit(2); }
const port = Number(portArg) || 7350;
const dist = join(fileURLToPath(new URL('..', import.meta.url)), 'dist');
const state = readFileSync(stateFile, 'utf8'), organize = readFileSync(organizeFile, 'utf8');
const rules = { ok: true, settings: { archive_on_merge: true, stream_line_on_archive: true, cleanup_after_archive: true, inbox_hook: true, doneArchive: '24h', dryRun: false } };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png' };
const json = (res, body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };

createServer((req, res) => {
  const url = new URL(req.url, 'http://x'), path = url.pathname;
  if (path.startsWith('/api/')) {
    if (req.method === 'GET') {
      if (path === '/api/state') return json(res, state);
      if (path === '/api/organize') return json(res, organize);
      if (path === '/api/rules/settings') return json(res, rules);
      if (path === '/api/events') { res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' }); res.write(`event: state\ndata: ${state}\n\n`); const t = setInterval(() => res.write(': keep-alive\n\n'), 20000); req.on('close', () => clearInterval(t)); return undefined; }
      if (path === '/api/ops' || path === '/api/documents') return json(res, { ok: true, ops: [], documents: [], docs: [] }); // the drawer's History and Documents lists: empty in the review copy
      return json(res, { ok: false, error: 'not in the review copy' }, 404);
    }
    let body = ''; req.on('data', d => { body += d; });
    req.on('end', () => {
      if (path === '/api/rules/settings') { try { Object.assign(rules.settings, JSON.parse(body || '{}')); } catch { /* ignore */ } return json(res, rules); }
      return json(res, { ok: true, reviewCopy: true });
    });
    return undefined;
  }
  let file = normalize(join(dist, path === '/' ? 'index.html' : path));
  if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}).listen(port, '127.0.0.1', () => console.log(`review copy on http://127.0.0.1:${port}`));
