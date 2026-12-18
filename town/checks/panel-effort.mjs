#!/usr/bin/env node
// Browser check for the panel opened by effort id (Denver town, stage 1a), at 1440 and 2560 wide, in one hidden headless Chrome:
//   a single-effort building opens the panel with that effort's real tasks; a shared building lists each effort with its code and a link;
//   the panel stays inside the window; no console errors; and when the efforts endpoint fails the page says so and uses the sample data.
// It serves town/ and a stub board API itself on a random port, so it needs no board and no review server.
// usage: node town/checks/panel-effort.mjs     One hidden Chrome at a time, a hard timeout, killed by pid at the end. It opens no window.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const TOWN = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };

// The stub board: three efforts in one area (a parent with a sub-effort, and one alone), plus a closed effort that shipped.
const eff = (id, o = {}) => ({ id, title: id, code: null, area: 'a', areaName: 'Area A', state: 'active', mergedPrs: 0, tasks: 0, parentId: null, createdAt: '2026-12-01T00:00:00Z', ...o });
const EFFORTS = [
  eff('solo-one', { title: 'Solo effort', code: 'C-SOLO', mergedPrs: 6, tasks: 3, createdAt: '2026-11-01T00:00:00Z' }),
  eff('parent-one', { title: 'Parent effort', code: 'C-PAR1', mergedPrs: 2, tasks: 1, createdAt: '2026-11-02T00:00:00Z' }),
  eff('kid-one', { title: 'Sub effort', code: 'C-KID1', mergedPrs: 1, tasks: 1, parentId: 'parent-one', state: 'paused' }),
  eff('shipped-one', { title: 'Closed and shipped', code: 'C-SHIP', state: 'closed', mergedPrs: 21, createdAt: '2026-11-03T00:00:00Z' }),
  eff('closed-empty', { title: 'Closed, nothing shipped', code: 'C-NONE', state: 'closed' }),
];
const TASKS = { 'solo-one': [['t1', 'Build the thing', 'In Progress'], ['t2', 'Review the thing', 'Review'], ['t3', 'Shipped earlier', 'Done']] };
const UNANSWERED = new Set(['shipped-one']);      // listed, but the per-effort endpoint has no answer for it
const effortBody = id => { const e = EFFORTS.find(x => x.id === id); if (!e || UNANSWERED.has(id)) return null; return { ok: true, effort: { id, title: e.title, area: 'a', state: 'open', code: e.code, since: '2026-12-02T00:00:00Z' }, tasks: (TASKS[id] || []).map(([tid, title, stage]) => ({ id: tid, title, stage, label: stage, since: '2026-12-10T00:00:00Z' })) }; };

let failEfforts = false;
const server = createServer(async (req, res) => {
  const send = (code, body, type = 'application/json; charset=utf-8') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
  const p = new globalThis.URL(req.url, 'http://x').pathname;
  if (p === '/api/town/efforts') return failEfforts ? send(502, { ok: false }) : send(200, { ok: true, efforts: EFFORTS });
  if (p.startsWith('/api/town/effort/')) { const b = effortBody(decodeURIComponent(p.slice('/api/town/effort/'.length))); return b ? send(200, b) : send(404, { ok: false, error: 'no such effort' }); }
  if (!p.startsWith('/town/')) return send(404, 'not found', 'text/plain');
  const abs = normalize(join(TOWN, decodeURIComponent(p.slice('/town/'.length))));
  if (!abs.startsWith(TOWN + sep)) return send(404, 'not found', 'text/plain');
  try { send(200, await readFile(abs), MIME[extname(abs)] || 'application/octet-stream'); } catch (e) { send(404, 'not found', 'text/plain'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/town/checks/panel-harness.html`;

const dir = mkdtempSync(join(tmpdir(), 'town-panel-effort-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--hide-scrollbars', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const cleanup = () => { try { chrome.kill('SIGKILL'); } catch (e) { /* gone */ } try { server.close(); } catch (e) { /* closed */ } try { rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ } };
const hard = setTimeout(() => { console.error('timeout: killing chrome'); cleanup(); process.exit(2); }, 90000);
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
const until = async (expr, what, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(`!!(${expr})`)) return; await sleep(100); } throw new Error('timed out waiting for ' + what); };
const click = async sel => { const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`); if (!r) throw new Error('no element ' + sel); for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }); };

