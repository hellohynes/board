/* Review overlay: click any element on the real running app, see and change its spacing and alignment,
   comment, and Send the list to the local receiver. It edits only inline styles on the open page (Reset undoes them);
   it never edits code. No dependencies, no build. Nothing leaves the machine except the Send to 127.0.0.1. */
(function () {
  'use strict';
  var KEY = '__reviewOverlay';
  if (window[KEY]) { window[KEY].open(); return; }

  var cs = document.currentScript;
  var ENDPOINT = window.__reviewOverlayUrl || (cs && cs.src && /^https?:/.test(cs.src) ? new URL('/send', cs.src).href : 'http://127.0.0.1:4190/send');
  var SIDES = ['Top', 'Right', 'Bottom', 'Left'];
  var ALIGN = [
    ['align-items', ['flex-start', 'center', 'flex-end', 'stretch', 'baseline']],
    ['justify-content', ['flex-start', 'center', 'flex-end', 'space-between', 'space-around']],
    ['text-align', ['left', 'center', 'right']],
    ['flex-direction', ['row', 'column']]
  ];
  var items = new Map();            // element -> item
  var st = { pick: false, altStarted: false, hover: null, sel: null, moved: false, hidden: false, msg: '' };

  // ---- host + shadow root -------------------------------------------------------------------------------
  var host = document.createElement('div');
  host.setAttribute('data-review-overlay', '');
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  var root = host.attachShadow({ mode: 'open' });
  var STYLES = ':host{all:initial}*{box-sizing:border-box}' +
    '.box{position:fixed;pointer-events:none;border:2px solid #0b6bff;background:rgba(11,107,255,.12);display:none}' +
    '.box.hov{border:2px dashed #0b6bff;background:rgba(11,107,255,.05)}' +
    '.panel{position:fixed;width:340px;max-height:calc(100vh - 16px);overflow:auto;pointer-events:auto;background:#fff;color:#1b1b1f;' +
    'border:1px solid #8a8f98;border-radius:8px;box-shadow:0 6px 24px rgba(0,0,0,.28);font:13px/1.4 system-ui,-apple-system,Segoe UI,sans-serif}' +
    '.hd{display:flex;align-items:center;gap:8px;padding:8px 10px;background:#1b1b1f;color:#fff;cursor:move;border-radius:7px 7px 0 0;position:sticky;top:0;z-index:1}' +
    '.hd b{flex:1;font-size:13px}.sec{padding:8px 10px;border-bottom:1px solid #e3e5e8}' +
    '.mono{font:12px/1.4 ui-monospace,Menlo,monospace;word-break:break-all}.dim{color:#5b616b}' +
    'button{font:inherit;font-size:13px;padding:3px 8px;border:1px solid #8a8f98;border-radius:5px;background:#f4f5f7;color:#1b1b1f;cursor:pointer}' +
    'button.on{background:#0b6bff;border-color:#0b6bff;color:#fff}button.pri{background:#0b6bff;border-color:#0b6bff;color:#fff;font-weight:600}' +
    'button:focus-visible,input:focus-visible,textarea:focus-visible{outline:2px solid #0b6bff;outline-offset:1px}' +
    '.hd button{background:#33363d;border-color:#555;color:#fff}.hd button.pri{background:#0b6bff;border-color:#0b6bff}button:disabled{opacity:.5;cursor:default}.grid{display:grid;grid-template-columns:auto repeat(4,1fr);gap:4px 4px;align-items:center}.grid label{display:flex;align-items:center;gap:2px;min-width:0}' +
    'input[type=number]{width:100%;font:inherit;font-size:13px;padding:2px 4px;border:1px solid #8a8f98;border-radius:4px}' +
    'textarea{width:100%;min-height:52px;font:inherit;font-size:13px;padding:4px;border:1px solid #8a8f98;border-radius:4px;resize:vertical}' +
    '.row{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0}.lh{font-weight:600;margin-top:6px}' +
    '.li{display:flex;align-items:center;gap:6px;padding:3px 0}.li .mono{flex:1;cursor:pointer}.li .mono:hover{text-decoration:underline}' +
    '.msg{padding:6px 10px;background:#fff6d6;border-top:1px solid #e8d48a}';
  try { var sheet = new CSSStyleSheet(); sheet.replaceSync(STYLES); root.adoptedStyleSheets = [sheet]; }
  catch (e) { var s = document.createElement('style'); s.textContent = STYLES; root.appendChild(s); }

  function h(tag, props) {
    var el = document.createElement(tag), kids = Array.prototype.slice.call(arguments, 2);
    for (var k in props || {}) {
      if (props[k] == null) continue;
      if (k === 'class') el.className = props[k]; else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), props[k]); else if (k === 'text') el.textContent = props[k]; else el.setAttribute(k, props[k]);
    }
    (function add(list) { list.forEach(function (c) { if (Array.isArray(c)) add(c); else if (c != null) el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }); })(kids);
    return el;
  }
  var selBox = h('div', { class: 'box' }), hovBox = h('div', { class: 'box hov' });
  var panel = h('div', { class: 'panel', role: 'dialog', 'aria-label': 'Review overlay' });
  root.append(hovBox, selBox, panel);

  // ---- helpers ------------------------------------------------------------------------------------------
  var isOurs = function (n) { return !n || n === host || (n.getRootNode && n.getRootNode() === root); };
  function deepAt(x, y) {
    var el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot) { var inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; }
    return isOurs(el) ? null : el;
  }
  function parentOf(el) { var p = el.parentElement; if (p) return p; var r = el.getRootNode && el.getRootNode(); return r && r.host ? r.host : null; }
  function typing(e) {
    var t = e.composedPath ? e.composedPath()[0] : e.target;
    return !!(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable));
  }
  function ownText(el) {
    var tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return '';
    var t = ''; for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3) t += n.nodeValue;
    return t.replace(/\s+/g, ' ').trim().slice(0, 60);
  }
  function selectorFor(el) {
    var tid = el.getAttribute('data-testid'), r = el.getRootNode();
    var q = function (s) { try { return r.querySelectorAll(s); } catch (e) { return []; } };
    var unique = function (s) { var m = q(s); return m.length === 1 && m[0] === el; };
    if (tid && unique('[data-testid="' + tid + '"]')) return '[data-testid="' + tid + '"]';
    if (el.id && unique('#' + CSS.escape(el.id))) return '#' + CSS.escape(el.id);
    var parts = [], cur = el;
    for (var d = 0; cur && cur.nodeType === 1 && d < 7; d++) {
      var seg = cur.tagName.toLowerCase(), t = cur.getAttribute('data-testid');
      if (t) { parts.unshift('[data-testid="' + t + '"]'); break; }
      if (cur.id) { parts.unshift('#' + CSS.escape(cur.id)); break; }
      var cls = Array.prototype.filter.call(cur.classList, function (c) { return c.length < 32 && !/\d{3,}|^(css|sc|jsx)-/.test(c); }).slice(0, 2);
      if (cls.length) seg += '.' + cls.map(function (c) { return CSS.escape(c); }).join('.');
      var p = cur.parentElement;
      if (p) { var same = Array.prototype.filter.call(p.children, function (c) { return c.tagName === cur.tagName; }); if (same.length > 1) seg += ':nth-child(' + (Array.prototype.indexOf.call(p.children, cur) + 1) + ')'; }
      parts.unshift(seg);
      if (unique(parts.join(' > '))) break;
      cur = p;
    }
    return parts.join(' > ');
  }
  var px = function (v) { var n = parseFloat(v); return isNaN(n) ? 0 : Math.round(n * 100) / 100; };
  var cssName = function (p) { return p.replace(/[A-Z]/g, function (m) { return '-' + m.toLowerCase(); }); };
  function gapOf(c) { return c.rowGap === c.columnGap ? c.rowGap : c.rowGap + ' ' + c.columnGap; }
  function itemFor(el) {
    var it = items.get(el);
    if (!it) { it = { el: el, selector: selectorFor(el), changes: new Map(), saved: new Map(), comment: '' }; items.set(el, it); }
    return it;
  }
  function prune(it) { if (!it.changes.size && !it.comment.trim()) items.delete(it.el); }

  // ---- changes ------------------------------------------------------------------------------------------
  function readProp(el, prop) { var c = getComputedStyle(el); return prop === 'gap' ? gapOf(c) : c[prop.replace(/-(\w)/g, function (_, l) { return l.toUpperCase(); })]; }
  function setProp(el, prop, value) {
    var it = itemFor(el), css = cssName(prop);
    if (!it.changes.has(prop)) { it.saved.set(prop, [el.style.getPropertyValue(css), el.style.getPropertyPriority(css)]); it.changes.set(prop, { before: readProp(el, prop), after: value }); }
    el.style.setProperty(css, value);
    var ch = it.changes.get(prop); ch.after = value;
    if (ch.after === ch.before) { var sv = it.saved.get(prop); el.style.setProperty(css, sv[0], sv[1]); it.changes.delete(prop); it.saved.delete(prop); }
    prune(it); drawBoxes(); renderList();
  }
  function resetItem(it) {
    it.saved.forEach(function (v, prop) { it.el.style.setProperty(cssName(prop), v[0], v[1]); });
    items.delete(it.el); drawBoxes(); renderPanel();
  }

  // ---- drawing ------------------------------------------------------------------------------------------
  function place(box, el) {
    if (!el || !el.isConnected) { box.style.display = 'none'; return; }
    var r = el.getBoundingClientRect();
    box.style.cssText = 'display:block;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px';
  }
  function drawBoxes() { place(selBox, st.sel); place(hovBox, st.pick && st.hover !== st.sel ? st.hover : null); }
  function avoidSelection() {
    var pr = panel.getBoundingClientRect(), W = innerWidth, H = innerHeight, m = 8;
    if (st.sel && st.sel.isConnected && !st.moved) {
      var r = st.sel.getBoundingClientRect();
      var hit = function (x, y) { return !(x + pr.width < r.left || x > r.right || y + pr.height < r.top || y > r.bottom); };
      var spots = [[W - pr.width - m, m], [m, m], [W - pr.width - m, H - pr.height - m], [m, H - pr.height - m]];
      var cur = [pr.left, pr.top];
      if (hit(cur[0], cur[1])) for (var i = 0; i < spots.length; i++) if (!hit(spots[i][0], spots[i][1])) { panel.style.left = spots[i][0] + 'px'; panel.style.top = spots[i][1] + 'px'; break; }
    }
    clamp();
  }
  function clamp() {
    var pr = panel.getBoundingClientRect();
    panel.style.left = Math.max(0, Math.min(innerWidth - pr.width, pr.left)) + 'px';
    panel.style.top = Math.max(0, Math.min(innerHeight - pr.height, pr.top)) + 'px';
  }

  // ---- panel --------------------------------------------------------------------------------------------
  function numField(el, prop, label) {
    var v = px(readProp(el, prop)), it = items.get(el), ch = it && it.changes.get(prop);
    var inp = h('input', { type: 'number', step: '1', 'aria-label': label + ' (px)' });
    inp.value = ch ? px(ch.after) : v;
    inp.addEventListener('input', function () { if (inp.value !== '') setProp(el, prop, px(inp.value) + 'px'); });
    return inp;
  }
  function renderPanel() {
    panel.style.display = st.hidden ? 'none' : 'block';
    panel.textContent = '';
    var hd = h('div', { class: 'hd' }, h('b', { text: 'Review overlay' }),
      h('button', { class: st.pick ? 'on' : '', title: 'Hold Option, or tap I', onclick: function () { setPick(!st.pick); } }, st.pick ? 'Picking' : 'Pick'),
      h('button', { class: 'pri', id: 'send', disabled: items.size ? null : 'disabled', onclick: send }, 'Send'),
      h('button', { 'aria-label': 'Close', onclick: function () { st.hidden = true; setPick(false); renderPanel(); } }, '×'));
    hd.addEventListener('pointerdown', startDrag);
    panel.appendChild(hd);
    var el = st.sel;
    if (el && el.isConnected) {
      var it = items.get(el), r = el.getBoundingClientRect(), c = getComputedStyle(el);
      panel.appendChild(h('div', { class: 'sec' },
        h('div', {}, h('b', { text: el.tagName.toLowerCase() }), h('span', { class: 'dim', text: '  ' + Math.round(r.width) + ' × ' + Math.round(r.height) })),
        h('div', { class: 'mono dim', text: (it && it.selector) || selectorFor(el) }),
        h('div', { class: 'row' }, ['Parent', 'Child', 'Prev', 'Next'].map(function (n) { return h('button', { onclick: function () { move(n); } }, n); })),
        h('div', { class: 'dim', text: 'display ' + c.display + (c.display.indexOf('flex') > -1 || c.display.indexOf('grid') > -1 ? '' : ' (alignment needs flex or grid)') })));
      var grid = h('div', { class: 'grid' });
      ['padding', 'margin'].forEach(function (kind) {
        grid.appendChild(h('b', { text: kind }));
        SIDES.forEach(function (s) { var cell = h('label', { class: 'dim' }, s[0]); cell.appendChild(numField(el, kind + s, kind + ' ' + s.toLowerCase())); grid.appendChild(cell); });
      });
      var gl = h('label', { class: 'dim' }, ''); gl.appendChild(numField(el, 'gap', 'gap')); grid.appendChild(h('b', { text: 'gap' })); grid.appendChild(gl);
      panel.appendChild(h('div', { class: 'sec' }, grid));
      var al = h('div', { class: 'sec' });
      ALIGN.forEach(function (a) {
        var cur = getComputedStyle(el)[a[0].replace(/-(\w)/g, function (_, l) { return l.toUpperCase(); })];
        al.appendChild(h('div', { class: 'lh', text: a[0] }));
        al.appendChild(h('div', { class: 'row' }, a[1].map(function (v) { return h('button', { class: cur === v || (v === 'flex-start' && cur === 'start') ? 'on' : '', onclick: function () { setProp(el, a[0], v); renderPanel(); } }, v.replace('flex-', '')); })));
      });
      panel.appendChild(al);
      var sec = h('div', { class: 'sec' }), ta = h('textarea', { placeholder: 'Comment on this element', 'aria-label': 'Comment' });
      ta.value = it ? it.comment : '';
      ta.addEventListener('input', function () { var i2 = itemFor(el); i2.comment = ta.value; prune(i2); renderList(); });
      sec.appendChild(ta);
      var ch = it && it.changes.size ? Array.from(it.changes).map(function (e) { return e[0] + ': ' + e[1].before + ' → ' + e[1].after; }) : [];
      ch.forEach(function (t) { sec.appendChild(h('div', { class: 'mono dim', text: t })); });
      if (it) sec.appendChild(h('div', { class: 'row' }, h('button', { onclick: function () { resetItem(it); } }, 'Reset this element')));
      panel.appendChild(sec);
    } else {
      panel.appendChild(h('div', { class: 'sec dim', text: 'Hold Option, or tap I, then click an element on the page. Arrow keys move the selection: up is the parent, down the first child, left and right the siblings. Esc leaves pick mode; Esc again closes this panel.' }));
    }
    panel.appendChild(h('div', { class: 'sec', id: 'list' }));
    renderList();
    if (st.msg) panel.appendChild(h('div', { class: 'msg', role: 'status', text: st.msg }));
    avoidSelection();
  }
  function renderList() {
    var box = panel.querySelector('#list'); if (!box) return;
    box.textContent = '';
    box.appendChild(h('div', { class: 'lh', text: 'List (' + items.size + ')' }));
    items.forEach(function (it) {
      box.appendChild(h('div', { class: 'li' },
        h('span', { class: 'mono', title: it.comment, onclick: function () { if (it.el.isConnected) select(it.el); }, text: it.selector + '  · ' + it.changes.size + ' change' + (it.changes.size === 1 ? '' : 's') + (it.comment.trim() ? ' · comment' : '') }),
        h('button', { onclick: function () { resetItem(it); } }, 'Reset')));
    });
    var sb = panel.querySelector('#send'); if (sb) sb.disabled = !items.size;
  }
  function startDrag(e) {
    if (e.target.tagName === 'BUTTON') return;
    var pr = panel.getBoundingClientRect(), dx = e.clientX - pr.left, dy = e.clientY - pr.top;
    function mv(ev) { panel.style.left = ev.clientX - dx + 'px'; panel.style.top = ev.clientY - dy + 'px'; st.moved = true; clamp(); }
    function up() { removeEventListener('pointermove', mv, true); removeEventListener('pointerup', up, true); }
    addEventListener('pointermove', mv, true); addEventListener('pointerup', up, true); e.preventDefault();
  }

  // ---- selection ----------------------------------------------------------------------------------------
  function select(el) { st.sel = el; st.moved = false; st.msg = ''; renderPanel(); drawBoxes(); }
  function move(dir) {
    var el = st.sel; if (!el) return;
    var to = dir === 'Parent' ? parentOf(el) : dir === 'Child' ? el.firstElementChild : dir === 'Prev' ? el.previousElementSibling : el.nextElementSibling;
    if (to && to !== document.documentElement.parentNode) select(to);
  }
  function setPick(on) {
    st.pick = on; if (on) { st.hidden = false; panel.style.display = 'block'; } else st.hover = null;
    drawBoxes(); var b = panel.querySelector('.hd button'); if (b) { b.className = on ? 'on' : ''; b.textContent = on ? 'Picking' : 'Pick'; }
  }

  // ---- events (capture phase, so the app never sees clicks while picking) ---------------------------------
  var L = [];
  function on(t, fn, o) { addEventListener(t, fn, o || true); L.push([t, fn, o || true]); }
  on('mousemove', function (e) { if (!st.pick) return; var el = deepAt(e.clientX, e.clientY); if (el !== st.hover) { st.hover = el; drawBoxes(); } });
  function swallow(e) { if (st.pick && !isOurs(e.composedPath()[0])) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); return true; } return false; }
  ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'contextmenu'].forEach(function (t) { on(t, swallow); });
  on('click', function (e) {
    if (!swallow(e)) return;
    var el = deepAt(e.clientX, e.clientY); if (el) { select(el); setPick(st.altStarted); }
  });
  on('keydown', function (e) {
    if (e.key === 'Alt' && !e.repeat) { st.altStarted = !st.pick; setPick(true); return; }
    if (typing(e)) { if (e.key === 'Escape') { var t = e.composedPath()[0]; t.blur && t.blur(); } return; }
    if ((e.key === 'i' || e.key === 'I') && !e.metaKey && !e.ctrlKey && !e.altKey) { setPick(!st.pick); e.preventDefault(); return; }
    if (e.key === 'Escape') { if (st.pick) setPick(false); else if (!st.hidden) { st.hidden = true; renderPanel(); } e.stopPropagation(); return; }
    var map = { ArrowUp: 'Parent', ArrowDown: 'Child', ArrowLeft: 'Prev', ArrowRight: 'Next' };
    if (st.sel && !st.hidden && map[e.key] && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); move(map[e.key]); }
  });
  on('keyup', function (e) { if (e.key === 'Alt') { if (st.altStarted) setPick(false); st.altStarted = false; } });
  on('scroll', drawBoxes); on('resize', function () { drawBoxes(); clamp(); });
  on('blur', function () { st.altStarted = false; });

  // ---- send ---------------------------------------------------------------------------------------------
  function blob() {
    var out = [];
    items.forEach(function (it) {
      var r = it.el.getBoundingClientRect(), ch = [];
      it.changes.forEach(function (c, p) { ch.push({ property: cssName(p), before: String(c.before), after: String(c.after) }); });
      out.push({ selector: it.selector, tag: it.el.tagName.toLowerCase(), text: ownText(it.el), rect: { w: Math.round(r.width), h: Math.round(r.height) }, changes: ch, comment: it.comment });
    });
    return { version: 1, page: location.href, viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio }, at: new Date().toISOString(), items: out };
  }
  function fallback(json, why) {
    var name = 'review-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json', note = '';
    try { var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' })); a.download = name; document.documentElement.appendChild(a); a.click(); a.remove(); note = 'downloaded as ' + name; } catch (e) { note = 'not downloaded'; }
    var done = function (copied) { st.msg = 'Could not reach the receiver (' + why + '). JSON ' + (copied ? 'copied to the clipboard and ' : '') + note + '.'; renderPanel(); };
    try { navigator.clipboard.writeText(json).then(function () { done(true); }, function () { done(false); }); } catch (e) { done(false); }
  }
  function send() {
    var json = JSON.stringify(blob());
    st.msg = 'Sending…'; renderPanel();
    // text/plain keeps it a simple request: no preflight, so the receiver needs no OPTIONS support to work.
    fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: json }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) { if (x.ok) { st.msg = 'Sent. Board document ' + x.j.id + (x.j.notified ? '' : ' (chief not messaged)') + '.'; renderPanel(); } else fallback(json, x.j && x.j.error || 'refused'); })
      .catch(function (e) { fallback(json, 'blocked or not running'); });
  }

  // ---- lifecycle ----------------------------------------------------------------------------------------
  function destroy() { L.forEach(function (l) { removeEventListener(l[0], l[1], l[2]); }); items.forEach(function (it) { resetItem(it); }); host.remove(); delete window[KEY]; }
  window[KEY] = { open: function () { st.hidden = false; renderPanel(); }, destroy: destroy, blob: blob, state: st };
  document.documentElement.appendChild(host);
  panel.style.left = Math.max(8, innerWidth - 348) + 'px'; panel.style.top = '8px';
  renderPanel();
})();
