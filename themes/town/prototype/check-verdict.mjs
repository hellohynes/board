// Turns a check's result tree into an exit decision. Used by check-3d.mjs and check-network.mjs; no browser, so it can be
// unit tested (town/checks/frontier-checks.test.mjs).
//
// A required check is a `pass` flag: `x.pass === false` fails the path `x`; `x.pass = { a: false }` fails `x.a`
// (so world.pass.banks is `world.banks`). Failures the town already carries go in an explicit known list: they are
// reported on their own and do not fail the run. Any other false check does. A known failure that now passes is
// reported as fixed so the list can shrink.

// Every check flag in the tree, as { path: boolean }.
export function checkFlags(out) {
  const flags = {};
  const walk = (v, path) => {
    if (!v || typeof v !== 'object') return;
    if (path && typeof v.pass === 'boolean') flags[path] = v.pass;
    if (v.pass && typeof v.pass === 'object') for (const [k, ok] of Object.entries(v.pass)) if (typeof ok === 'boolean') flags[path ? `${path}.${k}` : k] = ok;
    for (const [k, x] of Object.entries(v)) if (k !== 'pass') walk(x, path ? `${path}.${k}` : k);
  };
  walk(out, '');
  return flags;
}

export const failedChecks = out => Object.entries(checkFlags(out)).filter(([, ok]) => !ok).map(([p]) => p).sort();

export function judge(out, known = [], { strict = false } = {}) {
  const flags = checkFlags(out), failed = failedChecks(out), knownSet = new Set(strict ? [] : known);
  const fresh = failed.filter(p => !knownSet.has(p)), carried = failed.filter(p => knownSet.has(p));
  const fixed = strict ? [] : known.filter(p => flags[p] === true); // a part that did not run is neither failed nor fixed
  return { ok: fresh.length === 0, fresh, known: carried, fixed };
}

export const reportJudgement = (name, j) => [
  ...j.fresh.map(p => `${name}: FAIL ${p}`),
  ...j.known.map(p => `${name}: known failure ${p} (does not fail the run)`),
  ...j.fixed.map(p => `${name}: known failure ${p} now passes, remove it from the known list`),
  `${name}: ${j.ok ? 'ok' : 'FAILED'}`,
].join('\n');

// check-3d: what the town already fails (saved in check-3d-results.json at round 7). Anything not here fails the run.
export const KNOWN_3D = ['world.banks', 'bridges.ada', 'bridges.tools'];

// check-network: per region, the four conditions the check states, from the region's measured numbers.
export const networkPass = r => ({ axisRuns: r.maxAxisRunM <= 9, platIntrusions: r.platIntrusions === 0, railRoadClear: r.railRoadMinM >= 3.25, singleCrossings: !r.multiCross.length });
// The sample's regions fail these today (roads that run along a grid axis, roads and rails through another town's plat).
export const KNOWN_NETWORK = ['regions.ada.platIntrusions', 'regions.dialpad.axisRuns', 'regions.dialpad.platIntrusions', 'regions.tools.axisRuns', 'regions.tools.platIntrusions'];
