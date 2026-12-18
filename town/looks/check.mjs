#!/usr/bin/env node
// Headless checks for the looks page: panel boxes, backdrop clicks, Esc + focus, console errors, and contrast
// measured on rendered pixels (text is hidden, the page is screenshotted, and every text block's rectangle is sampled).
// usage: node check.mjs [url] [WxH ...]      needs Chrome; one headless process, hard timeout, killed by pid. No window opens.
// env: CHECK_TMP = folder for the throwaway Chrome profile and screenshots (default: the OS temp dir)
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const URL_ = process.argv[2]?.startsWith('http') ? process.argv[2] : 'http://127.0.0.1:7340/parchment-looks.html';
const SIZES = process.argv.slice(2).filter(a => /^\d+x\d+$/.test(a)); if (!SIZES.length) SIZES.push('1440x900', '2560x1440');
const TMP = process.env.CHECK_TMP || tmpdir(); mkdirSync(TMP, { recursive: true });
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function launch(timeoutMs = 240000, port = 9344) {
  const proc = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(TMP, 'prof-'))}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--force-color-profile=srgb', 'about:blank'], { stdio: 'ignore' });
  const kill = () => { try { process.kill(proc.pid, 'SIGKILL'); } catch {} };
  const timer = setTimeout(() => { console.error('HARD TIMEOUT'); kill(); process.exit(2); }, timeoutMs);
  process.on('exit', kill);
  let ver; for (let i = 0; i < 60 && !ver; i++) { try { ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await sleep(250); } }
  if (!ver) { kill(); throw new Error('chrome did not start'); }
  const ws = new WebSocket(ver.webSocketDebuggerUrl); await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map(), events = []; let sid;
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { const { res, rej } = pending.get(d.id); pending.delete(d.id); d.error ? rej(new Error(JSON.stringify(d.error))) : res(d.result); } else if (d.method && d.sessionId === sid) events.push(d); };
  const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  sid = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  const call = (m, p) => send(m, p, sid);
  await call('Page.enable'); await call('Runtime.enable'); await call('Log.enable');
  const ev = async expr => { const r = await call('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  return {
    call, ev, events, pid: proc.pid, close: () => { clearTimeout(timer); kill(); },
    view: (w, h) => call('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }),
    goto: async url => { await call('Page.navigate', { url }); await sleep(1500); },
    shot: async (file, clip) => { const r = await call('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) }); if (file) writeFileSync(file, Buffer.from(r.data, 'base64')); return r.data; },
    mouse: async (x, y) => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }); },
    key: async (k, code, vk) => { for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: k, code: code || k, windowsVirtualKeyCode: vk }); },
  };
}

