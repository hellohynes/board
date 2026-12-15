// The frontier sample's terrain worker: plans the sample from the snapshot and capability file, then generates its
// terrain. The plan carries functions (its built ground), so it is made here rather than posted.
import { generateTerrain } from '../../engine/terrain-gen.js';
import { planFrontier, frontierLayout } from '../../engine/frontier/plan.js';
self.onmessage = e => {
  try {
    const t = generateTerrain(frontierLayout(planFrontier(e.data.plan)));
    self.postMessage({ id: e.data.id, terrain: t }, [t.data.buffer, t.fields.buffer, t.flow.buffer, t.landA.buffer, t.landB.buffer, t.landC.buffer].filter(Boolean));
  } catch (err) { self.postMessage({ id: e.data.id, error: err.message }); }
};
