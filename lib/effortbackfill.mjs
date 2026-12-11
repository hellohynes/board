// Step 2 of the board rebuild: promote each stream to an effort and attach cards to it (bin/efforts-backfill.mjs).
// planBackfill only reads. applyBackfill writes in one transaction and is safe to run twice: it creates what is missing and never
// changes a link a card already has. One event is written per bulk change.
import { addEvent } from './db.mjs';
import { lastActivity } from './efforts.mjs';
import { CATCH_ALL_STREAM, METHODS, TRACKER, foldedTaskIds, planPlacement } from './effortlink.mjs';

const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };

// What apply would do on this store. `now` stamps new effort rows.
export function planBackfill(db, { now = new Date() } = {}) {
  const at = now.toISOString();
  const streams = db.prepare('SELECT id, name, status, description, next, data FROM streams ORDER BY id').all();
  const tasks = db.prepare('SELECT id, stream_id, effort_id, title, ref, stage_id, archived_at, updated_at, data FROM tasks ORDER BY id').all();
  const prs = db.prepare('SELECT task_id, repo, n FROM prs').all();
  const have = new Set(db.prepare('SELECT id FROM efforts').all().map(e => e.id));

  const efforts = streams.filter(s => s.id !== CATCH_ALL_STREAM && !have.has(s.id))
    .map(s => ({ id: s.id, stream_id: s.id, title: s.name || s.id, status: null, created_at: at, source: 'backfill', parent_id: null }));

  const { placed, unplaced } = planPlacement({ streams, tasks, prs });
  const links = [...placed].filter(([, p]) => p.method !== 'stored').map(([taskId, p]) => ({ taskId, effortId: p.effortId, method: p.method }));
  const counts = Object.fromEntries(METHODS.map(m => [m, links.filter(l => l.method === m).length]));

  // The tracking effort: one parent and a sub-effort per step. Existing rows are left as they are.
  const tracker = [];
  if (streams.some(s => s.id === TRACKER.stream)) {
    if (!have.has(TRACKER.id)) tracker.push({ id: TRACKER.id, stream_id: TRACKER.stream, title: TRACKER.title, status: null, created_at: at, source: 'backfill', parent_id: null });
    TRACKER.steps.forEach(([title, status], i) => {
      const id = `${TRACKER.id}-${i + 1}`;
      if (!have.has(id)) tracker.push({ id, stream_id: TRACKER.stream, title, status, created_at: at, source: 'backfill', parent_id: TRACKER.id });
    });
  }

  // The cards nobody can place. Older rounds that are folded away and archived cards are counted, not listed: nobody sees them.
  const folded = foldedTaskIds(tasks);
  const stage = new Map(db.prepare('SELECT id, name FROM stages').all().map(s => [s.id, s.name]));
  const touch = db.prepare(`SELECT MAX(at) AS at FROM (SELECT at FROM events WHERE task_id = @id AND shadow = 0 UNION ALL SELECT at FROM replies WHERE task_id = @id
    UNION ALL SELECT at FROM inbox WHERE task_id = @id)`);
  const list = unplaced.filter(t => !t.archived_at && !folded.has(t.id)).map(t => ({
    id: t.id, title: t.title || t.id, column: stage.get(t.stage_id) || t.stage_id || '',
    lastActivity: lastActivity(parse(t.data, {}) || {}, t.updated_at, [touch.get({ id: t.id }).at]),
  })).sort((a, b) => String(b.lastActivity || '').localeCompare(String(a.lastActivity || '')) || a.id.localeCompare(b.id));
  return {
    efforts, tracker, links, counts, unplaced: list,
    hidden: { archived: unplaced.filter(t => t.archived_at).length, folded: unplaced.filter(t => !t.archived_at && folded.has(t.id)).length },
    alreadyLinked: tasks.filter(t => t.effort_id).length, cards: tasks.length,
  };
}

// Writes the plan. Run it right after planBackfill on the same open connection.
export function applyBackfill(db, plan, { now = new Date() } = {}) {
  const at = now.toISOString();
  const insEffort = db.prepare('INSERT INTO efforts (id, stream_id, title, status, created_at, source, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING');
  const link = db.prepare('UPDATE tasks SET effort_id = ? WHERE id = ? AND effort_id IS NULL');
  const event = (facts) => addEvent(db, { at, actor: 'backfill', kind: 'note', facts }, 'efforts-backfill');
  const done = { efforts: 0, tracker: 0, linked: 0 };
  db.exec('BEGIN');
  try {
    for (const e of plan.efforts) done.efforts += Number(insEffort.run(e.id, e.stream_id, e.title, e.status, e.created_at, e.source, e.parent_id).changes);
    for (const e of plan.tracker) done.tracker += Number(insEffort.run(e.id, e.stream_id, e.title, e.status, e.created_at, e.source, e.parent_id).changes);
    for (const l of plan.links) done.linked += Number(link.run(l.effortId, l.taskId).changes);
    if (done.efforts) event(`Promoted ${done.efforts} streams to efforts (the effort id is the stream id).`);
    if (done.tracker) event(`Created the ${TRACKER.id} effort with ${done.tracker - 1} sub-efforts, one per step of the build order.`);
    if (done.linked) event(`Attached ${done.linked} cards to efforts: ${METHODS.map(m => `${m} ${plan.links.filter(l => l.method === m).length}`).join(', ')}.`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return done;
}

// ---- the dry-run report ----
const cell = v => String(v ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
const METHOD_NOTE = {
  stream: 'the card row names a real stream', 'stream-field': "the card's own stream field names a real stream (the row column is empty)",
  pr: 'a PR on the card that other cards file under one effort', ticket: 'a ticket key the card shares with exactly one effort',
  folder: 'the decision folder base name or card id matches exactly one effort id',
};
export function renderReport(plan, { dbFile = '', at = new Date() } = {}) {
  const out = [];
  out.push('# Step 2 dry run: efforts backfill', '', `Run ${at.toISOString()} against ${dbFile || 'the store'} (read only; nothing was written).`, '');
  out.push('## What apply would do', '');
  out.push(`- Create ${plan.efforts.length} efforts, one per stream (id = stream id).`);
  out.push(`- Create the tracking effort ${TRACKER.id} with ${plan.tracker.filter(e => e.parent_id).length} sub-efforts (${plan.tracker.length} rows).`);
  out.push(`- Attach ${plan.links.length} of ${plan.cards} cards to an effort (${plan.alreadyLinked} already linked, kept as they are).`);
  out.push(`- Leave ${plan.unplaced.length} live cards unplaced, for the Unassigned list (${plan.hidden.archived} archived and ${plan.hidden.folded} older rounds are left out of that list).`, '');
  out.push('## Cards attached, by method', '', '| Method | Cards | Rule |', '| --- | --- | --- |');
  for (const m of METHODS) out.push(`| ${m} | ${plan.counts[m]} | ${METHOD_NOTE[m]} |`);
  out.push('', `## Unplaced live cards (${plan.unplaced.length})`, '', 'No fact places these. A card that two efforts both match is here too. You assign or archive each one.', '');
  out.push('| Card | Title | Column | Last activity |', '| --- | --- | --- | --- |');
  for (const u of plan.unplaced) out.push(`| ${cell(u.id)} | ${cell(u.title)} | ${cell(u.column)} | ${cell(u.lastActivity || 'none')} |`);
  out.push('');
  return out.join('\n');
}
