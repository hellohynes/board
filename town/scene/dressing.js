// Smoke: soft sprites rising from a chimney while a run is running on that lot (the baseline's addSmoke).
// The rest of the old dressing (trees, stones, reeds, grass) is now the baseline's own kit: see country.js.
import * as T from '../vendor/three/three.module.js';

// ---- smoke: soft sprites rising from a chimney while a run is running on that lot
let smokeTex = null;
export function createSmoke(group, sources) {
  smokeTex ||= (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const ctx = c.getContext('2d'), g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32); g.addColorStop(0, 'rgba(210,204,184,.44)'); g.addColorStop(0.45, 'rgba(200,198,183,.20)'); g.addColorStop(1, 'rgba(200,198,183,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, 64, 64); return new T.CanvasTexture(c); })();
  const puffs = [];
  for (const s of sources) for (let i = 0; i < 6; i++) { const sp = new T.Sprite(new T.SpriteMaterial({ map: smokeTex, transparent: true, depthWrite: false, opacity: 0.24 })); group.add(sp); puffs.push({ sp, s, i }); }
  return { update(t, reduced) { for (const { sp, s, i } of puffs) { const k = reduced ? 0.35 + i * 0.1 : (t * 0.16 + i / 6) % 1; sp.position.set(s.at[0] + k * 0.78, s.at[1] + k * 2.05, s.at[2] + k * 0.19); sp.scale.setScalar(0.36 + k * 1.12); sp.material.opacity = 0.32 * (1 - k); } } };
}
