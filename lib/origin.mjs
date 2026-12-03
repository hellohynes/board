// The board only talks to its own page. A request is allowed when Host is the board itself and, for anything that
// changes state, Origin is the board too and the custom header is present (a header a web page on another site
// cannot add without a CORS preflight, which the board never grants).
export function allowedHosts(port) { return new Set([`127.0.0.1:${port}`, `localhost:${port}`]); }

export function checkRequest(req, port) {
  const hosts = allowedHosts(port);
  if (!hosts.has(String(req.headers.host || '').toLowerCase())) return { ok: false, reason: 'Host is not the board' };
  const origin = req.headers.origin;
  if (origin !== undefined) {
    const m = /^http:\/\/([^/]+)$/i.exec(String(origin));
    if (!m || !hosts.has(m[1].toLowerCase())) return { ok: false, reason: 'Origin is not the board' };
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (origin === undefined) return { ok: false, reason: 'Origin header required' };
    if (req.headers['x-board-request'] !== '1') return { ok: false, reason: 'Missing X-Board-Request header' };
  }
  return { ok: true };
}
