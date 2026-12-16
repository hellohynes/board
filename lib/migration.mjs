// The one-time move onto the board model, as data plus a runner. Every change goes through runOp as a person's operation (actor
// "migration (approved by Joshua)"), so each one is an event with a reason and can be undone from History.
//   1. effort `town` (area dialpad) and its items
//   2. the 18 duplicates: 10 merge into the item that restates them, 8 whole-effort index cards are archived (see INDEX_CARDS)
//   3. paused streams -> parked efforts, done streams -> done efforts
//   4. a short code for every effort
//   5. the roll-up cache (effort_cols)
//   6. checks
// Each step skips what is already done or missing and says so, so a second run changes nothing. The schema and the backfill of item
// kinds and keys are not here: openDb does them on start.
import { codeFor, resolveCardRef } from './cardcodes.mjs';
import { runOp } from './ops.mjs';
import { rollupFromStore, saveEffortCols } from './rollup.mjs';

export const ACTOR = 'migration (approved by Joshua)';

export const TOWN = { title: 'Town', area: 'dialpad', because: 'the town work is its own effort next to the board, not part of it' };
export const TOWN_ITEMS = [
  'decision:2026-12-13/board-skin-phase1', 'board-skin-phase1',
  'decision:2026-12-14/town-ambient-buildings', 'decision:2026-12-14/town-construction-events-night', 'decision:2026-12-14/town-trunk-line', 'decision:2026-12-14/town-frontier-revision',
  'town-build', 'decision:2026-12-15/town-structure', 'decision:2026-12-15/town-code-review', 'decision:2026-12-15/town-street-look',
];

// [duplicate, survivor, effort it belongs to]: the duplicate restates the survivor.
export const MERGES = [
  ['board-skin-phase1', 'decision:2026-12-13/board-skin-phase1', 'town'],
  ['parked-sweep', 'decision:2026-12-15/parked-sweep', 'board'],
  ['pr-ada-17194', 'pr-adasupport-monorepo-17194', 'ada-config-agent'],
  ['ada-loop-5029-reset-defaults', 'pr-adasupport-monorepo-17194', 'ada-config-agent'],
  ['chat-organization-r10', 'decision:2026-12-10/chat-organization-r10', 'ada-config-agent'],
  ['dialtone-dlt-3511', 'pr-dialpad-dialtone-1856', 'skills'],
  ['dlt-3511-decision', 'pr-dialpad-dialtone-1856', 'skills'],
  ['resizable-1798-r3', 'decision:2026-12-09/resizable-1798-r3', 'dialtone-resizable'],
  ['resizable-1800-tests', 'decision:2026-12-09/resizable-1800-tests', 'dialtone-resizable'],
  ['dialtone-resizable-prs', 'decision:2026-12-08/dialtone-resizable-prs', 'dialtone-resizable'],
];
// The cards that stood for a whole effort. An effort card replaces them, and no other item is theirs to merge into (a merge needs an item
// on the other side), so they are archived: out of the columns, still found by search, undoable from History.
export const INDEX_CARDS = ['board', 'board-maintenance', 'ada-config-agent', 'combobox-4008-review', 'skills-and-plugins', 'dialtone-skills', 'dialtone-resizable', 'dtresizable-review'];
export const SIX = ['town', 'board', 'ada-config-agent', 'dialtone-combobox-refresh', 'skills', 'dialtone-resizable'];

const q = (db, sql, ...p) => db.prepare(sql).all(...p);
const one = (db, sql, ...p) => db.prepare(sql).get(...p);
const op = (db, name, args, now, reason) => runOp(db, { op: name, args: { ...args, ...(reason ? { reason } : {}) }, actor: ACTOR, actorKind: 'human', now });
const task = (db, id) => one(db, 'SELECT id, title, effort_id, archived_at, merged_into, item_kind FROM tasks WHERE id = ?', id);

// How many cards a person sees for these efforts and board-wide, by the stored rows (not the page's derived cards).
export function counts(db) {
  const live = "t.archived_at IS NULL AND t.merged_into IS NULL";
  const per = {};
  for (const e of SIX) {
    per[e] = {
      items: one(db, `SELECT COUNT(*) n FROM tasks t WHERE t.effort_id = ? AND ${live}`, e).n,
      merged: one(db, 'SELECT COUNT(*) n FROM tasks t WHERE t.effort_id = ? AND t.merged_into IS NOT NULL', e).n,
      archived: one(db, 'SELECT COUNT(*) n FROM tasks t WHERE t.effort_id = ? AND t.archived_at IS NOT NULL AND t.merged_into IS NULL', e).n,
    };
  }
  return {
    per,
    tasks: one(db, 'SELECT COUNT(*) n FROM tasks').n,
    cards: one(db, `SELECT COUNT(*) n FROM tasks t WHERE ${live}`).n,
    unassigned: one(db, `SELECT COUNT(*) n FROM tasks t WHERE ${live} AND t.effort_id IS NULL`).n,
    efforts: one(db, "SELECT COUNT(*) n FROM efforts WHERE merged_into IS NULL AND state <> 'archived'").n,
    effortsByState: Object.fromEntries(q(db, 'SELECT state, COUNT(*) n FROM efforts GROUP BY 1').map(r => [r.state, r.n])),
    merged: one(db, 'SELECT COUNT(*) n FROM tasks WHERE merged_into IS NOT NULL').n,
    effortCodes: one(db, "SELECT COUNT(*) n FROM card_codes WHERE card_id LIKE 'effort:%'").n,
  };
}

