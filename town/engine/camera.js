// Fixed isometric camera: pan only. The scale is a whole number picked once from the window's
// height in device pixels; there is no zoom, so pixels stay square.

export function scaleFor(deviceHeight) {
  return deviceHeight < 720 ? 1 : deviceHeight <= 1440 ? 2 : 3;
}

// bounds: world rect in art pixels { x0, y0, x1, y1 }; view size in art pixels.
export function createCamera({ bounds, viewW, viewH, scale }) {
  const cam = { x: 0, y: 0, viewW, viewH, scale, bounds };
  Object.defineProperty(cam, 'scale', { value: scale, writable: false, enumerable: true });

  const clampAxis = (pos, lo, hi, view) => (hi - lo <= view ? Math.round(lo - (view - (hi - lo)) / 2) : Math.min(Math.max(pos, lo), hi - view));
  cam.clamp = () => {
    cam.x = clampAxis(Math.round(cam.x), cam.bounds.x0, cam.bounds.x1, cam.viewW);
    cam.y = clampAxis(Math.round(cam.y), cam.bounds.y0, cam.bounds.y1, cam.viewH);
  };
  cam.panBy = (dx, dy) => { cam.x += Math.round(dx); cam.y += Math.round(dy); cam.clamp(); };
  cam.centerOn = (wx, wy) => { cam.x = Math.round(wx - cam.viewW / 2); cam.y = Math.round(wy - cam.viewH / 2); cam.clamp(); };
  cam.resize = (w, h) => { cam.viewW = w; cam.viewH = h; cam.clamp(); };
  cam.setBounds = b => { cam.bounds = b; cam.clamp(); };
  // A wheel or trackpad gesture pans. A pinch arrives as a ctrl+wheel; it is ignored, not turned into zoom.
  cam.wheel = ({ deltaX = 0, deltaY = 0, ctrlKey = false }) => { if (!ctrlKey) cam.panBy(deltaX / cam.scale, deltaY / cam.scale); };
  cam.clamp();
  return cam;
}
