// Step 2 of the board rebuild: promote each stream to an effort and attach the cards whose own stream names one (bin/efforts-backfill.mjs).
// planBackfill only reads. applyBackfill writes in one transaction and is safe to run twice: it creates what is missing and never changes a
// link a card already has. Only a card's own stream (or an explicit move) is stored; a PR, ticket or folder fact becomes a read-time suggestion.
// One event is written per bulk change.
import { addEvent } from './db.mjs';
import { checkAliases, loadAliases } from './effortalias.mjs';
import { unassignedRows } from './efforts.mjs';
import { CATCH_ALL_STREAM, MOVES, SUGGEST_METHODS, STORE_METHODS, TRACKER, planPlacement } from './effortlink.mjs';

// One effort per stream; its id is the stream id, or the canonical id when the stream is an alias (the effort keeps the stream as its stream).
// When both streams of an alias pair exist, the canonical stream's effort stands for both. Rows for ids in `have` are never made again.
// streams: [{ id, name }]; aliases: Map of alias -> canonical id. Shared with the stream-file ingest (lib/streamingest.mjs), which makes the same rows.
export function streamEfforts({ streams, aliases, have, at, source = 'backfill' }) {
  const streamIds = new Set(streams.map(s => s.id));
  const efforts = [];
  for (const s of streams) {
    if (s.id === CATCH_ALL_STREAM) continue;
    const canon = aliases.get(s.id);
    if (canon && streamIds.has(canon)) continue;
    const id = canon || s.id;
    if (have.has(id) || efforts.some(e => e.id === id)) continue;
    efforts.push({ id, stream_id: s.id, title: s.name || s.id, status: null, created_at: at, source, parent_id: null });
  }
  return efforts;
}

const INSERT_EFFORT = 'INSERT INTO efforts (id, stream_id, title, status, created_at, source, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING';
// Inserts effort rows; an id that exists is left as it is. -> the number of rows made.
export function insertEfforts(db, rows) {
  const ins = db.prepare(INSERT_EFFORT);
  return rows.reduce((n, e) => n + Number(ins.run(e.id, e.stream_id, e.title, e.status, e.created_at, e.source, e.parent_id).changes), 0);
}

// What apply would do on this store. `now` stamps new effort rows; `aliases` is [[alias, canonical], ...] on top of the stored ones.
export function planBackfill(db, { now = new Date(), aliases: given = [] } = {}) {
  const at = now.toISOString();
  const streams = db.prepare('SELECT id, name, status, description, next, data FROM streams ORDER BY id').all();
  const tasks = db.prepare('SELECT id, stream_id, effort_id, stage_id, title, ref, source, archived_at, updated_at, data FROM tasks ORDER BY id').all();
  const prs = db.prepare('SELECT task_id, repo, n FROM prs').all();
  const have = new Set(db.prepare('SELECT id FROM efforts').all().map(e => e.id));
  const haveRows = db.prepare('SELECT id, stream_id FROM efforts').all();

  const aliases = loadAliases(db);
  for (const [alias, canon] of given) {
    if (aliases.has(alias) && aliases.get(alias) !== canon) throw new Error(`"${alias}" is already an alias of "${aliases.get(alias)}"; it will not be changed to "${canon}"`);
    aliases.set(alias, canon);
  }

  // One effort per stream; its id is the stream id, or the canonical id when the stream is an alias (the effort keeps the stream as its stream).
  const efforts = streamEfforts({ streams, aliases, have, at });
  const effortList = [...haveRows, ...efforts.map(e => ({ id: e.id, stream_id: e.stream_id }))];
  const bad = checkAliases([...aliases], new Set(effortList.map(e => e.id)));
  if (bad) throw new Error(bad);
  const newAliases = [...aliases].filter(([alias]) => !loadAliases(db).has(alias));

  const placement = planPlacement({ streams, tasks, prs, efforts: effortList, aliases, moves: MOVES });
  const streamOf = new Map(effortList.map(e => [e.id, e.stream_id || null]));
  const links = [...placement.placed].filter(([, p]) => p.method !== 'stored')
    .map(([taskId, p]) => ({ taskId, effortId: p.effortId, method: p.method, streamId: streamOf.get(p.effortId) }));
  const counts = Object.fromEntries(STORE_METHODS.map(m => [m, links.filter(l => l.method === m).length]));

  // The tracking effort: one parent and a sub-effort per step. Existing rows are left as they are.
  const tracker = [];
  if (streams.some(s => s.id === TRACKER.stream)) {
    if (!have.has(TRACKER.id)) tracker.push({ id: TRACKER.id, stream_id: TRACKER.stream, title: TRACKER.title, status: null, created_at: at, source: 'backfill', parent_id: null });
    TRACKER.steps.forEach(([title, status], i) => {
      const id = `${TRACKER.id}-${i + 1}`;
      if (!have.has(id)) tracker.push({ id, stream_id: TRACKER.stream, title, status, created_at: at, source: 'backfill', parent_id: TRACKER.id });
    });
  }

  // What stays in Unassigned, in its three groups. Older rounds folded away and archived cards are counted, not listed: nobody sees them.
  const rows = unassignedRows(db, { ...placement, efforts: effortList, tasks });
  const shown = new Set(rows.map(r => r.cardId));
  const left = placement.unassigned;
  const groups = { suggested: rows.filter(r => r.group === 'suggested'), done: rows.filter(r => r.group === 'done'), other: rows.filter(r => r.group === 'other') };
  return {
    efforts, tracker, aliases: newAliases, links, counts, groups,
    conflicts: rows.filter(r => r.conflict),
    suggestedBy: Object.fromEntries(SUGGEST_METHODS.map(m => [m, groups.suggested.filter(r => placement.suggested.get(r.cardId).method === m).length])),
    hidden: { archived: left.filter(t => t.archived_at).length, folded: left.filter(t => !t.archived_at && !shown.has(t.id)).length },
    alreadyLinked: tasks.filter(t => t.effort_id).length, cards: tasks.length,
  };
}

