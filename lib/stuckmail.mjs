// Agent messages nobody is reading. A message is delivered by the Stop hook, by check_inbox, or by waking a run. When its holder is gone (the role is held by a
// terminal that is not live, nobody holds the role, the terminal address is dead, the run is not running), none of those can happen and the message just
// sits. After STUCK_AFTER_MS unread, the board puts one card in front of the user (raiseStuckCards); it never drops, moves or re-sends the message.
// A holder that is alive but busy is not this case, and a message the Stop hook offered within the threshold counts as reachable.
import { createHash } from 'node:crypto';
import { holderOf } from './agents.mjs';
import { offeredOf } from './contract.mjs';
import { raiseRunCard } from './runcards.mjs';

export const STUCK_AFTER_MS = 30 * 60 * 1000; // 30 minutes unread behind a dead holder

const oneLine = (s, n = 160) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

// -> [{ key, role, label, why, effort, messages: [{ id, at, from, text }] }], oldest group first. live(address) -> Promise<boolean>.
export async function stuckMessages(db, { now = new Date(), afterMs = STUCK_AFTER_MS, live } = {}) {
  const cut = new Date(now.getTime() - afterMs).toISOString();
  const rows = db.prepare("SELECT id, at, role, data FROM inbox WHERE kind = 'message' AND read_at IS NULL AND role IS NOT NULL AND at <= ? ORDER BY at, id").all(cut)
    .filter(r => { const o = offeredOf(r); return !o || o.at <= cut; });
  const groups = new Map();
  for (const r of rows) groups.set(r.role, [...(groups.get(r.role) || []), r]);
  const out = [];
  for (const [key, list] of groups) {
    let why = null;
    if (key.startsWith('address:')) { const a = key.slice(8); if (!(await live(a))) why = `terminal ${a} is not live`; }
    else if (key.startsWith('run:')) { const run = db.prepare('SELECT status FROM agent_runs WHERE id = ?').get(key.slice(4)); if (!run || run.status !== 'running') why = `run ${key.slice(4)} is not running`; }
    else {
      const h = holderOf(db, key);
      if (!h) why = `nobody holds ${key}`;
      else if (!(await live(h.address))) why = `${key} is held by ${h.address}, which is not live`;
    }
    if (!why) continue;
    const msgs = list.map(r => { const d = JSON.parse(r.data); return { id: r.id, at: r.at, from: d.from || 'agent', text: d.text || '', effort: d.effortId || null }; });
    const effort = msgs.find(m => m.effort) ? msgs.find(m => m.effort).effort : (/^lead:/.test(key) ? key.slice(5) : null);
    out.push({ key, role: key, label: key.startsWith('address:') ? key.slice(8) : key, why, effort, messages: msgs });
  }
  return out;
}

// One card per stuck batch (the folder carries the oldest message id, so a later batch is a new card). -> { raised: [card id], error? }.
export async function raiseStuckCards(db, { now = new Date(), afterMs = STUCK_AFTER_MS, live, sessions, dir = null } = {}) {
  const raised = [];
  for (const g of await stuckMessages(db, { now, afterMs, live })) {
    const n = g.messages.length, oldest = g.messages[0];
    const ageMin = Math.max(1, Math.round((now - new Date(oldest.at)) / 60000));
    const effort = g.effort && db.prepare('SELECT 1 FROM efforts WHERE id = ?').get(g.effort) ? g.effort : null;
    const peek = g.messages.slice(0, 5).map(m => { return `- ${m.from}: ${oneLine(m.text, 200)}`; }).join('\n');
    const senders = [...new Set(g.messages.map(m => m.from))].slice(0, 4).join(', ');
    const made = raiseRunCard(db, { effort, folder: `stuck-${slug(g.label)}-${createHash('sha1').update(oldest.id).digest('hex').slice(0, 6)}`, title: `Messages for ${g.label} are not being read`, sessions, dir, now,
      summary: `**${n} message${n === 1 ? '' : 's'} for ${g.label} ${n === 1 ? 'has' : 'have'} gone unread for ${ageMin >= 90 ? `${Math.round(ageMin / 60)} hours` : `${ageMin} minutes`}.**\n- **Why:** ${g.why}, so nothing can hand them over.\n- **From:** ${senders}.\n- **Kept:** the messages are stored and unread; the board changed nothing.\n- **What helps:** start or re-register an agent for ${g.label}, or tell the sender it will not be answered.`,
      blocks: [{ id: 'messages', type: 'markdown', title: 'The messages', text: peek }],
      decisions: [{ id: 'seen', title: 'Seen', question: `Turn this on once you have dealt with it (restarted the agent, or told ${senders || 'the sender'}). The messages stay stored until a holder reads them.`, type: 'toggle', status: 'open' }] });
    if (made.ok && !made.existing) raised.push(made.id);
    else if (!made.ok) return { raised, error: made.error };
  }
  return { raised };
}
