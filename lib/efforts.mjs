// Efforts: the high-level list behind the Efforts view, one entry per stream for now.
//
// A stream is an ongoing area of effort and a task is the work inside it, so this first pass treats
// the stream itself as the effort (the `efforts` table and tasks.effort_id are there for a later slice
// that splits a stream into real efforts). Everything here is read from the store: no gh, jira or hc
// calls, so the same store always gives the same list.
const DAY = 864e5;

// How far back an event still counts as activity on an effort.
export const EFFORT_WINDOW_DAYS = 14;
// A PR is open work while GitHub says it is open, approved or has changes requested.
// ('draft' is still open work at GitHub but the store only records these three plus merged/closed.)
export const OPEN_PR_STATES = ['open', 'approved', 'changes'];

// The first-pass score, NOT final: it ranks what is moving and what is piling up.
//   events   one per event in the window (the stream is being worked)
//   tasks    x2 (open work is worth more than a passing event)
//   PRs      x3 (a PR is a task that is nearly out the door)
//   waiting  x4 (something waits on the user: the heaviest thing there is)
// The weights are a starting point to tune against real use.
export function effortScore({ events = 0, openTasks = 0, openPrs = 0, waiting = 0 } = {}) {
  return events + 2 * openTasks + 3 * openPrs + 4 * waiting;
}

const time = s => { const t = Date.parse(s || ''); return isNaN(t) ? 0 : t; };
const byStageThenRecency = (a, b) => (a.sort - b.sort) || (time(b.updatedAt) - time(a.updatedAt)) || String(a.id).localeCompare(String(b.id));

// Every stream as an effort with its counts, score, rank and tasks.
// A stream with no tasks and no events is only kept while it is active (an empty but live effort);
// paused/done/blocked shells with nothing in them are left out. Tasks are every non-archived task of
// the stream (done ones included, last by stage order) so the drill shows the whole effort, while the
// counts only look at open work.
export function buildEfforts(db, { now = new Date(), days = EFFORT_WINDOW_DAYS } = {}) {
  if (!db) return [];
  const at = now instanceof Date ? now : new Date(now);
  const cutoff = new Date(at.getTime() - days * DAY).toISOString();
  const streams = db.prepare('SELECT id, name, status FROM streams ORDER BY name, id').all();
  if (!streams.length) return [];
  const stageById = new Map(db.prepare('SELECT id, name, kind, sort FROM stages').all().map(s => [s.id, s]));
  const isDone = t => (stageById.get(t.stage_id) || {}).kind === 'done';
  const isWaiting = t => (stageById.get(t.stage_id) || {}).kind === 'waiting';

  // Events in the window, filed under their own stream ref or the stream of the task they name.
  const eventCount = new Map();
  for (const e of db.prepare(`SELECT COALESCE(e.stream_id, t.stream_id) AS stream_id, COUNT(*) AS n
    FROM events e LEFT JOIN tasks t ON t.id = e.task_id
    WHERE e.at >= ? GROUP BY 1`).all(cutoff)) {
    if (e.stream_id) eventCount.set(e.stream_id, Number(e.n));
  }

  const tasksByStream = new Map();
  for (const t of db.prepare('SELECT id, stream_id, stage_id, title, status, owner, updated_at FROM tasks WHERE archived_at IS NULL ORDER BY id').all()) {
    if (!t.stream_id) continue; // a task with no stream belongs to no effort
    if (!tasksByStream.has(t.stream_id)) tasksByStream.set(t.stream_id, []);
    tasksByStream.get(t.stream_id).push(t);
  }
  const prsByTask = new Map();
  for (const p of db.prepare(`SELECT task_id, state FROM prs WHERE state IN (${OPEN_PR_STATES.map(() => '?').join(', ')})`).all(...OPEN_PR_STATES)) {
    if (!prsByTask.has(p.task_id)) prsByTask.set(p.task_id, []);
    prsByTask.get(p.task_id).push(p.state);
  }

  const efforts = [];
  for (const s of streams) {
    const tasks = tasksByStream.get(s.id) || [];
    const open = tasks.filter(t => !isDone(t));
    const events = eventCount.get(s.id) || 0;
    if (!tasks.length && !events && s.status !== 'active') continue;
    const waiting = open.filter(isWaiting).length;
    const openPrs = open.reduce((n, t) => n + (prsByTask.get(t.id) || []).length, 0);
    const counts = { events, openTasks: open.length, openPrs, waiting };
    efforts.push({
      id: s.id, name: s.name || s.id, status: s.status || null,
      counts, score: effortScore(counts), rank: 0,
      tasks: tasks.map(t => {
        const stage = stageById.get(t.stage_id) || null;
        return { id: t.id, title: t.title || t.id, stage: stage ? stage.name : (t.stage_id || ''), status: t.status || '', owner: t.owner || null, updatedAt: t.updated_at || null, sort: stage ? Number(stage.sort) : 9999 };
      }).sort(byStageThenRecency).map(({ sort, ...t }) => t),
    });
  }
  // Higher score first; a tie keeps the list stable by name then id.
  efforts.sort((a, b) => (b.score - a.score) || a.name.localeCompare(b.name) || String(a.id).localeCompare(String(b.id)));
  efforts.forEach((e, i) => { e.rank = i; });
  return efforts;
}
