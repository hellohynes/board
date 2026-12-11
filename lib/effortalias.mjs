// Effort ids that resolve to one canonical id. A stream picked up a new name over time, so two ids can name the same effort; the table
// effort_aliases (alias -> canonical effort id) says which one wins, and every place that reads or writes an effort id goes through
// the resolver here. The choice of canonical id is made by a person (bin/efforts-backfill.mjs --alias <alias>=<canonical>), not guessed.

export const CATCH_ALL = 'other'; // the catch-all stream is never an effort

// A store made before the table existed (a read-only copy of an older one) has no aliases.
export const loadAliases = db => (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'effort_aliases'").get()
  ? new Map(db.prepare('SELECT alias, effort_id FROM effort_aliases').all().map(r => [r.alias, r.effort_id])) : new Map());

// efforts: [{ id, stream_id }]; aliases: Map or plain object of alias -> canonical id.
// -> resolve(id): the effort id an id names, or null. An alias goes to its canonical effort; an effort id is itself; a stream id that is
// the stream of an effort (the canonical id differs from it) names that effort. `other` and anything unknown resolve to null.
export function makeResolver({ efforts = [], aliases = new Map() } = {}) {
  const alias = aliases instanceof Map ? aliases : new Map(Object.entries(aliases));
  const ids = new Set(efforts.map(e => e.id));
  const byStream = new Map();
  for (const e of efforts) if (e.stream_id && !byStream.has(e.stream_id)) byStream.set(e.stream_id, e.id);
  return function resolve(id) {
    let cur = id === null || id === undefined || id === '' ? null : String(id);
    for (let hop = 0; cur && hop < 4; hop++) {
      if (cur === CATCH_ALL) return null;
      if (alias.has(cur)) { cur = alias.get(cur); continue; }
      if (ids.has(cur)) return cur;
      return byStream.get(cur) || null;
    }
    return null;
  };
}

// Checks a set of alias pairs against the efforts that will exist. Returns an error text, or null when every pair can be stored.
export function checkAliases(pairs, effortIds) {
  for (const [alias, canon] of pairs) {
    if (!alias || !canon) return `an alias needs both ids: <alias>=<canonical> (got "${alias}=${canon}")`;
    if (alias === canon) return `"${alias}" cannot be an alias of itself`;
    if (effortIds.has(alias)) return `"${alias}" is an effort id, so it cannot also be an alias`;
    if (!effortIds.has(canon)) return `the canonical id "${canon}" is not an effort (alias "${alias}")`;
  }
  return null;
}
