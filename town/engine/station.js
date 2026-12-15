// Station geometry shared by the scene and its tests (pure, no imports).
// A buffer stop's posts and beam. `b.dir` is the unit vector from the track into the stop; the beam lies across the
// track. rotY is for three's rotateY on a box whose long side is along z (the east-west stop's beam).
export function bufferStopParts(b, half = 0.72) {
  const [dx, dz] = b.dir, ax = -dz, az = dx;
  return { posts: [-half, half].map(s => [b.x + ax * s, b.z + az * s]), beam: { at: [b.x, b.z], across: [ax, az], rotY: Math.atan2(-dz, dx) } };
}