/* page-side helpers: collect text rectangles, hide text, analyze a screenshot */
const PAGE = `(() => {
const ROLES = [['.title','Effort title'],['.cap','Caption (small caps)'],['.fold, .h','Section heading'],['.badge','Status stamp'],['.pr','PR chip'],['.send','Wax-seal Send'],['.btn','Button'],['.iconbtn','Icon button'],['.linkbtn','Link button'],['.code, kbd','Code chip or key'],['.rec','Recommended tag'],['.q legend','Question title'],['.opt','Option label'],['label','Field label'],['.cmt__who, .cmt__meta','Comment byline'],['.cmt','Comment body'],['.workers','Worker line'],['.event','Last event line'],['.hist .when','History time'],['.hist','History text'],['.row__col','Task stage label'],['.row__open','Task title'],['.intro','Intro text'],['.dec .ctx','Decision summary'],['.meta','Meta line'],['.empty','Empty-state text'],['.muted, .small','Muted text'],['.hb-tag','Tagline'],['svg text','Monogram letters (large display)']];
const roleOf = el => { for (let e = el; e && e.id !== 'ov'; e = e.parentElement) for (const [sel, name] of ROLES) if (e.matches(sel)) return name; return 'Body text'; };
const hex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
window.__groups = {};
{ const f = document.createElement('style'); f.id = '__flat'; f.textContent = '#ov .badge { transform: none !important }'; document.head.appendChild(f); } /* stamps are measured unrotated so their boxes are exact */
window.__hide = on => { let s = document.getElementById('__hide'); if (!on) { s && s.remove(); return; } if (!s) { s = document.createElement('style'); s.id = '__hide'; s.textContent = '#ov .sheet svg text { fill: transparent !important } #ov .sheet * { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; caret-color: transparent !important } #ov ::placeholder { color: transparent !important; -webkit-text-fill-color: transparent !important; opacity: 1 !important }'; document.head.appendChild(s); } };
window.__collect = () => {
  const body = document.getElementById('body'), br = body ? body.getBoundingClientRect() : null, items = [];
  const covered = (el, r) => [r.left + 2, r.left + r.width / 2, r.right - 2].some(x => [r.top + 3, r.top + r.height / 2, r.bottom - 3].some(y => { const hit = document.elementFromPoint(x, y); return !hit || !(el.contains(hit) || hit.contains(el)); }));
  const push = (el, rects, color, cls, txt) => { const fs = parseFloat(getComputedStyle(el).fontSize); for (const r of rects) { if (r.width < 2 || r.height < 2) continue; if (covered(el, r)) continue; if (br && body.contains(el)) { const ih = Math.min(r.bottom, br.bottom) - Math.max(r.top, br.top); if (ih < r.height - 0.5) continue; } items.push({ x: r.left, y: r.top, w: r.width, h: r.height, color, role: cls, fs, need: el.closest('svg') ? 3 : 4.5, txt, st: body ? body.scrollTop : 0 }); } };
  const tw = document.createTreeWalker(document.getElementById('ov'), NodeFilter.SHOW_TEXT);
  for (let n; (n = tw.nextNode());) { if (!n.nodeValue.trim()) continue; const el = n.parentElement; if (!el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') continue; const rg = document.createRange(); rg.selectNodeContents(n); push(el, [...rg.getClientRects()], getComputedStyle(el).color, roleOf(el), n.nodeValue.trim().slice(0, 28)); }
  for (const t of document.querySelectorAll('#ov textarea')) { const ph = getComputedStyle(t, '::placeholder').color; if (t.getClientRects().length && !t.value) { const r = t.getBoundingClientRect(); push(t, [{ left: r.left + 12, top: r.top + 8, right: r.right - 12, bottom: r.top + 8 + 22, width: r.width - 24, height: 22 }], ph, 'Placeholder text', 'placeholder'); } }
  window.__items = items; return items.length;
};
window.__analyze = async (b64, ox, oy, w, h) => {
  const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
  const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0);
  const W = img.width, H = img.height, d = cx.getImageData(0, 0, W, H).data;
  const lin = v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); };
  const lumRGB = (r, g, b) => .2126 * lin(r) + .7152 * lin(g) + .0722 * lin(b);
  const parse = c => c.match(/[\\d.]+/g).slice(0, 3).map(Number);
  for (const it of window.__items) {
    const bandT = it.y + it.h * .15, bandB = it.y + it.h * .85;
    const x0 = Math.max(1, Math.floor(it.x - ox)), x1 = Math.min(W - 2, Math.ceil(it.x + it.w - ox)), y0 = Math.max(1, Math.floor(bandT - oy)), y1 = Math.min(H - 2, Math.ceil(bandB - oy));
    let lo = 9, hi = -1, loC, hiC, loXY;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      let r = 0, g = 0, b = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const p = (Math.min(y1, Math.max(y0, y + j)) * W + Math.min(x1, Math.max(x0, x + i))) * 4; /* neighbors stay inside the text rectangle, so an adjoining border never leaks in */ r += d[p]; g += d[p + 1]; b += d[p + 2]; }
      r /= 9; g /= 9; b /= 9; const L = lumRGB(r, g, b);
      if (L < lo) { lo = L; loC = [r, g, b]; loXY = [x, y]; } if (L > hi) { hi = L; hiC = [r, g, b]; }
    }
    if (hi < 0) continue;
    const fg = parse(it.color), Lf = lumRGB(...fg), key = it.role + '|' + hex(fg);
    const ratio = L => (Math.max(Lf, L) + .05) / (Math.min(Lf, L) + .05);
    const g = window.__groups[key] || (window.__groups[key] = { need: it.need, role: it.role, color: hex(fg), n: 0, minFs: 99, darkest: null, lightest: null, worst: 99, best: 0 });
    g.n++; g.minFs = Math.min(g.minFs, it.fs);
    const rw = ratio(lo), rb = ratio(hi);
    if (rw < g.worst) { g.worst = rw; g.darkest = hex(loC); g.loXY = loXY; g.at = { txt: it.txt, x: Math.round(it.x - ox), y: Math.round(it.y - oy), w: Math.round(it.w), h: Math.round(it.h), scroll: it.st }; } if (rb > g.best) { g.best = rb; g.lightest = hex(hiC); }
  }
  return Object.keys(window.__groups).length;
};
})()`;

