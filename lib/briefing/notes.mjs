// The written headline and summary of the Now panel, kept in `briefing_notes` (lib/db.mjs), keyed by kind and input hash.
// Nothing here calls a model or a network: lib/briefing/summary.mjs decides what a note may say, lib/briefing/writer.mjs when one is written.
const KINDS = ['headline', 'summary'];
const parse = (text, fallback) => { try { return JSON.parse(text); } catch (e) { return fallback; } };
const out = r => (r ? { id: r.id, kind: r.kind, inputHash: r.input_hash, body: parse(r.body_json, []), cites: parse(r.cites_json, []), createdAt: r.created_at, model: r.model } : null);

// One row per (kind, input hash): writing the same facts again replaces the row instead of adding one.
export function putNote(db, { kind, inputHash, body, cites = [], model = null, now = new Date() }) {
  if (!KINDS.includes(kind)) throw new Error(`note kind must be one of ${KINDS.join(', ')}`);
  db.prepare('INSERT OR REPLACE INTO briefing_notes (kind, input_hash, body_json, cites_json, created_at, model) VALUES (?, ?, ?, ?, ?, ?)')
    .run(kind, inputHash, JSON.stringify(body), JSON.stringify(cites), now.toISOString(), model);
}
export const noteFor = (db, kind, inputHash) => out(db.prepare('SELECT * FROM briefing_notes WHERE kind = ? AND input_hash = ?').get(kind, inputHash));
export const latestNote = (db, kind) => out(db.prepare('SELECT * FROM briefing_notes WHERE kind = ? ORDER BY id DESC LIMIT 1').get(kind));
export const anyNote = db => !!db.prepare('SELECT 1 FROM briefing_notes LIMIT 1').get();
