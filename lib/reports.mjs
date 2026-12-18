// Reports: a finished piece of work an agent hands to the user (title, verdict, markdown body) on its effort.
// Stored the way the run cards are (raiseRunCard: a decision card, database row first, folder copy at once); the `reports` table is the index
// that makes the body searchable (search_history). A pass is a record that asks for nothing: one event on the effort and a row here, no card. Any other verdict
// is a question item with one required question, so it shows as Needs you.
import { createHash } from 'node:crypto';
import { addEvent } from './db.mjs';
import { raiseRunCard } from './runcards.mjs';
import { resolveEffort, effortSlug } from './contract.mjs';
import { secretIn } from './guard.mjs';
import { ftsQuery } from './fts.mjs';

export const VERDICTS = ['pass', 'partial', 'fail'];
export const MAX_BODY = 200000;
const LABEL = { pass: 'Pass', partial: 'Partial', fail: 'Fail' };
const plain = (s, n) => { const t = String(s ?? '').replace(/[*_`#\[\]\r\n]+/g, ' ').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

export const searchReports = (db, q, limit = 20) => {
  const m = ftsQuery(q); if (!m) return [];
  return db.prepare(`SELECT r.task_id, r.effort_id, r.title, r.verdict, snippet(reports_fts, 1, '[', ']', '…', 12) AS snippet
    FROM reports_fts JOIN reports r ON r.rowid = reports_fts.rowid WHERE reports_fts MATCH ? ORDER BY rank LIMIT ?`).all(m, limit);
};

// -> { ok, id, existing } or { ok: false, error }.
export function postReport(db, { effort, title, verdict, body, sessions, dir = null, now = new Date() }) {
  const eff = effort ? resolveEffort(db, String(effort).trim()) : null;
  if (!effort) return { ok: false, error: 'a report needs an effort (the effort id or alias it belongs to)' };
  if (!eff) return { ok: false, error: `no effort ${plain(effort, 60)}: call start_effort first` };
  const t = plain(title, 120); if (!t) return { ok: false, error: 'a report needs a title' };
  if (!VERDICTS.includes(verdict)) return { ok: false, error: `a report needs a verdict: ${VERDICTS.join(', ')}` };
  const text = String(body ?? '').trim(); if (!text) return { ok: false, error: 'a report needs a body (markdown)' };
  if (text.length > MAX_BODY) return { ok: false, error: `the body is over ${MAX_BODY} characters: keep the findings and link the rest` };
  const secret = secretIn(text) || secretIn(t); if (secret) return { ok: false, error: `the report contains ${secret}: take it out and post again` };
  const hash = createHash('sha1').update(`${t}\0${verdict}\0${text}`).digest('hex').slice(0, 10);
  const folder = `report-${effortSlug(eff).slice(0, 40) || 'effort'}-${hash}`;
  const gist = plain(text.replace(/^#+\s.*$/gm, ' '), 160);
  // A pass is a record, not a card: one event on the effort and a searchable row. Only a partial or a fail asks the user, as a question item on the effort.
  if (verdict === 'pass') {
    const id = `report:${eff}/${hash}`;
    if (db.prepare('SELECT 1 FROM reports WHERE task_id = ?').get(id)) return { ok: true, id, existing: true, verdict };
    db.prepare('INSERT INTO reports (task_id, effort_id, title, verdict, body, at) VALUES (?, ?, ?, ?, ?, ?)').run(id, eff, t, verdict, text, now.toISOString());
    addEvent(db, { at: now.toISOString(), actor: 'agent', kind: 'note', stream: eff, refs: { scope: 'effort', effort: eff, report: id }, facts: `Report (pass): ${plain(t, 90)}. ${gist}`.slice(0, 600) }, 'mcp');
    return { ok: true, id, existing: false, verdict };
  }
  const decisions = [
    { id: 'next', title: 'What should happen with this report?', type: 'choice', status: 'open', question: 'The report is below. Say whether it needs follow-up.', recommended: 'follow-up',
      options: [{ id: 'follow-up', label: 'Follow up on it', detail: 'The chief of staff turns the findings into the next work.' }, { id: 'noted', label: 'Seen, nothing to do', detail: 'The report stays on the effort as a record.' }] },
    { id: 'notes', title: 'Notes', type: 'text', status: 'open', question: 'Anything to add? (optional)' },
  ];
  const made = raiseRunCard(db, {
    effort: eff, folder, title: `Report: ${t}`, sessions, dir, now,
    summary: [`**${LABEL[verdict]}: ${plain(t, 90)}.**`, `- **Verdict:** ${verdict}`, `- **Effort:** ${eff}`, ...(gist ? [`- **Opens with:** ${gist}`] : [])].join('\n'),
    blocks: [{ id: 'report', type: 'markdown', title: 'Report', text }], decisions,
  });
  if (!made.ok) return made;
  if (!made.existing) db.prepare('INSERT OR IGNORE INTO reports (task_id, effort_id, title, verdict, body, at) VALUES (?, ?, ?, ?, ?, ?)').run(made.id, eff, t, verdict, text, now.toISOString());
  return { ok: true, id: made.id, existing: made.existing, verdict };
}
