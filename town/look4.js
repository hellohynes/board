// Look 4's engraved header band for the town panel: headerBand({ tier 0..4, initials, area, name, code, since }) returns the HTML for the top of the panel.
// Lifted unchanged from looks/template.html (the section between its [hb] markers); regenerate by copying that section again if the band changes there.
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/* ---------- the header band: headerBand({ tier 0..4, initials, area, name, code, since }) returns HTML for the top of the panel.
   Tier 0 is a plain name line; tier 4 is a full advertisement plate. Everything is drawn here from code (stand-in for the real art pack). ---------- */
const HB = (() => {
  const INK = '#3f4a3d', INK_T = '#2a3628', RED = '#8c2f24';
  let uid = 0;
  const hash = t => { let h = 2166136261; for (const c of String(t)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
  const rngOf = seed => { let s = (hash(seed) % 2147483646) + 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
  const svg = (w, h, body, o = {}) => `<svg class="hb-art${o.fluid ? ' hb-art--fluid' : ''}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" ${o.fluid ? '' : `width="${o.size || w}" height="${o.size ? o.size * h / w : h}"`} fill="none" stroke="${o.color || INK}" stroke-width="1.1" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${body}</svg>`;
  const defs = id => `<defs><pattern id="${id}h" width="4" height="3.2" patternUnits="userSpaceOnUse"><line x1="0" y1="1" x2="4" y2="1" stroke-width=".7"/></pattern><pattern id="${id}d" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(48)"><line x1="0" y1="0" x2="0" y2="3" stroke-width="1"/></pattern><pattern id="${id}x" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(-42)"><line x1="0" y1="0" x2="0" y2="4" stroke-width=".7"/></pattern><pattern id="${id}s" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".6" fill="${INK}" stroke="none"/><circle cx="5.5" cy="5" r=".5" fill="${INK}" stroke="none"/></pattern><linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient><mask id="${id}m"><rect width="100%" height="100%" fill="url(#${id}g)"/></mask></defs>`;
  const MARKS = {
    bell: '<path d="M14 3v3M7 20c0-6 1.5-11 7-11s7 5 7 11zM5 20h18M11.5 23a2.5 2.5 0 0 0 5 0"/>',
    gear: '<circle cx="14" cy="14" r="4"/><circle cx="14" cy="14" r="8.5"/><path d="M14 2.5v3M14 22.5v3M2.5 14h3M22.5 14h3M6 6l2 2M20 20l2 2M22 6l-2 2M8 20l-2 2"/>',
    lantern: '<path d="M10 6h8M12 3h4M10 6l-2 4v10l2 3h8l2-3V10l-2-4M8 10h12M8 20h12M14 11v8"/>',
    compass: `<circle cx="14" cy="14" r="10"/><path d="M14 5l3 9-3 9-3-9z"/><circle cx="14" cy="14" r="1.2" fill="currentColor"/>`,
    scale: '<path d="M14 4v18M8 22h12M5 9h18M5 9l-3 8h6zM23 9l-3 8h6z"/>',
    star: '<path d="M14 3l3.2 7 7.4.8-5.5 5 1.6 7.4L14 19.3l-6.7 3.9 1.6-7.4-5.5-5 7.4-.8z"/>',
  };
  const AREA_MARK = { ada: 'bell', dialtone: 'gear', beacon: 'lantern', studio: 'compass', board: 'scale', dialpad: 'bell' };
  const mark = (area, size = 28, color) => svg(28, 28, (MARKS[AREA_MARK[String(area).toLowerCase()]] || MARKS.star).replace(/currentColor/g, color || INK), { size, color });
  const FONT = 'font-family="Rockwell, Roboto Slab, Courier New, serif" font-weight="800" text-anchor="middle" stroke="none"';
  const monogram = (letters, weight) => {
    const n = letters.length;
    if (weight === 'roundel') return svg(34, 34, `<circle cx="17" cy="17" r="15.5"/><circle cx="17" cy="17" r="12.8" stroke-width=".6"/><text x="17" y="24" ${FONT} font-size="20" fill="${INK_T}">${letters[0]}</text>`);
    if (weight === 'plain') { const w = 24 * n + 12; return svg(w, 48, `<text x="${w / 2}" y="35" ${FONT} font-size="36" fill="${INK_T}">${letters}</text><path d="M4 43H${w - 4}M8 46H${w - 8}" stroke-width=".8"/>`); }
    const w = 34 * n + 30; /* swash: a framed capital with flourishes */
    return svg(w, 78, `<rect x="2" y="2" width="${w - 4}" height="74"/><rect x="6" y="6" width="${w - 12}" height="66" stroke-width=".6"/><text x="${w / 2}" y="52" ${FONT} font-size="46" fill="${INK_T}">${letters}</text><path d="M12 62C26 54 38 70 52 62S${w / 2 + 8} 56 ${w - 12} 62M12 14C26 22 38 6 52 14" stroke-width=".8"/><circle cx="${w - 14}" cy="14" r="2" fill="${INK}" stroke="none"/>`, { color: INK });
  };
  const corner = () => `<svg class="hb-c HBC" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28" fill="none" stroke="${INK}" stroke-width="1.1" stroke-linecap="round" aria-hidden="true"><path d="M2 26V8Q2 2 8 2h18M7 22V11Q7 7 11 7h11"/><circle cx="4" cy="4" r="1.6" fill="${INK}" stroke="none"/><path d="M12 12l4 4"/></svg>`;
  const corners = () => ['tl', 'tr', 'bl', 'br'].map(k => corner().replace('HBC', 'hb-c--' + k)).join('');
  /* engraved building silhouettes; ink coverage grows with the tier */
  function vignette(tier, seed) {
    const id = 'v' + (++uid), r = rngOf(seed), U = k => `url(#${id}${k})`, M = `url(#${id}m)`, d = defs(id);
    const wins = (x, y, c, rows, dx, dy, w, h) => { let t = ''; for (let j = 0; j < rows; j++) for (let i = 0; i < c; i++) t += `<rect x="${x + i * dx}" y="${y + j * dy}" width="${w}" height="${h}" fill="${r() > .78 ? U('d') : 'none'}" stroke-width=".8"/>`; return t; };
    if (tier === 2) return svg(120, 60, `${d}<rect width="120" height="40" fill="${U('h')}" stroke="none" mask="${M}" opacity=".7"/><path d="M0 54H120"/><rect x="5" y="38" width="22" height="16" fill="${U('x')}"/><rect x="93" y="34" width="22" height="20" fill="${U('x')}"/><rect x="36" y="14" width="48" height="40"/><rect x="66" y="14" width="18" height="40" fill="${U('d')}" opacity=".55" stroke="none"/><path d="M32 14H88M32 10H88M32 10V14M88 10V14"/>${wins(41, 19, 4, 3, 11, 9, 6, 5)}<rect x="55" y="44" width="10" height="10" fill="${U('d')}"/>`, { size: 120 });
    if (tier === 3) return svg(320, 84, `${d}<rect width="320" height="52" fill="${U('h')}" stroke="none" mask="${M}" opacity=".75"/><path d="M0 78H320"/><rect y="78" width="320" height="6" fill="${U('d')}" stroke="none"/><rect x="40" y="50" width="80" height="28" fill="${U('x')}"/><rect x="200" y="46" width="80" height="32" fill="${U('x')}"/><rect x="120" y="36" width="80" height="42"/><rect x="170" y="36" width="30" height="42" fill="${U('d')}" opacity=".55" stroke="none"/><rect x="142" y="12" width="36" height="24"/><path d="M136 14L160 2L184 14ZM160 2V-1"/><circle cx="160" cy="24" r="6"/><path d="M160 24V20M160 24l3 2"/>${wins(128, 42, 5, 3, 14, 11, 7, 7)}${wins(48, 56, 5, 2, 14, 10, 6, 6)}${wins(208, 52, 5, 2, 14, 10, 6, 6)}<rect x="152" y="66" width="16" height="12" fill="${U('d')}"/>`, { fluid: 1 });
    let fig = ''; for (let k = 0; k < 6; k++) { const x = 20 + r() * 600; fig += `<circle cx="${x.toFixed(1)}" cy="130" r="1.5"/><path d="M${x.toFixed(1)} 131.5V137"/>`; }
    return svg(640, 150, `${d}<rect width="640" height="96" fill="${U('h')}" stroke="none" mask="${M}" opacity=".8"/><rect width="130" height="70" fill="${U('s')}" stroke="none"/><rect x="510" width="130" height="80" fill="${U('s')}" stroke="none"/><path d="M0 138H640"/><rect y="138" width="640" height="12" fill="${U('d')}" stroke="none"/><path d="M410 138H600L560 150H400Z" fill="${U('x')}"/><rect x="30" y="92" width="100" height="46" fill="${U('x')}"/><rect x="130" y="78" width="100" height="60"/><rect x="190" y="78" width="40" height="60" fill="${U('d')}" opacity=".5" stroke="none"/><rect x="60" y="74" width="10" height="18"/><circle cx="66" cy="66" r="4"/><circle cx="72" cy="56" r="6"/><circle cx="83" cy="44" r="8"/><circle cx="98" cy="33" r="9"/><rect x="410" y="84" width="90" height="54"/><rect x="460" y="84" width="40" height="54" fill="${U('d')}" opacity=".5" stroke="none"/><rect x="500" y="100" width="90" height="38" fill="${U('x')}"/><rect x="230" y="84" width="180" height="54"/><rect x="258" y="52" width="124" height="32"/><rect x="288" y="24" width="64" height="28"/><path d="M226 84H414M254 52H386M284 24H356M318 24L320 6L322 24M320 6h10v5h-10"/><rect x="350" y="84" width="60" height="54" fill="${U('d')}" opacity=".7" stroke="none"/><rect x="350" y="84" width="60" height="54" fill="${U('x')}" opacity=".6" stroke="none"/><rect x="334" y="52" width="48" height="32" fill="${U('d')}" opacity=".7" stroke="none"/><rect x="322" y="24" width="30" height="28" fill="${U('d')}" opacity=".7" stroke="none"/>${wins(238, 90, 11, 5, 15, 9, 7, 5)}${wins(266, 58, 8, 3, 14, 9, 7, 5)}${wins(296, 30, 4, 2, 14, 9, 7, 5)}${wins(138, 84, 6, 5, 14, 9, 7, 5)}<rect x="312" y="124" width="16" height="14" fill="${U('d')}"/>${fig}`, { fluid: 1 });
  }
  const TAG = { 2: (a, y) => `<b>${a}</b> works &middot; est. ${y}`, 3: (a, y) => `Fine work, promptly done.<br><b>${a}</b> &middot; est. ${y}`, 4: (a, y) => `The finest work in the territory<br><b>${a}</b> &middot; est. ${y}` };
  const orn = '<div class="hb-orn" aria-hidden="true"><i></i></div>';
  function headerBand({ tier = 0, initials = 'A', area = 'Ada', name = '', code = '', since }) {
    const t = Math.max(0, Math.min(4, tier | 0)), y = (since && String(since).slice(0, 4)) || '2026', seed = initials + area + code;
    const title = `<h2 class="title" id="ov-title" tabindex="-1">${esc(name)}</h2>`;
    if (t === 0) return title;
    if (t === 1) return `<div class="hb hb--1">${monogram(initials, 'roundel')}${title}</div><div class="hb-rule hb-rule--double"></div>`;
    if (t === 2) return `<div class="hb hb--2">${monogram(initials, 'plain')}<div class="hb-mid">${title}${orn}<p class="hb-tag">${mark(area, 18)} ${TAG[2](esc(area), y)}</p></div>${vignette(2, seed)}</div>`;
    if (t === 3) return `<div class="hb hb--3">${corners()}${vignette(3, seed)}<div class="hb-ribbon">${title}</div><div class="hb-foot">${monogram(initials, 'swash')}<p class="hb-tag">${TAG[3](esc(area), y)}</p>${mark(area, 40)}</div></div>`;
    return `<div class="hb hb--4">${corners()}${vignette(4, seed)}<div class="hb-ribbon">${title}</div><div class="hb-foot">${monogram(initials, 'swash')}<p class="hb-tag">${TAG[4](esc(area), y)}</p><span class="hb-medal">${mark(area, 30, RED)}</span></div></div>`;
  }
  const TIERS = [['Camp or cabin', 'a plain name line and nothing else'], ['Small building', 'a roundel initial and a double rule'], ['City building', 'monogram, area mark, ornament rule, tagline and a small vignette'], ['Tower', 'a framed letterhead: wide vignette with sky, ribbon, swash monogram, two-line tagline, mark'], ['Skyscraper', 'the full plate: cross-hatched tower with shadows, smoke and figures, double border with corner pieces, ribbon, swash monogram, tagline cartouche, red medallion']];
  return { headerBand, TIERS };
})();
const headerBand = HB.headerBand;
const initialsOf = t => String(t).replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 3).map(w => w[0].toUpperCase()).join('') || 'A';
export { headerBand, initialsOf, HB };
