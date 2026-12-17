#!/usr/bin/env node
// Optional adapter, kept outside the board core: copy what Herdr's `hc ls --json` knows about running agents into the board's worker status
// (the same writer as bin/agent-status.mjs). Nothing in the board server, store or page imports this file or needs Herdr.
//   node ~/notes/board/bin/adapters/herdr-sync.mjs [--ls-json <file>]      run it on a timer or by hand; --ls-json reads that file instead of running hc (tests)
// A terminal is matched to a card only by what the board already records: the card whose terminal it is, else the effort whose worktree it works in,
// else the effort it leads. A terminal with no match, no reported status or that is not live is left alone. The agent name is the terminal's name, else its address.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { openDb } from '../../lib/db.mjs';
import { writeAgentStatuses } from '../../lib/workerwrite.mjs';

const STATE = { working: 'working', idle: 'idle', done: 'done', blocked: 'waiting', waiting: 'waiting' };

// -> the card (or effort) id a terminal works for, or null.
export function cardOfTerminal(db, address) {
  const task = db.prepare('SELECT id FROM tasks WHERE terminal = ? ORDER BY (archived_at IS NULL) DESC, updated_at DESC LIMIT 1').get(address);
  if (task) return task.id;
  const wt = db.prepare('SELECT effort_id FROM effort_worktrees WHERE terminal = ? LIMIT 1').get(address);
  if (wt) return wt.effort_id;
  const lead = db.prepare("SELECT role FROM agents WHERE address = ? AND status = 'active' AND role LIKE 'lead:%' LIMIT 1").get(address);
  return lead ? lead.role.slice(5) : null;
}

// terminals: the `terminals` array of `hc ls --json`. noteOf(address) -> a one-line note or null. -> the entries to write.
export function entriesFromTerminals(db, terminals, noteOf = () => null) {
  const out = [];
  for (const t of terminals) {
    const state = STATE[typeof t.status === 'string' ? t.status : t.status && t.status.state];
    if (t.state !== 'live' || !state) continue;
    const card = cardOfTerminal(db, t.address);
    if (card) out.push({ card, agent: t.name || t.address, state, note: noteOf(t.address) });
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const HERE = fileURLToPath(new URL('../..', import.meta.url));
  const i = process.argv.indexOf('--ls-json'), file = i > 0 ? process.argv[i + 1] : null;
  const dbFile = resolve(process.env.BOARD_DB || join(resolve(process.env.BOARD_DIR || HERE), 'board.db'));
  const hc = args => JSON.parse(execFileSync(process.env.HC_BIN || 'hc', args, { encoding: 'utf8', timeout: 20000 }));
  let terminals;
  try { terminals = (file ? JSON.parse(readFileSync(file, 'utf8')) : hc(['ls', '--json'])).terminals || []; }
  catch (e) { console.error('herdr-sync: could not read the terminal list: ' + e.message); process.exit(1); }
  // The note is Herdr's own one-line status message; with --ls-json there is no live terminal to ask.
  const noteOf = file ? () => null : a => { try { return hc(['get', a, '--json']).status.msg || null; } catch { return null; } };
  const db = openDb(dbFile);
  let entries;
  try { entries = entriesFromTerminals(db, terminals, noteOf); } finally { db.close(); }
  const results = writeAgentStatuses(dbFile, entries);
  const bad = results.filter(r => !r.ok);
  for (const r of bad) console.error('herdr-sync: ' + r.error);
  console.log(`herdr-sync: ${results.length - bad.length} written, ${bad.length} refused, ${terminals.length - entries.length} terminals left alone`);
  process.exit(bad.length ? 1 : 0);
}
