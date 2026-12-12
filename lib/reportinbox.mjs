// The report inbox: the fallback for a worker whose agent-board MCP did not load (so post_update does not work either).
// The worker writes its report as a markdown file to <board folder>/report-inbox/<effort id>/<name>.md; this sweep posts each one the way post_update posts a report
// (postReport), then moves the file to report-inbox/<effort id>/done/<name>.md.
//  - verdict is `partial` (it came by the fallback, so it shows in Needs you); a first line of exactly `MCP not loaded` makes it `fail` with the title `Setup failure: <name>`.
//  - a posted file is never posted twice: postReport returns the existing card for the same effort, title, verdict and body, so a move that failed is simply retried next sweep.
//  - a file that cannot be posted (unknown effort, unreadable, too long, refused by postReport) stays where it is and gets ONE card, keyed by effort, name and mtime; the card closes once the file is posted.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { postReport, MAX_BODY } from './reports.mjs';
import { raiseRunCard, closeRunCard } from './runcards.mjs';

export const INBOX = 'report-inbox';
export const DONE = 'done';
export const FOLDER = 'reportinbox-';
const SETUP = /^mcp not loaded$/i;

// True when the text's first line is `MCP not loaded` (any case, trimmed): the worker says its MCP never connected.
export const mcpNotLoaded = text => SETUP.test(String(text ?? '').replace(/^\s+/, '').split('\n', 1)[0].trim());

const plain = (s, n = 160) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const names = (path, keep) => { try { return readdirSync(path, { withFileTypes: true }).filter(keep).map(e => e.name).sort(); } catch { return []; } };

// The report's title: the first markdown heading, else the file name without .md.
export function titleOf(text, name) {
  const h = /^#{1,6}[ \t]+(.+?)[ \t#]*$/m.exec(text);
  return (h && h[1].trim()) || name.replace(/\.md$/i, '');
}

function moveToDone(effortDir, name, at) {
  const done = join(effortDir, DONE);
  mkdirSync(done, { recursive: true, mode: 0o700 });
  let to = join(done, name);
  if (existsSync(to)) to = join(done, name.replace(/(\.md)?$/i, `-${at.replace(/[^0-9]/g, '').slice(0, 14)}.md`));
  renameSync(join(effortDir, name), to);
}

// -> { posted: [card id], carded: [card id], cleared: [card id], moveFailed: [path] }. Never throws.
export function sweepReportInbox(db, { dir, sessions, now = new Date(), log = () => {} } = {}) {
  const out = { posted: [], carded: [], cleared: [], moveFailed: [] };
  if (!dir) return out;
  const root = join(dir, INBOX);
  try { mkdirSync(root, { recursive: true, mode: 0o700 }); } catch (e) { log('report inbox: cannot create', root, e.message); return out; }
  for (const effort of names(root, e => e.isDirectory() && !e.name.startsWith('.'))) {
    const effortDir = join(root, effort);
    for (const name of names(effortDir, e => !e.isDirectory() && /\.md$/i.test(e.name) && !e.name.startsWith('.'))) {
      try { one(db, { effort, effortDir, name, sessions, dir, now, log }, out); } catch (e) { log('report inbox:', join(effort, name), 'failed:', e && e.message); }
    }
  }
  return out;
}

function one(db, { effort, effortDir, name, sessions, dir, now, log }, out) {
  const file = join(effortDir, name), at = now.toISOString();
  const st = lstatSync(file);
  const key = createHash('sha1').update(`${effort}\0${name}\0${st.mtimeMs}\0${st.size}`).digest('hex').slice(0, 10), folder = `${FOLDER}${key}`;
  let problem = null, text = '';
  if (!st.isFile()) problem = 'it is not a regular file';
  else if (st.size > MAX_BODY * 4) problem = `it is over ${MAX_BODY * 4} bytes, too large to read`;
  else { try { text = readFileSync(file, 'utf8'); } catch (e) { problem = `it cannot be read (${plain(e.code || e.message, 60)})`; } }
  let res = null;
  if (!problem) {
    const setup = mcpNotLoaded(text), base = titleOf(text, name);
    res = postReport(db, { effort, title: setup ? `Setup failure: ${name.replace(/\.md$/i, '')}` : base, verdict: setup ? 'fail' : 'partial', body: text, sessions, dir, now });
    if (!res.ok) problem = res.error;
  }
  if (problem) {
    const known = !!db.prepare('SELECT 1 FROM efforts WHERE id = ?').get(effort);
    const made = raiseRunCard(db, { effort: known ? effort : null, folder, title: `A report in the inbox was not posted: ${effort}/${name}`, sessions, dir, now,
      summary: `**The board could not post ${effort}/${name} from the report inbox.**\n- **Why:** ${plain(problem, 200)}.\n- **Where:** ${INBOX}/${effort}/${name} in the board folder; the file is left where it is.\n- **What helps:** fix the file or the effort id and the next sweep posts it, or move the file away.`,
      decisions: [{ id: 'seen', title: 'Seen', question: 'Turn this on once you have dealt with it. The card also closes by itself when the file is posted.', type: 'toggle', status: 'open' }] });
    if (made.ok && !made.existing) out.carded.push(made.id);
    else if (!made.ok) log('report inbox: card not raised for', `${effort}/${name}:`, made.error);
    return;
  }
  if (!res.existing) out.posted.push(res.id);
  try { moveToDone(effortDir, name, at); } catch (e) { out.moveFailed.push(file); log('report inbox: could not move', file, 'to done:', e.message); return; }
  // The file is posted now: a card raised earlier for the same file has no cause left.
  const prior = db.prepare('SELECT task_id FROM decision_docs WHERE task_id LIKE ?').get(`%/${folder}`);
  if (prior) { const c = closeRunCard(db, prior.task_id, { dir, now }); if (c.ok && c.closed) out.cleared.push(prior.task_id); }
}
