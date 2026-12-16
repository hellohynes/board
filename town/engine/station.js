// Station geometry shared by the scene and its tests (pure, no imports).
// A buffer stop's posts and beam. `b.dir` is the unit vector from the track into the stop; the beam lies across the
// track. rotY is for three's rotateY on a box whose long side is along z (the east-west stop's beam).
// The stop stands on the track side of the stop point: its face is at the point, so a concourse or wall that starts there
// is not overlapped by the posts and beam (0.14 m clears the beam's half thickness).
export function bufferStopParts(b, half = 0.72, back = 0.14) {
  const [dx, dz] = b.dir, ax = -dz, az = dx, cx = b.x - dx * back, cz = b.z - dz * back;
  return { posts: [-half, half].map(s => [cx + ax * s, cz + az * s]), beam: { at: [cx, cz], across: [ax, az], rotY: Math.atan2(-dz, dx) } };
}
