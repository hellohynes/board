#!/usr/bin/env node
// Browser check for the Denver page (town/frontier.html#layout=denver, and /town/ once it is the Denver page), at 1440 and 2560 wide,
// in one hidden headless Chrome. Measured, never judged from a picture:
//   every building stands inside its district's block, no two footprints overlap, nothing leaves the map;
//   a click on each building opens the panel for it, and the panel stays inside the window; a click on empty ground closes it;
//   no console errors or exceptions.
// By default it serves town/ and a stub board API itself on a random port (needs the art cache: themes/town/tools/sync-pack.mjs).
// usage: node town/checks/denver-page.mjs [--url http://127.0.0.1:7360/town/frontier.html#layout=denver] [--shot <png>]
//   --url   check a page that is already served (a review server) instead of the stub; --shot writes a picture for your own look, not for review.
// One hidden Chrome at a time, a hard timeout, killed by pid at the end. It opens no window.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOWN = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const argv = process.argv.slice(2), opt = n => { const i = argv.indexOf(n); return i < 0 ? null : argv[i + 1]; };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.glb': 'model/gltf-binary', '.jpg': 'image/jpeg' };

// The stub board: six areas that reach every step of the rule, a parent with a sub-effort, a closed effort that shipped, and one with no area.
const eff = (id, o = {}) => ({ id, title: id, code: null, area: 'a', areaName: 'Area A', state: 'active', mergedPrs: 0, tasks: 2, parentId: null, createdAt: '2026-11-01T00:00:00Z', ...o });
const EFFORTS = [
  eff('sky-1', { area: 'sky', areaName: 'Sky', title: 'Sky one', code: 'C-SKY1', mergedPrs: 50, createdAt: '2026-10-01T00:00:00Z' }), eff('sky-2', { area: 'sky', areaName: 'Sky', title: 'Sky two', code: 'C-SKY2', mergedPrs: 35, createdAt: '2026-10-02T00:00:00Z' }),
  eff('tow-1', { area: 'tow', areaName: 'Tower', title: 'Tower one', code: 'C-TOW1', mergedPrs: 25, createdAt: '2026-10-03T00:00:00Z' }), eff('tow-2', { area: 'tow', areaName: 'Tower', title: 'Tower two', code: 'C-TOW2', mergedPrs: 16, createdAt: '2026-10-04T00:00:00Z' }),
  eff('brk-1', { area: 'brk', areaName: 'Brick', title: 'Brick one', code: 'C-BRK1', mergedPrs: 21, createdAt: '2026-10-05T00:00:00Z' }), eff('brk-2', { area: 'brk', areaName: 'Brick', title: 'Brick two', code: 'C-BRK2', mergedPrs: 6, createdAt: '2026-10-06T00:00:00Z' }),
  eff('shp-1', { area: 'shp', areaName: 'Shops', title: 'Shop one', code: 'C-SHP1', mergedPrs: 6, createdAt: '2026-10-07T00:00:00Z' }), eff('shp-2', { area: 'shp', areaName: 'Shops', title: 'Shop two', code: 'C-SHP2', mergedPrs: 1, createdAt: '2026-10-08T00:00:00Z' }),
  eff('hse-1', { area: 'hse', areaName: 'Houses', title: 'House one', code: 'C-HSE1', mergedPrs: 2, createdAt: '2026-10-09T00:00:00Z' }), eff('hse-2', { area: 'hse', areaName: 'Houses', title: 'House parent', code: 'C-HSE2', mergedPrs: 1, createdAt: '2026-10-10T00:00:00Z' }),
  eff('hse-kid', { area: 'hse', areaName: 'Houses', title: 'House sub-effort', code: 'C-HSE3', mergedPrs: 1, parentId: 'hse-2', state: 'paused' }), eff('hse-done', { area: 'hse', areaName: 'Houses', title: 'Closed and shipped', code: 'C-HSE4', state: 'closed', mergedPrs: 3, createdAt: '2026-10-11T00:00:00Z' }),
  eff('loose-1', { area: null, areaName: null, title: 'No area yet', code: 'C-LOS1', createdAt: '2026-11-20T00:00:00Z' }),
];
let failEfforts = false;
const effortBody = id => { const e = EFFORTS.find(x => x.id === id); return e ? { ok: true, effort: { id, title: e.title, area: e.area, state: 'open', code: e.code, since: e.createdAt }, tasks: [{ id: `${id}-t1`, title: `A task of ${e.title}`, stage: 'In Progress', label: 'In Progress', since: e.createdAt }] } : null; };
const server = createServer(async (req, res) => {
  const send = (code, body, type = 'application/json; charset=utf-8') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
  const p = new globalThis.URL(req.url, 'http://x').pathname;
  if (p === '/api/town/efforts') return failEfforts ? send(502, { ok: false }) : send(200, { ok: true, efforts: EFFORTS });
  if (p.startsWith('/api/town/effort/')) { const b = effortBody(decodeURIComponent(p.slice('/api/town/effort/'.length))); return b ? send(200, b) : send(404, { ok: false }); }
  if (!p.startsWith('/town/')) return send(404, 'not found', 'text/plain');
  const abs = normalize(join(TOWN, decodeURIComponent(p.slice('/town/'.length))));
  if (!abs.startsWith(TOWN + sep)) return send(404, 'not found', 'text/plain');
  try { send(200, await readFile(abs), MIME[extname(abs)] || 'application/octet-stream'); } catch (e) { send(404, 'not found', 'text/plain'); }
});
if (!opt('--url')) await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = opt('--url') || `http://127.0.0.1:${server.address().port}/town/frontier.html#layout=denver`;