// Writes the plan. Run it right after planBackfill on the same open connection.
export function applyBackfill(db, plan, { now = new Date() } = {}) {
  const at = now.toISOString();
  const insAlias = db.prepare('INSERT INTO effort_aliases (alias, effort_id) VALUES (?, ?) ON CONFLICT(alias) DO NOTHING');
  // A card is linked once: a link a person (or an earlier run) set is never overwritten. The stream column is filled when empty; an explicit move sets it.
  const link = db.prepare('UPDATE tasks SET effort_id = ?, stream_id = COALESCE(stream_id, ?) WHERE id = ? AND effort_id IS NULL');
  const move = db.prepare('UPDATE tasks SET effort_id = ?, stream_id = COALESCE(?, stream_id) WHERE id = ? AND effort_id IS NULL');
  const event = (facts) => addEvent(db, { at, actor: 'backfill', kind: 'note', facts }, 'efforts-backfill');
  const done = { efforts: 0, tracker: 0, aliases: 0, linked: 0, byMethod: Object.fromEntries(STORE_METHODS.map(m => [m, 0])) };
  db.exec('BEGIN');
  try {
    done.efforts += insertEfforts(db, plan.efforts);
    done.tracker += insertEfforts(db, plan.tracker);
    for (const [alias, canon] of plan.aliases) done.aliases += Number(insAlias.run(alias, canon).changes);
    for (const l of plan.links) {
      const n = Number((l.method === 'moved' ? move : link).run(l.effortId, l.streamId, l.taskId).changes);
      done.linked += n; done.byMethod[l.method] += n;
    }
    if (done.efforts) event(`Promoted ${done.efforts} streams to efforts (the effort id is the stream id, or the canonical id of an alias pair).`);
    if (done.aliases) event(`Stored ${done.aliases} effort aliases: ${plan.aliases.map(([a, c]) => `${a} -> ${c}`).join(', ')}.`);
    if (done.tracker) event(`Created the ${TRACKER.id} effort with ${done.tracker - 1} sub-efforts, one per step of the build order.`);
    if (done.linked) event(`Attached ${done.linked} cards to efforts by their own stream: ${STORE_METHODS.map(m => `${m} ${done.byMethod[m]}`).join(', ')}.`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return done;
}

// ---- the report ----
const cell = v => String(v ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
const STORE_NOTE = {
  stream: 'the card row names a real stream', 'stream-field': "the card's own stream field names a real stream (the row column is empty)",
  moved: 'moved by name: the card id or decision folder contains ask-ada-surface',
};
const SUGGEST_NOTE = {
  pr: 'a PR the card carries is also on cards of exactly one effort', ticket: 'a ticket key the card names is named by exactly one effort',
  folder: 'the decision folder base name or card id matches exactly one effort id',
};
const via = r => [r.source ? `source ${r.source}` : '', r.openedBy ? `opened by ${r.openedBy}` : ''].filter(Boolean).join(', ') || 'unknown';

export function renderReport(plan, { dbFile = '', at = new Date(), aliasArgs = [] } = {}) {
  const out = [];
  const total = Object.values(plan.counts).reduce((a, b) => a + b, 0);
  out.push('# Step 2 dry run: efforts backfill (round 2)', '', `Run ${at.toISOString()} against ${dbFile || 'the store'} (read only; nothing was written).`, '');
  if (aliasArgs.length) out.push(`Aliases applied to this plan: ${aliasArgs.map(([a, c]) => `${a} -> ${c}`).join(', ')}.`, '');
  out.push('## What apply would do', '');
  out.push(`- Create ${plan.efforts.length} efforts, one per stream (id = stream id, or the canonical id of an alias pair).`);
  out.push(`- Store ${plan.aliases.length} aliases.`);
  out.push(`- Create the tracking effort ${TRACKER.id} with ${plan.tracker.filter(e => e.parent_id).length} sub-efforts (${plan.tracker.length} rows).`);
  out.push(`- Store ${total} of ${plan.cards} card links, only for cards whose own stream names an effort (${plan.alreadyLinked} already linked, kept as they are). It also fills tasks.stream_id when empty.`);
  const g = plan.groups;
  out.push(`- Leave ${g.suggested.length + g.done.length + g.other.length} live cards in Unassigned: ${g.suggested.length} with a suggested effort, ${g.done.length} likely done, ${g.other.length} everything else (${plan.conflicts.length} of those are conflicts). ${plan.hidden.archived} archived cards and ${plan.hidden.folded} older rounds are left out of the list.`, '');
  out.push('## Stored by method', '', '| Method | Cards | Rule |', '| --- | --- | --- |');
  for (const m of STORE_METHODS) out.push(`| ${m} | ${plan.counts[m]} | ${STORE_NOTE[m]} |`);
  out.push('', '## Suggested only (not stored)', '', '| Method | Cards | Rule |', '| --- | --- | --- |');
  for (const m of SUGGEST_METHODS) out.push(`| ${m} | ${plan.suggestedBy[m]} | ${SUGGEST_NOTE[m]} |`);

  out.push('', `## Conflicts (${plan.conflicts.length})`, '', 'The card names one effort by its own stream, and a PR or ticket names a different one. Nothing is stored; the card stays in Unassigned.', '');
  out.push('| Card | Title | Stream says | Fact says | Why |', '| --- | --- | --- | --- | --- |');
  for (const r of plan.conflicts) out.push(`| ${cell(r.cardId)} | ${cell(r.title)} | ${cell(r.conflict.stream.effortId)} (${r.conflict.stream.via}) | ${cell(r.conflict.fact.effortId)} | ${cell(r.conflict.fact.reason)} |`);

  out.push('', `## Unassigned: suggested effort (${g.suggested.length})`, '', 'Accept in a batch on the Efforts page. Nothing here is stored.', '');
  out.push('| Card | Title | Suggested effort | Reason | Created by |', '| --- | --- | --- | --- | --- |');
  for (const r of g.suggested) out.push(`| ${cell(r.cardId)} | ${cell(r.title)} | ${cell(r.suggestion.effortId)} | ${cell(r.suggestion.reason)} | ${cell(via(r))} |`);
  out.push('', `## Unassigned: likely done (${g.done.length})`, '', 'Archive in a batch after you look. Nothing is archived by the backfill.', '');
  out.push('| Card | Title | Column | Reason | Created by |', '| --- | --- | --- | --- | --- |');
  for (const r of g.done) out.push(`| ${cell(r.cardId)} | ${cell(r.title)} | ${cell(r.stage)} | ${cell(r.finished)} | ${cell(via(r))} |`);
  out.push('', `## Unassigned: everything else (${g.other.length})`, '', 'Assign or archive each one.', '');
  out.push('| Card | Title | Column | Last activity | Created by |', '| --- | --- | --- | --- | --- |');
  for (const r of g.other) out.push(`| ${cell(r.cardId)} | ${cell(r.title)} | ${cell(r.stage)} | ${cell(r.activityAt || 'none')} | ${cell(via(r))} |`);
  out.push('');
  return out.join('\n');
}

// The few lines apply prints when it is done: what it wrote and what is left for a person. `after` is a plan made after the write.
export function renderApplied(done, after, { backup = '' } = {}) {
  const g = after.groups;
  const lines = [];
  if (backup) lines.push(`backup: ${backup}`);
  lines.push(`efforts created: ${done.efforts} (+ ${done.tracker} tracking rows), aliases stored: ${done.aliases}`);
  lines.push(`cards linked: ${done.linked} (${STORE_METHODS.map(m => `${m} ${done.byMethod[m]}`).join(', ')})`);
  lines.push(`left in Unassigned: ${g.suggested.length + g.done.length + g.other.length} (suggested ${g.suggested.length}, likely done ${g.done.length}, everything else ${g.other.length})`);
  lines.push(`conflicts (two facts disagree): ${after.conflicts.length}`);
  for (const r of after.conflicts) lines.push(`  ${r.cardId}: stream says ${r.conflict.stream.effortId}; ${r.conflict.fact.reason} -> ${r.conflict.fact.effortId}`);
  return lines.join('\n');
}
