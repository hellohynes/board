// Theme engine: same approach as Beacon (mode light/dark/system, color theme = brand stylesheet + data-dt-brand,
// material paired with the brand). Same localStorage keys as Beacon: 'theme' and 'colorTheme'. MATERIALS is filled at build time.
window.BoardTheme = (function () {
  var MAT = /*MATERIALS*/{};
  var MODES = ['system', 'light', 'dark'];
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function put(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* storage unavailable */ } }
  var mq = matchMedia('(prefers-color-scheme: dark)'), listeners = [];
  var s = { mode: MODES.indexOf(get('theme')) >= 0 ? get('theme') : 'system', color: Object.prototype.hasOwnProperty.call(MAT, get('colorTheme')) ? get('colorTheme') : 'dp' };
  function resolved() { return s.mode === 'system' ? (mq.matches ? 'dark' : 'light') : s.mode; }
  function sheet(id, href, blocking) {
    var el = document.getElementById(id);
    if (!href) { if (el) el.remove(); return; }
    if (el) { if (el.getAttribute('href') !== href) el.setAttribute('href', href); return; }
    if (blocking) { document.write('<link id="' + id + '" rel="stylesheet" href="' + href + '">'); return; }
    el = document.createElement('link'); el.id = id; el.rel = 'stylesheet'; el.href = href; document.head.appendChild(el);
  }
  function apply(blocking) {
    var root = document.documentElement, mat = MAT[s.color] || 'sandstone';
    root.setAttribute('data-dt-mode', resolved());
    root.setAttribute('data-dt-brand', s.color);
    root.setAttribute('data-dt-material', mat);
    sheet('dt-brand', s.color === 'dp' ? '' : 'vendor/tokens/themes/tokens-' + s.color + '-colors.css', blocking);
    sheet('dt-material', mat === 'sandstone' ? '' : 'vendor/tokens/material/tokens-' + mat + '.css', blocking);
  }
  function notify() { listeners.forEach(function (f) { f(s); }); }
  if (mq.addEventListener) mq.addEventListener('change', function () { if (s.mode === 'system') { apply(false); notify(); } });
  apply(true);
  return {
    state: function () { return { mode: s.mode, color: s.color }; },
    resolved: resolved,
    setMode: function (m) { if (MODES.indexOf(m) < 0) return; s.mode = m; put('theme', m); apply(false); notify(); },
    setColor: function (c) { if (!Object.prototype.hasOwnProperty.call(MAT, c)) return; s.color = c; put('colorTheme', c); apply(false); notify(); },
    onChange: function (f) { listeners.push(f); }
  };
})();
