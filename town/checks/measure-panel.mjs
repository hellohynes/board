#!/usr/bin/env node
// Measures the town panel with boxes, in a hidden headless Chrome: placement, overlap with the scene controls, type size and the header band, at 1440 and 2560 wide.
// It clicks the real building with a real pointer event, so it checks the whole path: click, fetch, panel.
// usage: node town/checks/measure-panel.mjs [town-url=http://127.0.0.1:7360/town/region.html]
// One hidden Chrome at a time, a hard timeout, killed by pid at the end. It opens no window.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_ = process.argv[2] || 'http://127.0.0.1:7360/town/region.html';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dir = mkdtempSync(join(tmpdir(), 'town-measure-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--hide-scrollbars', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const kill = () => { try { chrome.kill('SIGKILL'); } catch (e) { /* gone */ } try { rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ } };
const hard = setTimeout(() => { console.error('timeout: killing chrome'); kill(); process.exit(2); }, 150000);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const wsUrl = await new Promise((res, rej) => { let buf = ''; chrome.stderr.on('data', d => { buf += d; const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf); if (m) res(m[1]); }); chrome.on('exit', () => rej(new Error('chrome exited'))); });
const port = new globalThis.URL(wsUrl).port;
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = targets.find(t => t.type === 'page');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pending = new Map();
ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(new Error(m.error.message)) : res(m.result); } });
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const until = async (expr, what, ms = 60000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await ev(`!!(${expr})`)) return; await sleep(250); } throw new Error('timed out waiting for ' + what); };

const results = []; let failed = 0;
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); if (!ok) failed++; };
const rect = `(s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; })`;
const overlap = (a, b) => a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;