// Exact key matches between live items of different efforts that nobody listed for review: what findMatches would warn about.
export function crossEffortPairs(db) {
  return q(db, `SELECT DISTINCT a.kind, a.key, a.item_id x, ta.effort_id ex, b.item_id y, tb.effort_id ey FROM item_keys a JOIN item_keys b ON a.kind = b.kind AND a.key = b.key AND a.item_id < b.item_id
    JOIN tasks ta ON ta.id = a.item_id JOIN tasks tb ON tb.id = b.item_id
    WHERE a.kind IN ('pr', 'ticket', 'folder') AND a.key NOT LIKE 'base:%' AND ta.archived_at IS NULL AND tb.archived_at IS NULL AND ta.merged_into IS NULL AND tb.merged_into IS NULL
      AND ta.effort_id IS NOT NULL AND tb.effort_id IS NOT NULL AND ta.effort_id <> tb.effort_id ORDER BY a.key`);
}

export function runMigration(db, { now = new Date() } = {}) {
  const steps = [], note = (step, did, skipped = []) => steps.push({ step, did, skipped });
  const before = counts(db);
  const pairsBefore = crossEffortPairs(db);
  const fail = (name, r) => { throw new Error(`${name}: ${r.error || JSON.stringify(r)}`); };

  // 1. town
  {
    const did = [], skipped = [];
    if (!one(db, 'SELECT 1 FROM efforts WHERE id = ?', 'town')) {
      const r = op(db, 'create_effort', { title: TOWN.title, area: TOWN.area, create_new: true, new_because: TOWN.because }, now, TOWN.because);
      if (!r.ok) fail('create town', r);
      did.push(`created effort ${r.effortId} (${r.code})`);
    } else skipped.push('effort town already exists');
    for (const id of TOWN_ITEMS) {
      const t = task(db, id);
      if (!t) { skipped.push(`${id}: not in the database`); continue; }
      if (t.merged_into) { skipped.push(`${id}: already merged`); continue; }
      if (t.effort_id === 'town') { skipped.push(`${id}: already on town`); continue; }
      const r = op(db, 'move_item', { item: id, to: 'town' }, now, 'the town work is its own effort');
      if (!r.ok) fail(`move ${id}`, r);
      did.push(`moved ${id} (from ${t.effort_id || 'no effort'})`);
    }
    note('town', did, skipped);
  }

  // 2. the duplicates
  {
    const did = [], skipped = [];
    for (const [dup, keep, effort] of MERGES) {
      const d = task(db, dup), k = task(db, keep);
      if (!d) { skipped.push(`${dup}: not in the database`); continue; }
      if (d.merged_into) { skipped.push(`${dup}: already merged into ${d.merged_into}`); continue; }
      if (!k) { skipped.push(`${dup}: survivor ${keep} is not in the database`); continue; }
      if (k.merged_into) { skipped.push(`${dup}: survivor ${keep} was itself merged`); continue; }
      const reason = `restates ${keep}`;
      if (one(db, "SELECT 1 FROM events WHERE kind = 'op' AND op = 'archive_item' AND task_id = ? AND actor = ?", dup, ACTOR)) { skipped.push(`${dup}: already archived by this migration`); continue; }
      if (k.archived_at && !d.archived_at) {
        // A live duplicate of an archived survivor leaves the columns with it.
        const r = op(db, 'archive_item', { item: dup }, now, `${reason}, which is archived`);
        if (!r.ok) fail(`archive ${dup}`, r);
        did.push(`archived ${dup} (its survivor ${keep} is archived)`);
        continue;
      }
      const r = op(db, 'merge_items', { item: dup, into: keep, confirm: true }, now, reason);
      if (!r.ok) fail(`merge ${dup}`, r);
      did.push(`merged ${dup} into ${keep}${effort && d.effort_id !== effort ? ` (it was on ${d.effort_id || 'no effort'}, expected ${effort})` : ''}`);
    }
    for (const id of INDEX_CARDS) {
      const t = task(db, id);
      if (!t) { skipped.push(`${id}: not in the database`); continue; }
      if (t.merged_into) { skipped.push(`${id}: already merged`); continue; }
      if (t.archived_at) { skipped.push(`${id}: already archived`); continue; }
      const r = op(db, 'archive_item', { item: id }, now, 'it stood for the whole effort; the effort card replaces it');
      if (!r.ok) fail(`archive ${id}`, r);
      did.push(`archived ${id} (stood for effort ${t.effort_id || 'none'})`);
    }
    note('duplicates', did, skipped);
  }

  // 3. paused and done streams
  {
    const did = [], skipped = [];
    for (const e of q(db, "SELECT e.id, e.state, s.status FROM efforts e JOIN streams s ON s.id = e.stream_id WHERE e.merged_into IS NULL AND s.status IN ('paused', 'done') ORDER BY e.id")) {
      if (e.state !== 'open') { skipped.push(`${e.id}: already ${e.state}`); continue; }
      const park = e.status === 'paused';
      const r = op(db, park ? 'park_effort' : 'close_effort', { effort: e.id }, now, park ? 'paused in the stream file' : 'done in the stream file');
      if (!r.ok) fail(`${park ? 'park' : 'close'} ${e.id}`, r);
      did.push(`${park ? 'parked' : 'closed'} ${e.id}`);
    }
    note('states', did, skipped);
  }

  // 4. codes
  {
    const had = one(db, "SELECT COUNT(*) n FROM card_codes WHERE card_id LIKE 'effort:%'").n;
    db.exec('BEGIN');
    try { for (const e of q(db, 'SELECT id FROM efforts ORDER BY id')) codeFor(db, 'effort:' + e.id); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
    const now2 = one(db, "SELECT COUNT(*) n FROM card_codes WHERE card_id LIKE 'effort:%'").n;
    note('codes', now2 > had ? [`${now2 - had} effort codes added (${now2} in all)`] : [], now2 > had ? [] : ['every effort already has a code']);
  }

  // 5. the roll-up cache, from each item's stored stage (the server refreshes it from live data on its first read)
  {
    const cards = rollupFromStore(db);
    const written = saveEffortCols(db, cards, now);
    const byCol = {};
    for (const c of cards) byCol[c.col] = (byCol[c.col] || 0) + 1;
    const text = `${cards.length} effort cards in effort_cols: ${Object.entries(byCol).map(([k, n]) => `${k} ${n}`).join(', ')}`;
    note('roll-up', written ? [text] : [], written ? [] : [text + ' (unchanged)']);
  }

  const after = counts(db);
  const pairs = crossEffortPairs(db);
  const checks = verify(db);
  return { before, after, steps, checks, pairsBefore, pairs, ok: checks.every(c => c.ok) };
}

// Each check says what it looked at; a failed one carries the offenders.
export function verify(db) {
  const out = [], add = (name, bad, detail = '') => out.push({ name, ok: bad.length === 0, detail: bad.length ? `${bad.length}: ${bad.slice(0, 8).join(', ')}` : detail });
  add('every item that is not merged has a kind', q(db, 'SELECT id FROM tasks WHERE merged_into IS NULL AND item_kind IS NULL').map(r => r.id));
  for (const [table, label] of [['tasks', 'item'], ['efforts', 'effort']]) {
    // A merge pointing at something that is itself merged is a chain; a pointer back to the same row is a cycle.
    add(`no ${label} merge chains or cycles`, q(db, `SELECT a.id FROM ${table} a JOIN ${table} b ON b.id = a.merged_into WHERE b.merged_into IS NOT NULL OR b.id = a.id`).map(r => r.id));
    add(`every ${label} merge points at a row that exists`, q(db, `SELECT a.id FROM ${table} a LEFT JOIN ${table} b ON b.id = a.merged_into WHERE a.merged_into IS NOT NULL AND b.id IS NULL`).map(r => r.id));
  }
  const noCode = q(db, 'SELECT id FROM efforts').map(r => r.id).filter(id => { const c = one(db, 'SELECT code FROM card_codes WHERE card_id = ?', 'effort:' + id); return !c || resolveCardRef(db, c.code).id !== 'effort:' + id; });
  add('every effort code resolves', noCode);
  const mergedCodeBad = q(db, 'SELECT id, merged_into FROM tasks WHERE merged_into IS NOT NULL').filter(r => { const c = one(db, 'SELECT code FROM card_codes WHERE card_id = ?', r.id); return c && !one(db, 'SELECT 1 FROM tasks WHERE id = ?', r.merged_into); }).map(r => r.id);
  add('a merged item code leads to a survivor that exists', mergedCodeBad);
  add('no live item sits on a merged effort', q(db, 'SELECT t.id FROM tasks t JOIN efforts e ON e.id = t.effort_id WHERE e.merged_into IS NOT NULL AND t.merged_into IS NULL').map(r => r.id));
  add('town is a top-level effort', one(db, "SELECT 1 FROM efforts WHERE id = 'town' AND parent_id IS NULL AND merged_into IS NULL") ? [] : ['town'], 'town exists and has no parent');
  return out;
}