const dir = mkdtempSync(join(tmpdir(), 'town-denver-page-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--hide-scrollbars', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const cleanup = () => { try { chrome.kill('SIGKILL'); } catch (e) { /* gone */ } try { server.close(); } catch (e) { /* closed */ } try { rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ } };
const hard = setTimeout(() => { console.error('timeout: killing chrome'); cleanup(); process.exit(2); }, 420000);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const wsUrl = await new Promise((res, rej) => { let buf = ''; chrome.stderr.on('data', d => { buf += d; const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf); if (m) res(m[1]); }); chrome.on('exit', () => rej(new Error('chrome exited'))); });
const targets = await (await fetch(`http://127.0.0.1:${new globalThis.URL(wsUrl).port}/json/list`)).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map(), problems = [];
ws.addEventListener('message', ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') problems.push({ kind: 'exception', text: m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text });
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push({ kind: 'console', text: m.params.args.map(a => a.value ?? a.description).join(' ') });
  else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push({ kind: 'log', text: m.params.entry.text + ' ' + (m.params.entry.url || '') });
});
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const until = async (expr, what, ms = 90000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(`!!(${expr})`)) return; await sleep(150); } throw new Error('timed out waiting for ' + what); };
const clickAt = async (x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }); };

const results = []; let failed = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) failed++; };
const panelBox = `(() => { const e = document.querySelector('#panel'); if (!e || e.hidden) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: Math.round(r.width), h: Math.round(r.height), vw: innerWidth, vh: innerHeight }; })()`;
const inside = b => b && b.l >= 0 && b.t >= 0 && b.r <= b.vw && b.b <= b.vh && b.w > 200 && b.h > 100;

// ---- plain geometry on the placement the page returns
const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const inConvex = (p, poly) => { const s = poly.map((q, i) => cross(q, poly[(i + 1) % poly.length], p)); return s.every(v => v >= -1e-6) || s.every(v => v <= 1e-6); };
const axes = poly => poly.map((q, i) => { const r = poly[(i + 1) % poly.length]; return [-(r[1] - q[1]), r[0] - q[0]]; });
const overlap = (A, B) => { for (const ax of [...axes(A), ...axes(B)]) { const pr = poly => poly.map(p => p[0] * ax[0] + p[1] * ax[1]), a = pr(A), b = pr(B); if (Math.max(...a) <= Math.min(...b) + 1e-6 || Math.max(...b) <= Math.min(...a) + 1e-6) return false; } return true; };

