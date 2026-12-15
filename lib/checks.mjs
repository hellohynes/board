// Counts a PR's status check rollup (gh statusCheckRollup) as { pass, fail, pending }.
// A check name can have several runs for one head commit (a workflow re-run, a superseded run cancelled on purpose), so the runs are
// grouped by name and the latest run that actually ran decides: a cancelled or skipped run never fails a check, and an older failure
// does not count once a newer run of the same check passed. A name whose only runs were cancelled or skipped counts as passing.
const FAIL = new Set(['FAILURE', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED', 'ERROR']);
const IGNORED = new Set(['CANCELLED', 'SKIPPED', 'STALE']);
const PASS = new Set(['SUCCESS', 'NEUTRAL']);
const stamp = x => { const t = Date.parse(x.completedAt || x.startedAt || ''); return Number.isNaN(t) ? 0 : t; };
const nameOf = x => `${x.workflowName || ''}/${x.name || x.context || ''}`;

export function countChecks(rollup) {
  const groups = new Map();
  (rollup || []).forEach((x, i) => { const k = nameOf(x); if (!groups.has(k)) groups.set(k, []); groups.get(k).push({ x, i }); });
  const c = { pass: 0, fail: 0, pending: 0 };
  for (const runs of groups.values()) {
    runs.sort((a, b) => stamp(b.x) - stamp(a.x) || b.i - a.i); // newest first; the later entry wins a tie
    const verdict = x => {
      const v = String(x.conclusion || x.state || '').toUpperCase(), done = x.status ? String(x.status).toUpperCase() === 'COMPLETED' : true;
      if (!done || !v || v === 'PENDING' || v === 'EXPECTED') return 'pending';
      if (FAIL.has(v)) return 'fail';
      if (PASS.has(v) || IGNORED.has(v)) return IGNORED.has(v) ? 'ignored' : 'pass';
      return 'fail';
    };
    const decisive = runs.map(r => verdict(r.x)).find(v => v !== 'ignored');
    c[decisive || 'pass'] += 1;
  }
  return c;
}
