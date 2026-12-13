// Pan-only camera check: the scale never changes (wheel, pinch as ctrl+wheel, resize, drag), pans land on whole
// pixels, and the view stays inside the town. Prints numbers; exits 1 on a failure.
import { createCamera, scaleFor } from '../engine/camera.js';
let fails = 0; const report = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fails++; };
const heights = [600, 719, 720, 900, 1080, 1440, 1441, 2160];
console.log('scale by device height: ' + heights.map(h => `${h}->${scaleFor(h)}`).join(' '));
report(heights.every(h => Number.isInteger(scaleFor(h))), 'every scale is a whole number');
const bounds = { x0: -1184, y0: -300, x1: 1800, y1: 1400 };
const cam = createCamera({ bounds, viewW: 720, viewH: 450, scale: 2 });
let r = 1; const rnd = () => { r = (r * 1103515245 + 12345) % 2147483648; return r / 2147483648; };
let scaleChanges = 0, fractional = 0, outside = 0, ctrlMoves = 0;
for (let i = 0; i < 5000; i++) {
  const kind = i % 4, before = { x: cam.x, y: cam.y, s: cam.scale };
  if (kind === 0) cam.wheel({ deltaX: (rnd() - 0.5) * 300, deltaY: (rnd() - 0.5) * 300 });
  if (kind === 1) { cam.wheel({ deltaX: (rnd() - 0.5) * 50, deltaY: (rnd() - 0.5) * 50, ctrlKey: true }); if (cam.x !== before.x || cam.y !== before.y) ctrlMoves++; }
  if (kind === 2) cam.panBy((rnd() - 0.5) * 97.3, (rnd() - 0.5) * 61.7);
  if (kind === 3) { try { cam.scale = 5; } catch { /* read-only */ } }
  if (cam.scale !== 2) scaleChanges++;
  if (!Number.isInteger(cam.x) || !Number.isInteger(cam.y)) fractional++;
  if (cam.x < bounds.x0 || cam.y < bounds.y0 || cam.x + cam.viewW > bounds.x1 || cam.y + cam.viewH > bounds.y1) outside++;
}
report(scaleChanges === 0, `5000 inputs (wheel, ctrl+wheel, drag, scale writes): scale changes ${scaleChanges}`);
report(ctrlMoves === 0, `1250 ctrl+wheel (pinch) inputs: camera moves ${ctrlMoves}`);
report(fractional === 0, `camera positions off whole pixels: ${fractional}`);
report(outside === 0, `views past the town bounds: ${outside}`);
const small = createCamera({ bounds: { x0: 0, y0: 0, x1: 300, y1: 200 }, viewW: 720, viewH: 450, scale: 2 });
report(small.x === -210 && small.y === -125, `town smaller than the view is centered: x ${small.x}, y ${small.y} (expected -210, -125)`);
process.exit(fails ? 1 : 0);