try {
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  for (const [W, H] of [[1440, 900], [2560, 1440]]) {
    problems.length = 0;
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: 'about:blank' });
    await send('Page.navigate', { url: BASE });
    await until('window.townReview && window.townReview.ready && townReview.denver', 'the Denver page');
    const g = await ev(`(() => { const d = townReview.denver; return { source: d.town.source, note: d.town.note, site: townReview.layout && null, districts: d.placed.districts.map(x => ({ area: x.area, bank: x.bank, poly: x.slot.poly, key: x.slot.key })), buildings: d.placed.buildings.map(b => ({ id: b.id, name: b.name, step: b.step, slotKey: b.slotKey, poly: b.footprint.poly, shared: b.shared, effortIds: b.effortIds })), unplaced: d.placed.unplaced, overflow: d.town.overflow, nSlots: d.layout.slots.length, civic: d.layout.civic }; })()`);
    const slot = new Map(g.districts.map(d => [d.key, d]));
    const outside = g.buildings.filter(b => !b.poly.every(p => inConvex(p, slot.get(b.slotKey).poly)));
    check(`${W}: every building stands inside its district's block (${g.buildings.length} buildings, ${g.districts.length} districts)`, g.buildings.length > 0 && outside.length === 0, JSON.stringify(outside.map(b => b.id)));
    let overlaps = 0; for (let i = 0; i < g.buildings.length; i++) for (let j = i + 1; j < g.buildings.length; j++) if (overlap(g.buildings[i].poly, g.buildings[j].poly)) overlaps++;
    check(`${W}: no two buildings overlap`, overlaps === 0, `${overlaps} overlapping pairs`);
    const off = g.buildings.filter(b => b.poly.some(p => p[0] < -168 || p[0] > 168 || p[1] < -186 || p[1] > 186));
    check(`${W}: nothing leaves the map`, off.length === 0, JSON.stringify(off.map(b => b.id)));
    check(`${W}: every Area got a block (unplaced ${g.unplaced.length}, efforts past the 12 lots ${g.overflow.length})`, g.unplaced.length === 0 && g.overflow.length === 0, JSON.stringify([g.unplaced, g.overflow]));
    const note = await ev(`(() => { const e = document.getElementById('state'); return e.hidden ? null : e.textContent; })()`);
    check(`${W}: live data (${g.source}) shows no note`, g.source === 'live' && note === null, JSON.stringify({ source: g.source, note }));
    if (opt('--shot') && W === 1440) { const shot = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(opt('--shot'), Buffer.from(shot.data, 'base64')); }

    // click each building where it stands on screen: the page picks it, the panel opens for it and stays inside the window
    let pickMiss = [], panelMiss = [], outBox = [], hidden = [];
    for (const b of g.buildings) {
      await ev(`(() => { const d = townReview.denver, b = d.placed.buildings.find(x => x.id === ${JSON.stringify(b.id)}), m = d.draw.boxes.get(b.id); townReview.cam.setZoom(1); townReview.cam.centerOn(b.footprint.center[0], b.footprint.center[1], 0); return true; })()`);
      await sleep(60);
      // a point on the building that is on screen and that the page picks as this building (a neighbor in front can hide some of its walls)
      let turned = 0, pt = null;
      for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        await ev(`townReview.cam.setYaw(${yaw})`); await sleep(40);
        pt = await ev(`(() => {
        const d = townReview.denver, b = d.placed.buildings.find(x => x.id === ${JSON.stringify(b.id)}), m = d.draw.boxes.get(b.id), f = b.footprint, r = f.rot, u = [Math.cos(r), Math.sin(r)], v = [-Math.sin(r), Math.cos(r)];
        const y0 = m.position.y - m.geometry.parameters.height / 2;
        for (const h of [1.5, b.height / 2, b.height - 1]) for (const [a, c] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
          const x = f.center[0] + u[0] * a * f.size[0] / 3 + v[0] * c * f.size[1] / 3, z = f.center[1] + u[1] * a * f.size[0] / 3 + v[1] * c * f.size[1] / 3, p = townReview.screenOf(x, y0 + h, z);
          if (p.x < 12 || p.y < 12 || p.x > innerWidth - 12 || p.y > innerHeight - 12) continue;
          if (townReview.pickDenver(p.x, p.y)?.id === b.id) return { ...p, hit: b.id };
        }
        return { x: 0, y: 0, hit: null };
      })()`);
        if (pt.hit === b.id) break; turned++;
      }
      if (turned) hidden.push(`${b.id} (turned ${turned})`);
      if (pt.hit !== b.id) { pickMiss.push(`${b.id} ${await ev(`(() => { const f = townReview.cam.focus, m = townReview.denver.draw.boxes.get(${JSON.stringify(b.id)}), p = townReview.screenOf(m.position.x, m.position.y, m.position.z); return JSON.stringify({ focus: [f.x, f.z], at: [m.position.x, m.position.z], screen: [Math.round(p.x), Math.round(p.y)], step: ${JSON.stringify(b.step)} }); })()`)}`); await ev(`townReview.denver.panel.close()`); continue; }
      await clickAt(pt.x, pt.y);
      try {
        await until(`document.querySelector('#panel') && !document.querySelector('#panel').hidden && (document.querySelector('#panel [data-shared]') ? document.querySelector('#panel').dataset.effortId === ${JSON.stringify(b.id)} : document.querySelector('#panel').dataset.effortId === ${JSON.stringify(b.effortIds[0])}) && !document.querySelector('#panel [data-note="loading"]')`, `panel for ${b.id}`, 8000);
      } catch (e) { panelMiss.push(`${b.id} ${await ev(`JSON.stringify({ hidden: document.querySelector('#panel').hidden, id: document.querySelector('#panel').dataset.effortId, note: document.querySelector('#panel [data-note]')?.dataset.note })`)} click ${Math.round(pt.x)},${Math.round(pt.y)}`); }
      if (!inside(await ev(panelBox))) outBox.push(b.id);
      await ev(`townReview.denver.panel.close(); townReview.cam.resetNorth()`);
    }
    console.log(`  ${W}: buildings hidden from the default view that a turn of the view reaches: ${hidden.length ? hidden.join(', ') : 'none'}`);
    check(`${W}: a click finds each building on screen (turning the view if a neighbor hides it)`, pickMiss.length === 0, JSON.stringify(pickMiss));
    check(`${W}: a click opens the panel for it (single: its effort, shared: the list)`, panelMiss.length === 0, JSON.stringify(panelMiss));
    check(`${W}: the panel stays inside the window every time`, outBox.length === 0, JSON.stringify(outBox));
    // empty ground closes the panel
    const first = g.buildings[0];
    await ev(`(() => { const d = townReview.denver; townReview.cam.setZoom(1); townReview.cam.centerOn(${first.poly[0][0]}, ${first.poly[0][1]}, 0); return true; })()`); await sleep(60);
    const pt0 = await ev(`(() => { const d = townReview.denver, m = d.draw.boxes.get(${JSON.stringify(first.id)}), p = townReview.screenOf(m.position.x, m.position.y - m.geometry.parameters.height / 2 + 1.5, m.position.z); return p; })()`);
    await clickAt(pt0.x, pt0.y); await until(`!document.querySelector('#panel').hidden`, 'panel open', 8000);
    // a screen point with no building under it, clear of the panel's side of the window
    const empty = await ev(`(() => { for (let y = 120; y < innerHeight - 80; y += 40) for (let x = 40; x < innerWidth - 520; x += 40) if (!townReview.pickDenver(x, y)) return { x, y }; return null; })()`);
    await clickAt(empty.x, empty.y); await sleep(150);
    check(`${W}: a click on empty ground closes the panel`, await ev(`document.querySelector('#panel').hidden`), '');
    // a 404 or 502 on a per-effort lookup or the favicon is the panel's own fallback path (it says so in a note), not a page error
    const bad = problems.filter(p => !(p.kind === 'log' && (/\/api\/town\/effort\/|favicon/.test(p.text) || /404/.test(p.text))));
    check(`${W}: no console errors or exceptions`, bad.length === 0, JSON.stringify(bad));
  }
  // the efforts endpoint fails: the page says so in a plain note and draws the sample's buildings (stub mode only: it needs to fail the endpoint)
  if (!opt('--url')) {
    problems.length = 0; failEfforts = true;
    await send('Page.navigate', { url: 'about:blank' }); await send('Page.navigate', { url: BASE });
    await until('window.townReview && window.townReview.ready && townReview.denver', 'the Denver page on sample data');
    const down = await ev(`(() => { const e = document.getElementById('state'); return { note: e.hidden ? null : e.textContent, source: townReview.denver.town.source, n: townReview.denver.placed.buildings.length, drawn: townReview.denver.draw.boxes.size }; })()`);
    check('endpoint failure: a plain note, and the sample data is drawn', /^Could not read the board's efforts \(.+\)\. Showing sample data instead\.$/.test(down.note || '') && down.source === 'sample' && down.n > 10 && down.n === down.drawn, JSON.stringify(down));
    check('endpoint failure: no exceptions', problems.filter(p => p.kind === 'exception').length === 0, JSON.stringify(problems));
  }
} catch (e) { check('the check ran to the end', false, e.stack || e.message); }

clearTimeout(hard); cleanup();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : '\n      ' + r.detail}`);
console.log(`${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
