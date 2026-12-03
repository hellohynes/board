// Same mechanism as app/src/theme.js (and Beacon): mode light/dark/system, color theme = brand stylesheet + data-dt-brand, material paired with the brand.
// Same localStorage keys: 'theme' and 'colorTheme'. The brand and material stylesheets come from the installed @dialpad/dialtone package (same files the board vendors).
import themes from '../data/themes.json';

const brandCss = import.meta.glob('../../node_modules/@dialpad/dialtone/dist/tokens/css/layered/themes/*.css', { query: '?url', import: 'default' });
const materialCss = import.meta.glob('../../node_modules/@dialpad/dialtone/dist/tokens/css/layered/material/*.css', { query: '?url', import: 'default' });
const find = (map, file) => Object.entries(map).find(([k]) => k.endsWith('/' + file))?.[1];

const MODES = ['system', 'light', 'dark'];
const MAT = Object.fromEntries(themes.map(t => [t.name, t.material]));
const get = k => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };
const mq = matchMedia('(prefers-color-scheme: dark)');
const listeners = [];
const s = { mode: MODES.includes(get('theme')) ? get('theme') : 'system', color: Object.hasOwn(MAT, get('colorTheme')) ? get('colorTheme') : 'dp' };

export const resolved = () => (s.mode === 'system' ? (mq.matches ? 'dark' : 'light') : s.mode);

async function sheet(id, loader) {
  const old = document.getElementById(id);
  if (!loader) { old?.remove(); return; }
  const href = await loader();
  if (old) { if (old.getAttribute('href') !== href) old.setAttribute('href', href); return; }
  await new Promise(done => {
    const el = document.createElement('link');
    el.id = id; el.rel = 'stylesheet'; el.href = href; el.onload = el.onerror = done;
    document.head.appendChild(el);
  });
}
async function apply() {
  const root = document.documentElement, mat = MAT[s.color] || 'sandstone';
  root.setAttribute('data-dt-mode', resolved());
  root.setAttribute('data-dt-brand', s.color);
  root.setAttribute('data-dt-material', mat);
  await Promise.all([
    sheet('dt-brand', s.color === 'dp' ? null : find(brandCss, `tokens-${s.color}-colors.css`)),
    sheet('dt-material', mat === 'sandstone' ? null : find(materialCss, `tokens-${mat}.css`)),
  ]);
}
const notify = () => listeners.forEach(f => f(s));
mq.addEventListener('change', () => { if (s.mode === 'system') { apply(); notify(); } });

export const ready = apply(); // main.js waits for this so the first paint already has the saved theme
export const state = () => ({ mode: s.mode, color: s.color });
export const themeList = themes;
export function setMode(m) { if (!MODES.includes(m)) return; s.mode = m; put('theme', m); apply(); notify(); }
export function setColor(c) { if (!Object.hasOwn(MAT, c)) return; s.color = c; put('colorTheme', c); apply(); notify(); }
export const onChange = f => listeners.push(f);
