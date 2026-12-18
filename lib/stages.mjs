// Stages (the board's columns) as editable data: list, upsert and remove, with the same rules the server enforces.
// The `kind` is the semantic label automation targets; the name, order and color are free. Ids are stable: a rename keeps the id,
// so saved layouts, cards' `col` and the store's stage_id keep pointing at the same stage.
import { DEFAULT_STAGES } from './db.mjs';

// The kinds automation knows: one per default stage (todo, progress, blocked, review, done).
export const STAGE_KINDS = [...new Set(DEFAULT_STAGES.map(s => s.kind))];
// A new stage gets its kind's color unless it brings one.
export const KIND_COLOR = Object.fromEntries(DEFAULT_STAGES.map(s => [s.kind, s.color]));
export const STAGE_NAME_MAX = 60;
export const STAGE_ID_MAX = 40;

const toRow = r => ({ id: r.id, name: r.name, kind: r.kind, sort: Number(r.sort), color: r.color || null, builtin: !!r.builtin });

// The five defaults, in the same shape as stored rows (used when the board runs from files, no store).
export const defaultStages = () => DEFAULT_STAGES.map(s => ({ ...s, builtin: true }));

// Every stage, ordered by sort then id (a tie never depends on insertion order).
export const listStages = db => db.prepare('SELECT id, name, kind, sort, color, builtin FROM stages ORDER BY sort, id').all().map(toRow);

export const stageById = (db, id) => {
  const r = db.prepare('SELECT id, name, kind, sort, color, builtin FROM stages WHERE id = ?').get(String(id));
  return r ? toRow(r) : null;
};

// A readable id from a name: lowercase, words joined by "-", no accents or punctuation left over.
export function slugify(name) {
  const s = String(name || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, STAGE_ID_MAX).replace(/-+$/g, '');
  return s || 'stage';
}

// POST /api/stages: update the stage with this id, else add one (id from the name, unique). Returns { stage } or { error }.
export function upsertStage(db, { id, name, kind, sort } = {}) {
  const clean = String(name ?? '').trim().replace(/\s+/g, ' ');
  if (!clean) return { error: 'a stage needs a name' };
  if (clean.length > STAGE_NAME_MAX) return { error: `a stage name is at most ${STAGE_NAME_MAX} characters` };
  if (!STAGE_KINDS.includes(kind)) return { error: `unknown stage kind "${kind}" (use ${STAGE_KINDS.join(', ')})` };
  const existing = id ? db.prepare('SELECT id, sort FROM stages WHERE id = ?').get(String(id)) : null;
  const max = db.prepare('SELECT COALESCE(MAX(sort), 0) AS m FROM stages').get().m;
  const sortVal = Number.isFinite(Number(sort)) ? Math.trunc(Number(sort)) : existing ? Number(existing.sort) : max + 10;
  if (existing) {
    db.prepare('UPDATE stages SET name = ?, kind = ?, sort = ? WHERE id = ?').run(clean, kind, sortVal, existing.id);
    return { stage: stageById(db, existing.id) };
  }
  const base = slugify(clean);
  let sid = base, n = 2;
  while (db.prepare('SELECT 1 FROM stages WHERE id = ?').get(sid)) sid = `${base}-${n++}`;
  db.prepare('INSERT INTO stages (id, name, kind, sort, color, builtin) VALUES (?, ?, ?, ?, ?, 0)').run(sid, clean, kind, sortVal, KIND_COLOR[kind] || 'bold');
  return { stage: stageById(db, sid) };
}

// The stage a card sits in: the column the board derived for it (card_cols), else the stage it was stored in. One truth for every count and filter.
export const DERIVED_STAGE_SQL = "COALESCE((SELECT c.col FROM card_cols c JOIN stages g ON g.id = c.col WHERE c.task_id = t.id), t.stage_id)";

// DELETE /api/stages/<id>: only a custom stage no task sits in. The five built-in stages stay; the error says how many tasks keep a custom one.
export function removeStage(db, id) {
  const stage = db.prepare('SELECT id, name, builtin FROM stages WHERE id = ?').get(String(id));
  if (!stage) return { status: 404, error: `no stage with id "${id}"` };
  if (stage.builtin) return { status: 409, error: `"${stage.name}" is one of the five built-in stages and cannot be removed` };
  const n = db.prepare(`SELECT COUNT(*) AS n FROM tasks t WHERE ${DERIVED_STAGE_SQL} = ?`).get(stage.id).n;
  if (n) return { status: 409, error: `"${stage.name}" still holds ${n} task${n === 1 ? '' : 's'}; move ${n === 1 ? 'it' : 'them'} to another stage first` };
  db.prepare('DELETE FROM stages WHERE id = ?').run(stage.id);
  return { id: stage.id };
}

// Tasks per stage, for the page's remove reasons (one query, not one per stage).
export const stageTaskCounts = db => Object.fromEntries(db.prepare(`SELECT ${DERIVED_STAGE_SQL} AS stage_id, COUNT(*) AS n FROM tasks t GROUP BY 1`).all().map(r => [r.stage_id, r.n]));