try {
  for (const [W, H] of [[1440, 900], [2560, 1440]]) {
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: URL_ });
    await until('window.townReview && window.townReview.ready', 'the town to build');
    // go to the region that holds the real building and click it with a real pointer event
    const region = await ev(`(() => { const e = townReview.S.snap.efforts.find(x => x.id === 'tl-board'); const top = e.parentId ? townReview.S.snap.efforts.find(x => x.id === e.parentId) : e; return top.region; })()`);
    await ev(`document.querySelector('[data-region="${region}"]')?.click()`);
    await until(`townReview.S.regionId === '${region}' && townReview.S.built`, 'the region to build');
    await sleep(800);
    const at = await ev(`(() => { const p = townReview.S.built.picks.find(x => (x.efforts || []).includes('tl-board')); if (!p) return null;
      const V = townReview.cam.camera.position.constructor; let sx = 0, sy = 0, n = 0;
      for (const i of [0, 3]) for (const j of [1, 4]) for (const k of [2, 5]) { const v = new V(p.box[i], p.box[j], p.box[k]).project(townReview.cam.camera); sx += (v.x + 1) * innerWidth / 2; sy += (1 - v.y) * innerHeight / 2; n++; }
      return { x: sx / n, y: sy / n, hit: !!townReview.pickAt(sx / n, sy / n) }; })()`);
    check(`${W}: the board building is on screen and pickable`, at && at.hit && at.x > 0 && at.x < W && at.y > 0 && at.y < H, JSON.stringify(at));
    if (!at) continue;
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
    await until(`document.querySelector('#panel [data-source="live"]')`, 'the live panel');
    const m = await ev(`(() => { const R = ${rect}; const px = s => parseFloat(getComputedStyle(document.querySelector(s)).fontSize);
      const head = document.querySelector('#panel .head'), band = document.querySelector('#panel .hb');
      return { panel: R('#panel'), sheet: R('#panel .sheet'), head: R('#panel .head'), body: R('#panel .body'), band: R('#panel .hb'), title: R('#panel .title'), regions: R('#regions'), inset: R('#inset'), bar: R('.bar'), state: R('#state'),
        tier: band && /hb--(\\d)/.exec(band.className)?.[1], count: +document.querySelector('#panel [data-count]').dataset.count, tasks: document.querySelectorAll('#panel .task').length,
        initials: band && band.querySelector('svg text')?.textContent, code: document.querySelector('#panel .code')?.textContent,
        font: { root: px('#panel'), title: px('#panel .title'), meta: px('#panel .meta'), task: px('#panel .task__title'), taskMeta: px('#panel .task__meta') },
        headOverflowX: head.scrollWidth - head.clientWidth, bodyOverflowX: document.querySelector('#panel .body').scrollWidth - document.querySelector('#panel .body').clientWidth,
        fonts: { slab: getComputedStyle(document.querySelector('#panel .title')).fontFamily.slice(0, 30) }, iw: innerWidth, ih: innerHeight }; })()`);
    if (process.env.SHOT_DIR) writeFileSync(join(process.env.SHOT_DIR, `panel-${W}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); // for the agent's own look only
    const p = m.panel;
    check(`${W}: panel is 24px from the top and right`, Math.abs(p.t - 24) < 1 && Math.abs(W - p.r - 24) < 1, `top ${p.t.toFixed(1)}, right gap ${(W - p.r).toFixed(1)}`);
    check(`${W}: panel bottom stops above the map inset with a gap`, p.b <= m.inset.t - 8, `panel bottom ${p.b.toFixed(1)}, inset top ${m.inset.t.toFixed(1)}`);
    check(`${W}: panel does not overlap the region buttons, the map inset or the bottom bar`, !overlap(p, m.regions) && !overlap(p, m.inset) && !overlap(p, m.bar), `panel ${Math.round(p.l)}-${Math.round(p.r)} x ${Math.round(p.t)}-${Math.round(p.b)}; regions right edge ${Math.round(m.regions.r)}; bar right edge ${Math.round(m.bar.r)}`);
    check(`${W}: panel width is between 22rem and 34rem of its own type`, p.w >= 22 * m.font.root && p.w <= 34 * m.font.root + 1, `${p.w.toFixed(0)}px at ${m.font.root}px type`);
    check(`${W}: panel stays inside the window`, p.l >= 0 && p.r <= W && p.t >= 0 && p.b <= m.ih, '');
    check(`${W}: header band is inside the header and the header inside the sheet`, m.band && m.band.l >= m.head.l - 1 && m.band.r <= m.head.r + 1 && m.head.l >= m.sheet.l && m.head.r <= m.sheet.r, JSON.stringify({ band: [m.band?.l, m.band?.r], head: [m.head.l, m.head.r] }));
    check(`${W}: nothing in the header or body spills sideways`, m.headOverflowX <= 0 && m.bodyOverflowX <= 0, `head ${m.headOverflowX}, body ${m.bodyOverflowX}`);
    check(`${W}: title is inside the band`, m.title && m.band && m.title.l >= m.band.l - 1 && m.title.r <= m.band.r + 1 && m.title.t >= m.band.t - 1 && m.title.b <= m.band.b + 1, JSON.stringify(m.title));
    const want = [1, 3, 6, 12].filter(t => m.count >= t).length;
    check(`${W}: tier ${m.tier} is the tier for ${m.count} tasks (expected ${want}), initials ${m.initials}, code ${m.code}`, +m.tier === want && m.initials === 'B' && /^C-/.test(m.code), '');
    check(`${W}: type is at least 15px in the title, meta, task rows`, Math.min(m.font.title, m.font.meta, m.font.task, m.font.taskMeta) >= 15, JSON.stringify(m.font));
    check(`${W}: the Done group is folded and the other groups list their tasks`, m.tasks > 0 && m.tasks < m.count, `${m.tasks} of ${m.count} rows shown`);
    results.push({ name: `${W}: boxes`, ok: true, detail: JSON.stringify({ panel: m.panel, body: m.body, regions: m.regions, inset: m.inset, bar: m.bar, font: m.font }) });

    // the fallback: the endpoint fails, the panel says so and shows sample facts
    await ev(`townReview.panel.close()`);
    await ev(`window.__fetch = window.fetch; window.fetch = () => Promise.reject(new Error('offline'))`);
    for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', clickCount: 1 });
    await until(`document.querySelector('#panel [data-note="fallback"]')`, 'the fallback note');
    const fb = await ev(`({ note: document.querySelector('#panel [data-note="fallback"]').textContent, facts: document.querySelectorAll('#panel [data-fact]').length, live: !!document.querySelector('#panel [data-source="live"]') })`);
    check(`${W}: unreachable endpoint falls back to sample facts with a plain note`, /Could not reach the board/.test(fb.note) && fb.facts > 0 && !fb.live, fb.note);
    await ev(`window.fetch = window.__fetch`);
  }
} catch (e) { check('run', false, e.stack || e.message); }
finally { clearTimeout(hard); try { ws.close(); } catch (e) { /* closed */ } kill(); }

for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  ' + r.detail : ''}`);
console.log(`\n${results.filter(r => r.ok).length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
