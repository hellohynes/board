// The writer both bin/agent-status.mjs and the optional adapters use: open the store, upsert each status, close, log one script call per status.
// It works with the board server stopped (the server notices the write through the database's change counter).
import { existsSync } from 'node:fs';
import { openDb } from './db.mjs';
import { setAgentStatus } from './workerstatus.mjs';
import { logCall } from './calllog.mjs';

// entries: [{ card, agent, state, note? }] -> [{ ok, ... } | { ok: false, error }], one per entry, in order. A missing database is an error for every entry.
export function writeAgentStatuses(dbFile, entries, { now = new Date() } = {}) {
  if (!existsSync(dbFile)) return entries.map(() => ({ ok: false, error: 'no database at ' + dbFile }));
  const db = openDb(dbFile);
  try {
    return entries.map(e => {
      const r = setAgentStatus(db, { ...e, now });
      logCall(db, { tool: 'board_agent_status', source: 'script', args: { card: e.card, agent: e.agent, state: e.state }, ok: r.ok, error: r.ok ? null : r.error });
      return r;
    });
  } finally { db.close(); }
}
