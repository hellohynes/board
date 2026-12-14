// Generates a region's terrain off the main thread and hands the buffers back without copying.
import { generateTerrain } from '../engine/terrain-gen.js';
self.onmessage = e => {
  try {
    const t = generateTerrain(e.data.layout);
    self.postMessage({ id: e.data.id, terrain: t }, [t.data.buffer, t.color.buffer, t.fields.buffer, t.flow.buffer]);
  } catch (err) { self.postMessage({ id: e.data.id, error: err.message }); }
};
