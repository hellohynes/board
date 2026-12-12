// Agents that were launched and never started their task. A worker sitting on a first-run screen (a theme prompt, a login prompt) is alive, so nothing else flags it.
// After STUCK_START_MS with no sign of a first turn, the board puts ONE card in Needs you with the run or terminal, its age and its current screen; the card closes itself
// when the agent starts working or ends. The board only looks: it never types into a terminal, answers a prompt, or stops the run.
//
// "Reached its task", from signals the board already has:
//  - a run the board spawned (`claude -p`, stream-json in <run folder>/out.jsonl): the stream holds an `assistant`, `user` (tool result) or `result` line. The `system` lines (hooks, init) are
//    written before the model has done anything, so they do not count. Works with Herdr off.
//  - a terminal an agent row names (registered with start_effort / board_register, not a run): `hc ls` shows it live with turn 0 and not working. An agent that registered itself made a tool call,
//    so it has a turn; a terminal registered for a worker that never started has none. With Herdr off (hc ls fails) terminals are skipped.
import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { raiseRunCard, closeRunCard } from './runcards.mjs';
import { secretIn } from './guard.mjs';
import { hcLs as realLs, hcRead as realRead } from './hc.mjs';

export const STUCK_START_MS = 10 * 60 * 1000; // no first turn 10 minutes after launch
export const FOLDER = 'stuckstart-';
const SCREEN_LINES = 40;

const oneLine = (s, n = 160) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const ageText = ms => { const m = Math.max(1, Math.round(ms / 60000)); return m >= 90 ? `${Math.round(m / 60)} hours` : `${m} minutes`; };

const readSlice = (file, from, len) => { try { const fd = openSync(file, 'r'); try { const buf = Buffer.alloc(len), n = readSync(fd, buf, 0, len, from); return buf.toString('utf8', 0, n); } finally { closeSync(fd); } } catch { return ''; } };
const sizeOf = file => { try { return statSync(file).size; } catch { return 0; } };

// Does the run's stream show the model working? Looks at the first 1 MB: a run that has started has its first assistant line long before that.
export function streamReachedTask(runDir) {
  return readSlice(join(runDir, 'out.jsonl'), 0, 1024 * 1024).split('\n').some(l => /^\{"type":"(assistant|user|result)"/.test(l)); // every stream line starts with its type
}

// What a person would want to see: ANSI codes and control characters gone, links cut to their host (a login link carries one-time codes), the last lines only.
// Text that still looks like a credential is not shown at all.
export function cleanScreen(text, n = SCREEN_LINES) {
  const plain = String(text || '').replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\u001b\][^\u0007]*\u0007/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\r/g, '')
    .replace(/https?:\/\/([^\s/]+)\S*/g, 'https://$1/…');
  const lines = plain.split('\n').map(l => l.replace(/\s+$/, '')); while (lines.length && !lines[lines.length - 1]) lines.pop();
  const out = lines.slice(-n).map(l => (l.length > 240 ? l.slice(0, 239) + '…' : l)).join('\n');
  if (!out.trim()) return '(the screen is empty)';
  return secretIn(out) ? '(withheld: the screen holds a credential-like string)' : out;
}
// The tail of a run's stream (one short line each) and of its error output, so the card shows where it stopped.
export function streamScreen(runDir, n = SCREEN_LINES) {
  const f = join(runDir, 'out.jsonl'), size = sizeOf(f), len = Math.min(size, 64 * 1024);
  const lines = readSlice(f, size - len, len).split('\n').filter(Boolean); if (len < size) lines.shift(); // the first line of a cut slice is partial
  const shown = lines.slice(-n).map(l => { try { const j = JSON.parse(l); return `${j.type}${j.subtype ? '/' + j.subtype : ''}${j.hook_name ? ' ' + j.hook_name : ''}`; } catch { return oneLine(l, 120); } });
  const e = sizeOf(join(runDir, 'err.log')), errText = e ? readSlice(join(runDir, 'err.log'), Math.max(0, e - 2048), 2048).trim() : '';
  return cleanScreen([...(shown.length ? shown : ['(nothing written to the stream yet)']), ...(errText ? ['', 'stderr:', errText] : [])].join('\n'), n + 8);
}

const turnOf = t => (t && Number.isFinite(Number(t.turn)) ? Number(t.turn) : null);
const statusOf = t => { const s = t && t.status; return typeof s === 'string' ? s : (s && s.state) || null; };
// A terminal that is live, has run no turn and is not working.
export const terminalIdle = t => !!t && t.state === 'live' && turnOf(t) === 0 && statusOf(t) !== 'working';