const results = []; let failed = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) failed++; };
const box = `(() => { const e = document.querySelector('#panel'); if (!e || e.hidden) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: Math.round(r.width), h: Math.round(r.height), vw: innerWidth, vh: innerHeight }; })()`;
const inside = b => b && b.l >= 0 && b.t >= 0 && b.r <= b.vw && b.b <= b.vh && b.w > 200 && b.h > 100;
const text = sel => ev(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? null`);

try {
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable');
  for (const [W, H] of [[1440, 900], [2560, 1440]]) {
    problems.length = 0; failEfforts = false;
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: BASE });
    await until('window.harness && window.harness.ready', 'the page');
    const names = await ev(`[...document.querySelectorAll('#buildings button')].map(b => b.dataset.building)`);
    check(`${W}: live data, no note; closed and shipped has a building, closed and empty has none`, (await text('#state')).startsWith('Live from the board') && names.includes('shipped-one') && !names.includes('closed-empty') && names.includes('parent-one') && !names.includes('kid-one'), JSON.stringify(names));

    await click('[data-building="solo-one"]');
    await until(`document.querySelector('#panel')?.dataset.effortId === 'solo-one' && document.querySelector('#panel [data-source="live"]')`, 'the real tasks');
    const solo = await ev(`({ tasks: [...document.querySelectorAll('#panel li.task')].map(l => l.textContent.trim()), count: document.querySelector('#panel .intro')?.dataset.count, code: document.querySelector('#panel .code')?.textContent, link: document.querySelector('#panel a.open-card')?.getAttribute('href') })`);
    check(`${W}: a single building opens that effort's real tasks, code and card link`, solo.count === '3' && solo.tasks.length === 2 && /Build the thing/.test(solo.tasks[0]) && /Review the thing/.test(solo.tasks[1]) && solo.code === 'C-SOLO' && solo.link === '/#card=solo-one', JSON.stringify(solo));
    const b1 = await ev(box); check(`${W}: the panel stays inside the window`, inside(b1), JSON.stringify(b1));
    await click('#panel .close'); await until(`document.querySelector('#panel').hidden`, 'close');

    await click('[data-building="parent-one"]');
    await until(`document.querySelector('#panel [data-shared]')`, 'the shared list');
    const shared = await ev(`[...document.querySelectorAll('#panel li[data-effort]')].map(l => ({ id: l.dataset.effort, code: l.querySelector('.code')?.textContent, href: l.querySelector('a.open-card')?.getAttribute('href'), sub: l.querySelector('.task__title').textContent.includes('\\u21b3') }))`);
    check(`${W}: a shared building lists each effort with its code and a link`, shared.length === 2 && shared[0].id === 'parent-one' && shared[0].code === 'C-PAR1' && shared[0].href === '/#card=parent-one' && shared[1].id === 'kid-one' && shared[1].code === 'C-KID1' && shared[1].href === '/#card=kid-one' && shared[1].sub && !shared[0].sub, JSON.stringify(shared));
    const b2 = await ev(box); check(`${W}: the shared panel stays inside the window`, inside(b2), JSON.stringify(b2));
    await click('#panel .close'); await until(`document.querySelector('#panel').hidden`, 'close');

    // an effort the board no longer answers for: the panel says so and shows the facts from the list
    await click('[data-building="shipped-one"]');
    await until(`document.querySelector('#panel [data-note="fallback"]')`, 'the fallback note');
    const fb = await ev(`({ note: document.querySelector('#panel [data-note]').textContent, facts: [...document.querySelectorAll('#panel [data-fact]')].map(f => f.textContent) })`);
    check(`${W}: when the effort fetch fails the panel says so and shows the list facts`, /^Could not reach the board \(.+\)\. Showing the facts from the effort list instead\.$/.test(fb.note) && fb.facts.some(f => /Merged PRs21/.test(f)), JSON.stringify(fb));
    await click('#panel .close');
    // the 404 for that effort is the only network error expected
    const bad = problems.filter(p => !(p.kind === 'log' && /404/.test(p.text)));
    check(`${W}: no console errors or exceptions`, bad.length === 0, JSON.stringify(bad));
  }
  // the efforts endpoint fails: a plain note, and the sample data draws instead
  problems.length = 0; failEfforts = true;
  await send('Page.navigate', { url: BASE });
  await until('window.harness && window.harness.ready', 'the page');
  const down = await ev(`({ note: document.getElementById('state').textContent, source: harness.town.source, n: harness.town.buildings.length })`);
  check('endpoint failure: the page says so in a plain note and falls back to the sample', /^Could not read the board's efforts \(.+\)\. Showing sample data instead\.$/.test(down.note) && down.source === 'sample' && down.n > 10, JSON.stringify(down));
  check('endpoint failure: no exceptions', problems.filter(p => p.kind === 'exception').length === 0, JSON.stringify(problems));
} catch (e) { check('the check ran to the end', false, e.message); }

clearTimeout(hard); cleanup();
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : '\n      ' + r.detail}`);
console.log(`${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