const b = await launch();
const out = { sizes: {} };
try {
  for (const sz of SIZES) {
    const [w, h] = sz.split('x').map(Number); const R = out.sizes[sz] = {};
    await b.view(w, h); await b.goto(URL_); await b.ev(PAGE);
    b.events.length = 0;
    // ---- panel boxes, no scrim, backdrop clickable, Esc and focus, with real mouse and keys
    const box = () => b.ev(`(() => { const o = document.querySelector('#ov'), r = o.getBoundingClientRect(); return { open: o.open, modal: o.matches(':modal'), top: r.top, right: innerWidth - r.right, bottom: innerHeight - r.bottom, left: r.left, width: r.width, height: r.height, rem: parseFloat(getComputedStyle(document.documentElement).fontSize), title: document.querySelector('#ov-title')?.textContent }; })()`);
    const centerOf = sel => b.ev(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const court = await centerOf('[data-bldg=courthouse] .shell'); await b.mouse(court.x, court.y); await sleep(300);
    R.afterOpen = await box();
    R.noScrim = await b.ev(`(() => { const p = document.elementFromPoint(40, innerHeight / 2); const cs = getComputedStyle(document.querySelector('#ov'), '::backdrop'); return { pointAtLeft: p && (p.closest('svg') ? 'town svg' : p.tagName), backdropBg: cs.backgroundColor, inert: document.querySelector('#stage').inert === true }; })()`);
    const found = await centerOf('[data-bldg=foundry] .shell'); R.foundryPoint = found;
    R.foundryReachable = await b.ev(`(() => { const p = document.elementFromPoint(${found.x}, ${found.y}); return p && p.closest('[data-bldg]') && p.closest('[data-bldg]').dataset.bldg; })()`);
    const titleBefore = R.afterOpen.title; await b.mouse(found.x, found.y); await sleep(300);
    R.afterSwap = await box(); R.swapped = { before: titleBefore, after: R.afterSwap.title, stillOpen: R.afterSwap.open, sameBox: R.afterSwap.left === R.afterOpen.left && R.afterSwap.top === R.afterOpen.top };
    await b.key('Escape', 'Escape', 27); await sleep(200);
    R.esc = await b.ev(`({ open: document.querySelector('#ov').open, focus: document.activeElement.dataset.bldg || document.activeElement.id || document.activeElement.tagName })`);
    // close button path
    const dep = await centerOf('[data-bldg=depot] .shell'); await b.mouse(dep.x, dep.y); await sleep(250);
    const x = await centerOf('#x'); await b.mouse(x.x, x.y); await sleep(200);
    R.closeButton = await b.ev(`({ open: document.querySelector('#ov').open, focus: document.activeElement.dataset.bldg || document.activeElement.id })`);
    // ---- contrast, Look 4, every state, scrolled through
    await b.ev(`document.querySelector('#pg-t4').click()`);
    for (const combo of (process.env.COMBOS || 'full:4,many:4,long:4,empty:4,full:3,full:2,full:1,full:0,long:0').split(',')) {
      const [st, tier] = combo.split(':');
      await b.ev(`(() => { document.querySelector('#bar-page [data-state=${st}]').click(); document.querySelector('#bar-page [data-tier="${tier}"]').click(); })()`); await sleep(350);
      const geo = await b.ev(`(() => { const r = document.querySelector('#ov').getBoundingClientRect(), bd = document.getElementById('body'); return { x: Math.floor(r.left) - 2, y: Math.floor(r.top) - 2, width: Math.ceil(r.width) + 4, height: Math.ceil(r.height) + 4, max: bd.scrollHeight - bd.clientHeight, ch: bd.clientHeight }; })()`);
      for (let top = 0, i = 0; ; i++) {
        await b.ev(`document.getElementById('body').scrollTop = ${top}`); await sleep(120);
        await b.ev(`window.__hide(false)`); const n = await b.ev(`window.__collect()`);
        await b.ev(`window.__hide(true)`); await sleep(80);
        const data = await b.shot(null, { x: geo.x, y: geo.y, width: geo.width, height: geo.height });
        await b.ev(`window.__analyze(${JSON.stringify(data)}, ${geo.x}, ${geo.y})`); await b.ev(`window.__hide(false)`);
        if (top >= geo.max) break; top = Math.min(geo.max, top + Math.floor(geo.ch * .6));
      }
      if (combo === 'full:4') { await b.ev(`document.getElementById('body').scrollTop = 0`); await b.shot(join(TMP, `look4-${w}.png`), { x: geo.x, y: geo.y, width: geo.width, height: geo.height }); }
    }
    R.contrast = Object.values(await b.ev(`window.__groups`)).sort((a, c) => a.worst - c.worst);
    R.console = b.events.filter(e => e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')).map(e => JSON.stringify(e.params).slice(0, 200));
    R.consoleErrors = R.console.length;
    // restore for the next size
    await b.ev(`window.__groups = {}`);
  }
  console.log(JSON.stringify(out, null, 1));
} finally { b.close(); }
