// The board only talks to its own page. A request is allowed when Host is the board itself and, for anything that
// changes state, Origin is the board too and the custom header is present (a header a web page on another site
// cannot add without a CORS preflight, which the board never grants).
// BOARD_PUBLIC_URL (e.g. https://app.example.com) adds the address the page has when it is reached through a tunnel;
// authentication in front of the tunnel (Cloudflare Access) is what keeps strangers out, not this check.
export function publicOrigin() {
  const raw = process.env.BOARD_PUBLIC_URL;
  if (!raw) return null;
  try { const u = new URL(raw); return { host: u.host.toLowerCase(), origin: u.origin.toLowerCase() }; } catch { return null; }
}

export function allowedHosts(port) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const pub = publicOrigin(); if (pub) hosts.add(pub.host);
  return hosts;
}

export function checkRequest(req, port) {
  const hosts = allowedHosts(port);
  if (!hosts.has(String(req.headers.host || '').toLowerCase())) return { ok: false, reason: 'Host is not the board' };
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let ok = false;
    try { const u = new URL(String(origin)); ok = (u.protocol === 'http:' || u.protocol === 'https:') && hosts.has(u.host.toLowerCase()); } catch { ok = false; }
    if (!ok) return { ok: false, reason: 'Origin is not the board' };
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    if (origin === undefined) return { ok: false, reason: 'Origin header required' };
    if (req.headers['x-board-request'] !== '1') return { ok: false, reason: 'Missing X-Board-Request header' };
  }
  return { ok: true };
}