// Everything the board launched that has not started, oldest first: -> [{ key, kind, label, effort, since, ageMs, address?, runDir?, runId? }]. `terminals` is the hc ls list, or null when hc is not available.
export function stuckStarts(db, { now = new Date(), afterMs = STUCK_START_MS, terminals = null } = {}) {
  const cut = new Date(now.getTime() - afterMs).toISOString(), out = [];
  for (const r of db.prepare("SELECT * FROM agent_runs WHERE status = 'running' AND started_at <= ? ORDER BY started_at").all(cut)) {
    if (streamReachedTask(r.run_dir)) continue;
    out.push({ key: `run-${r.id}`, kind: 'run', label: `run ${r.id} (${r.profile})`, effort: r.effort_id, since: r.started_at, ageMs: now - new Date(r.started_at), runDir: r.run_dir, runId: r.id });
  }
  if (terminals) {
    const byAddr = new Map(terminals.map(t => [t.address, t]));
    for (const a of db.prepare("SELECT * FROM agents WHERE status = 'active' AND role NOT LIKE 'run:%' AND registered_at <= ? ORDER BY registered_at").all(cut)) {
      if (!terminalIdle(byAddr.get(a.address))) continue;
      out.push({ key: `term-${a.id}-${slug(a.address)}`, kind: 'terminal', label: `terminal ${a.address} (${a.role})`, effort: a.effort || null, since: a.registered_at, ageMs: now - new Date(a.registered_at), address: a.address });
    }
  }
  return out;
}

// One card per stuck agent, closed again when it moves or ends. -> { raised: [card id], cleared: [card id], error? }.
// hc = { ls, read } (injectable); a failing ls means Herdr is off: runs are still checked from their own stream, terminal cards are left as they are.
export async function sweepStuckStarts(db, { now = new Date(), afterMs = STUCK_START_MS, hc = {}, sessions, dir = null } = {}) {
  const ls = hc.ls || realLs, read = hc.read || realRead;
  const listed = await ls(), terminals = listed && listed.ok ? listed.terminals : null;
  const found = stuckStarts(db, { now, afterMs, terminals }), raised = [], cleared = [];
  for (const s of found) {
    const screen = s.kind === 'run' ? streamScreen(s.runDir) : await (async () => { const r = await read(s.address); return r.ok ? cleanScreen(r.text) : `(could not read the screen: ${oneLine(r.error, 100)})`; })();
    const made = raiseRunCard(db, { effort: s.effort && db.prepare('SELECT 1 FROM efforts WHERE id = ?').get(s.effort) ? s.effort : null, folder: `${FOLDER}${s.key}`, title: `${s.label} has not started its task`, sessions, dir, now,
      summary: `**${s.label} has not started its task ${ageText(s.ageMs)} after it was launched.**\n- **Where:** ${s.kind === 'run' ? `board run ${s.runId}` : `Herdr terminal ${s.address}`}.\n- **Shows:** ${s.kind === 'run' ? 'the last lines of the run\'s output (a headless run has no terminal)' : 'the terminal screen, from hc read (last 40 lines)'}.\n- **Why it matters:** it may be waiting on a first-run screen (a theme or login prompt) nobody is answering.\n- **Kept:** the board changed nothing and answered nothing for it.\n- **What helps:** look at the screen below, fix the launch, and stop it or start it again.`,
      blocks: [{ id: 'screen', type: 'markdown', title: s.kind === 'run' ? 'Last lines of the run\'s output' : 'Terminal screen (hc read, last 40 lines)', text: '```\n' + screen.replace(/```/g, "'''") + '\n```' }],
      decisions: [{ id: 'seen', title: 'Seen', question: 'Turn this on once you have dealt with it. The card also closes by itself when the agent starts working or ends.', type: 'toggle', status: 'open' }] });
    if (made.ok && !made.existing) raised.push(made.id);
    else if (!made.ok) return { raised, cleared, error: made.error };
  }
  // Close the card of anything that is no longer stuck.
  const stuckKeys = new Set(found.map(s => FOLDER + s.key));
  for (const c of db.prepare("SELECT d.task_id FROM decision_docs d JOIN tasks t ON t.id = d.task_id WHERE d.task_id LIKE ?").all(`%/${FOLDER}%`)) {
    const folder = c.task_id.slice(c.task_id.indexOf('/') + 1);
    if (stuckKeys.has(folder)) continue;
    const m = /^stuckstart-(run|term)-(.+)$/.exec(folder); if (!m) continue;
    let gone;
    if (m[1] === 'run') { const r = db.prepare('SELECT status, run_dir FROM agent_runs WHERE id = ?').get(m[2]); gone = !r || r.status !== 'running' || streamReachedTask(r.run_dir); }
    else if (!terminals) continue; // Herdr is off: nothing can be said about a terminal
    else { const a = db.prepare('SELECT status, address FROM agents WHERE id = ?').get(Number(m[2].split('-')[0])); gone = !a || a.status !== 'active' || !terminalIdle(terminals.find(t => t.address === a.address)); }
    if (!gone) continue;
    const done = closeRunCard(db, c.task_id, { dir, now });
    if (done.ok && done.closed) cleared.push(c.task_id);
  }
  return { raised, cleared };
}
