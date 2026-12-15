// The agent contract's own tools: start_effort, finish, send_message, check_inbox, submit_proposal and request_review. Plain functions over the store;
// lib/mcp.mjs declares the tools and calls these. Agents report facts and the board decides state, so nothing here places, archives or holds a card:
// a proposal card is attached to the effort it came from, a review request is a `pr` event, and finish only checks and removes.
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { addEvent } from './db.mjs';
import { runOp } from './ops.mjs';
import { reviewRequested } from './writers.mjs';
import { loadAliases, makeResolver } from './effortalias.mjs';
import { validRole, validAddress } from './agents.mjs';
import { createInboxRecord } from './storewrites.mjs';
import { createDecisionDoc } from './decisiondocs.mjs';
import { flushMirrors } from './mirrors.mjs';
import { checkSummary } from './ask.mjs';
import { parsePrRef } from './prlinks.mjs';
import { secretIn } from './guard.mjs';
import { removeWorktree, run } from './worktree-guard.mjs';
import { makeInUse } from './inuse.mjs';
import { recordRemoval } from './removalevent.mjs';
import { repoOrg, loginOfOrg } from './login.mjs';

const oneLine = (s, n = 200) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const MAX_MESSAGE = 4000;

export const effortResolver = db => makeResolver({ efforts: db.prepare('SELECT id, stream_id FROM efforts').all(), aliases: loadAliases(db) });
// An effort named by an id or an alias -> its canonical id, or null.
export const resolveEffort = (db, ref) => effortResolver(db)(ref);

// A canonical effort id from a title: lowercase words joined by hyphens.
export function effortSlug(title) {
  return String(title || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
}

// Effort-level facts name no card: they carry the effort in `stream` (the Efforts view counts events by it); refs.scope marks them so the events mirror leaves them out.
export function effortEvent(db, { effort, kind = 'note', actor = null, facts, refs = {}, card = null, now }) {
  return addEvent(db, { at: now.toISOString(), actor, kind, card, stream: effort || null, refs: { scope: 'effort', ...(effort ? { effort } : {}), ...refs }, facts: oneLine(facts, 600) }, 'mcp');
}

// ---- start_effort ----
// Creates or joins the effort, registers the role (the board_register path) and records the worktree the agent reports. `api` is the agents service
// (hc check, release of held messages). Returns { ok, effortId, created, role, held, worktree } or { ok: false, error }.
export async function startEffort(db, api, { effort, role, address, name, session, branch, worktree, parent, new_because, now = new Date() } = {}) {
  const ref = oneLine(effort, 120);
  if (!ref) return { ok: false, error: 'effort is required: an existing effort id or alias, or a title for a new one' };
  const resolve = effortResolver(db);
  let effortId = resolve(ref), created = false, title = null;
  const roleIn = String(role || '').trim().toLowerCase();
  if (!effortId) {
    // An id-like name (lowercase letters, digits, hyphens, no spaces) that matches nothing is a typo of an effort id, not the title of a new effort.
    if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(ref)) return { ok: false, error: `no effort "${ref}". To start a new effort, pass its title with spaces or capitals (for example "Billing cleanup")` };
    const parentId = parent ? resolve(parent) : null;
    if (parent && !parentId) return { ok: false, error: `parent effort "${oneLine(parent, 60)}" does not exist` };
    const prefix = roleIn === 'chief:ada' || (parentId && parentId.startsWith('ada-')) ? 'ada-' : '';
    const slug = effortSlug(ref);
    if (!slug) return { ok: false, error: 'the effort title has no letters or digits to make an id from' };
    effortId = resolve(prefix + slug) || prefix + slug; created = !resolve(prefix + slug); title = ref;
  }
  const row = db.prepare('SELECT id, parent_id FROM efforts WHERE id = ?').get(effortId);
  if (!row && !created) return { ok: false, error: `no effort ${effortId}` };
  let parentId = null;
  if (parent && created) {
    parentId = resolve(parent);
    const p = db.prepare('SELECT parent_id FROM efforts WHERE id = ?').get(parentId);
    if (p && p.parent_id) return { ok: false, error: `${parentId} is itself a sub-effort: sub-efforts nest one level` };
  }
  // A new effort goes through the operations layer, which searches first: a close title shows the matches and asks for new_because. Checked before
  // the role is claimed, so a refusal leaves nothing behind.
  const createArgs = created ? { title, parent: parent || undefined, prefix: effortId.slice(0, effortId.length - effortSlug(title).length), source: 'agent', new_because } : null;
  if (created) {
    const dry = runOp(db, { op: 'create_effort', actorKind: 'agent', actor: String(address || 'agent'), args: createArgs, dry: true, now });
    if (!dry.ok) return { ok: false, error: `${dry.error}${dry.matches ? '\n' + [...dry.matches.exact, ...dry.matches.similar].slice(0, 4).map(h => `  ${h.type} ${h.id} (${h.state})`).join('\n') : ''}` };
  }

  // The role. A lead holds lead:<effort>; a worker holds no role (it reports, it does not receive for a role).
  let roleName = roleIn;
  if (roleIn === 'lead') roleName = 'lead:' + effortId;
  if (roleName !== 'worker' && !validRole(roleName)) return { ok: false, error: 'role must be chief:dialpad, chief:ada, lead:<effort> or worker' };
  else if (roleName.startsWith('lead:') && roleName !== 'lead:' + effortId && resolve(roleName.slice(5)) !== effortId) return { ok: false, error: `${roleName} names a different effort than ${effortId}` };
  if (!validAddress(address)) return { ok: false, error: 'address must be the address you registered with (a terminal address such as t19b, or any short name)' };

  let held = 0, registered = null;
  if (roleName !== 'worker') {
    const r = await api.register({ role: roleName, address, name, session });
    if (!r.ok) return { ok: false, error: r.error };
    registered = r; held = r.pending;
  }
  // The effort and the worktree link are written once the claim is accepted.
  if (created) {
    const made = runOp(db, { op: 'create_effort', actorKind: 'agent', actor: String(address || 'agent'), args: createArgs, now });
    if (!made.ok) return { ok: false, error: made.error };
    effortId = made.effortId;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    if (worktree) {
      const path = real(worktree);
      db.prepare(`INSERT INTO effort_worktrees (effort_id, path, branch, terminal, created_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(effort_id, path) DO UPDATE SET branch = COALESCE(excluded.branch, effort_worktrees.branch), terminal = COALESCE(excluded.terminal, effort_worktrees.terminal)`)
        .run(effortId, path, branch ? oneLine(branch, 200) : null, address, now.toISOString());
    }
    db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch { /* nothing open */ } throw e; }
  // The effort's area is a label from the repo its worker runs in (the git remote's org). It is never the source of a login: spawn_agent derives that itself.
  let area = null;
  if (worktree) { const o = await repoOrg(real(worktree)); if (o.org) { area = loginOfOrg(o.org); db.prepare('UPDATE efforts SET area = ? WHERE id = ?').run(area, effortId); } }
  if (created) effortEvent(db, { effort: effortId, actor: address, facts: `Effort started: ${title}${parentId ? ` (under ${parentId})` : ''}. Role ${roleName}, terminal ${address}.`, now });
  if (roleName === 'worker') held = unreadFor(db, ['address:' + address]).length;
  return { ok: true, effortId, created, role: roleName, address, held, previous: registered ? registered.previous : null, worktree: worktree ? real(worktree) : null, area, verified: registered ? registered.verified : null };
}
const real = p => { try { return realpathSync(p); } catch { return resolve(String(p)); } };

// ---- finish ----
// Checks, then records and removes. A dry run of the guard (its own removeWorktree with the final `git worktree remove` held back) says exactly what is
// missing, so the board never has a second idea of "clean and pushed". Nothing is pushed, archived or moved here.
const dryRun = (cmd, args, opts) => (cmd === 'git' && args[0] === 'worktree' && args[1] === 'remove' ? Promise.resolve({ ok: true, stdout: '', stderr: '', error: null }) : run(cmd, args, opts));
export const OUTCOMES = ['shipped', 'discarded', 'handoff'];

export async function finishEffort(db, { effort, outcome, note, worktree, address, now = new Date() } = {}) {
  if (!OUTCOMES.includes(outcome)) return { ok: false, error: `outcome must be one of ${OUTCOMES.join(', ')}` };
  const effortId = resolveEffort(db, oneLine(effort, 120));
  if (!effortId) return { ok: false, error: `no effort ${oneLine(effort, 60) || '(none)'}` };
  const text = oneLine(note, 400);
  if (secretIn(text)) return { ok: false, error: 'the note contains a credential-like string' };
  const linked = db.prepare('SELECT path, branch, terminal FROM effort_worktrees WHERE effort_id = ? AND (? IS NULL OR terminal = ?) ORDER BY path').all(effortId, address || null, address || null);
  const paths = worktree ? [real(worktree)] : linked.map(l => l.path);
  const missing = [], gone = [], clean = [];
  const inUse = makeInUse({ db });
  for (const path of paths) {
    const r = await removeWorktree(path, { run: dryRun, inUse });
    if (r.ok) clean.push(path);
    else if (r.refused) missing.push({ path, reasons: r.reasons.map(x => hint(x, outcome)) });
    else if (/does not exist/.test(r.error || '') && !existsSync(path)) gone.push(path);
    else missing.push({ path, reasons: [r.error] });
  }
  if (missing.length) return { ok: false, outcome, effortId, missing, removed: [], note: 'Nothing was recorded or removed.' };
  const seq = effortEvent(db, { effort: effortId, kind: outcome === 'shipped' ? 'done' : 'note', actor: address || null, facts: `Finished (${outcome})${text ? ': ' + text : ''}`, refs: { outcome }, now });
  const removed = [];
  for (const path of clean) {
    const r = await removeWorktree(path, { inUse }); // the real guard run: same checks again, then the removal itself (never --force)
    if (r.ok) removed.push(path);
    else missing.push({ path, reasons: r.reasons || [r.error] });
    // One event per removal (or refusal): what, via finish, and who asked (the agent that called finish; no person approves this path).
    recordRemoval(db, { kind: 'worktree', what: r.what || { path }, via: 'finish', approvedBy: `agent finish${address ? ` (${address})` : ''}`, outcome: r.ok ? 'removed' : 'refused', reasons: r.ok ? [] : (r.reasons || [r.error]), effort: effortId, now });
  }
  const done = new Set([...removed, ...gone]);
  for (const path of done) db.prepare('DELETE FROM effort_worktrees WHERE effort_id = ? AND path = ?').run(effortId, path);
  return { ok: !missing.length, outcome, effortId, removed, gone, missing, seq, note: missing.length ? 'The outcome is recorded, but a worktree could not be removed.' : null };
}
// The guard's refusal, plus what to do about it. Finish never pushes.
function hint(reason, outcome) {
  if (/not pushed|no upstream branch/.test(reason)) return outcome === 'discarded'
    ? `${reason}. The guard has no force option, even for discarded work: push the commits, or ask the user to remove this worktree`
    : `${reason}. Push the branch yourself (finish never pushes), then call finish again`;
  if (/uncommitted or untracked/.test(reason)) return `${reason}. Commit and push it, or delete the files you do not need, then call finish again`;
  return reason;
}

// ---- send_message and check_inbox ----
// A message is an inbox record of kind `message` addressed to a role (chief:ada, lead:<effort>) or to a terminal address. It is only stored: nothing
// types its text into a terminal. The receiver gets it at the end of its next turn (the Stop hook, lib/inboxhook.mjs) or when it calls check_inbox.
// An unread message gets one tiny hc nudge from the server after a short wait (server.mjs), and never any message text.
// run:<id> is a run the board started (lib/spawn.mjs): its messages are read by the run's own session, or wake it once it has finished.
export const RUN_ID = /^r-[0-9a-f]{8}$/;
const roleKey = to => (validRole(to) ? String(to).toLowerCase() : validAddress(to) ? (/^run:/i.test(to) ? (RUN_ID.test(to.slice(4)) ? to.toLowerCase() : null) : 'address:' + to) : null);

export function sendMessage(db, { to, text, from, effort, dir = null, now = new Date() } = {}) {
  const key = roleKey(String(to || '').trim());
  if (!key) return { ok: false, error: 'to must be a role (chief:dialpad, chief:ada, lead:<effort>), an address such as t19b, or a run such as run:r-1a2b3c4d' };
  const body = String(text ?? '').trim();
  if (!body) return { ok: false, error: 'text is empty' };
  if (body.length > MAX_MESSAGE) return { ok: false, error: `text is ${body.length} characters; a message holds at most ${MAX_MESSAGE}. Put the detail in a card or a file and send the pointer` };
  const secret = secretIn(body); if (secret) return { ok: false, error: `the message contains ${secret}` };
  const sender = oneLine(from, 80) || 'agent';
  let effortId = null;
  if (effort) { effortId = resolveEffort(db, oneLine(effort, 120)); if (!effortId) return { ok: false, error: `no effort ${oneLine(effort, 60)}` }; }
  const label = key.startsWith('address:') ? key.slice(8) : key;
  const rec = { kind: 'message', clientId: 'msg-' + randomUUID(), from: sender, to: { id: label, label }, text: body, ...(effortId ? { effortId } : {}),
    ...(key.startsWith('address:') ? { toAddress: key.slice(8) } : {}), delivery: { status: 'held', role: key, label } };
  const { record } = createInboxRecord(db, { inboxDir: dir ? join(dir, 'inbox') : '/nonexistent-inbox', rec, now });
  effortEvent(db, { effort: effortId, kind: 'agent', actor: sender, facts: `Message from ${sender} to ${label}: ${oneLine(body, 120)}`, refs: { to: label, from: sender }, now });
  return { ok: true, id: record.id, to: label, role: key };
}
// Unread messages for these inbox keys (a role, or 'address:<addr>'), oldest first. One indexed query (inbox_unread).
export const messageRows = (db, keys, limit = 50) => {
  if (!keys.length) return [];
  const marks = keys.map(() => '?').join(', ');
  return db.prepare(`SELECT id, at, role, data FROM inbox WHERE kind = 'message' AND read_at IS NULL AND role IN (${marks}) ORDER BY at, id LIMIT ?`).all(...keys, limit);
};
const unreadFor = (db, keys) => messageRows(db, keys, 500);

// The inbox keys an address reads for: messages sent to it, and those for every role it holds now.
export function keysForAddress(db, address) {
  const keys = new Set(['address:' + address]);
  for (const r of db.prepare("SELECT role FROM agents WHERE status = 'active' AND address = ?").all(address)) keys.add(r.role);
  return keys;
}
// The same for a Claude session id (agents.session, stored by start_effort): the roles and terminal addresses of the active agents registered with it.
export function keysForSession(db, session) {
  const keys = new Set();
  for (const r of db.prepare("SELECT role, address FROM agents WHERE status = 'active' AND session = ?").all(String(session))) { keys.add(r.role); keys.add('address:' + r.address); }
  // A session the board started (a running run) reads the messages stored for run:<id>.
  for (const r of db.prepare("SELECT id FROM agent_runs WHERE status = 'running' AND session_id = ?").all(String(session))) keys.add('run:' + r.id);
  return keys;
}
// Read marks: read_at is set, and a message that was held is now delivered. Returns the rows this call actually marked (another reader may have won).
export function markRead(db, rows, { reader = null, now = new Date() } = {}) {
  const at = now.toISOString();
  const mark = db.prepare("UPDATE inbox SET read_at = ?, status = 'sent', delivered_to = COALESCE(?, delivered_to), data = ? WHERE id = ? AND read_at IS NULL");
  return rows.filter(r => {
    const d = JSON.parse(r.data);
    d.delivery = { ...(d.delivery || {}), status: 'sent', ...(reader ? { target: reader } : {}), at };
    return Number(mark.run(at, reader, JSON.stringify(d), r.id).changes) === 1;
  });
}
// Two-step hand-over for the Stop hook: a block reply only OFFERS a message (data.delivery.offered = { to, at, n }); the message stays unread and held until the same
// caller's next hook call arrives with stop_hook_active, which Claude Code sends only after a turn continued on our reason. A reply that never arrived is therefore offered again.
export const offeredOf = r => { try { return (JSON.parse(r.data).delivery || {}).offered || null; } catch { return null; } };
export function markOffered(db, rows, { to, now = new Date() } = {}) {
  const at = now.toISOString(), upd = db.prepare('UPDATE inbox SET data = ? WHERE id = ? AND read_at IS NULL');
  return rows.filter(r => {
    const d = JSON.parse(r.data), prev = (d.delivery || {}).offered;
    d.delivery = { ...(d.delivery || {}), offered: { to, at, n: (prev ? prev.n : 0) + 1 } };
    return Number(upd.run(JSON.stringify(d), r.id).changes) === 1;
  });
}
// A message offered to this caller less than this long ago is on its way through the hook (the confirming call has not come yet): check_inbox leaves it alone, so the
// continued turn does not see the same message twice. After that it is returned as unread.
export const OFFER_GRACE_MS = 2 * 60 * 1000;
export const messageOut = r => { const d = JSON.parse(r.data); return { id: r.id, at: r.at, from: d.from, to: d.to && d.to.label, effort: d.effortId || null, text: d.text }; };

// The caller is a role, an address, a session id, or any of them: an address also reads for every role it holds now.
export function checkInbox(db, { role, address, run, session, limit = 20, now = new Date() } = {}) {
  const keys = new Set();
  if (role) { if (!validRole(role)) return { ok: false, error: 'role must be chief:dialpad, chief:ada or lead:<effort>' }; keys.add(String(role).toLowerCase()); }
  if (address) {
    if (!validAddress(address)) return { ok: false, error: 'address must be a plain address such as t19b (letters, digits, . : _ -, at most 40)' };
    for (const k of keysForAddress(db, address)) keys.add(k);
  }
  if (run) { if (!RUN_ID.test(String(run))) return { ok: false, error: 'run must be a run id such as r-1a2b3c4d' }; keys.add('run:' + String(run).toLowerCase()); }
  if (session) for (const k of keysForSession(db, session)) keys.add(k);
  if (!keys.size) return { ok: false, error: 'role, address, run or session is required, and a session counts only if it registered with start_effort' };
  // The labels the hook offered messages to this caller under (its address, its run, its session, or the address its session registered with).
  const labels = new Set([address && String(address), run && 'run:' + String(run).toLowerCase(), session && `session:${String(session).trim()}`].filter(Boolean));
  if (session) for (const k of keysForSession(db, session)) if (k.startsWith('address:')) labels.add(k.slice(8));
  const cut = new Date(now.getTime() - OFFER_GRACE_MS).toISOString();
  const rows = messageRows(db, [...keys], 500).filter(r => { const o = offeredOf(r); return !(o && labels.has(o.to) && o.at > cut); }).slice(0, Math.min(Math.max(Number(limit) || 20, 1), 100));
  const messages = markRead(db, rows, { reader: address || null, now }).map(r => ({ ...messageOut(r), delivery: 'sent' }));
  return { ok: true, messages };
}

// ---- submit_proposal ----
// A short direction check before a big build: a decision card for the user with one required question (accept, change or stop) and a notes field,
// attached to the effort. Plans and specs are not proposals.
export function submitProposal(db, { effort, title, text, sessions, now = new Date() } = {}) {
  const effortId = resolveEffort(db, oneLine(effort, 120));
  if (!effortId) return { ok: false, error: `no effort ${oneLine(effort, 60) || '(none)'}: call start_effort first` };
  const name = oneLine(title, 100);
  if (!name) return { ok: false, error: 'title is required: the direction in a few words' };
  if (!sessions) return { ok: false, error: 'the sessions folder is not configured' };
  const bad = checkSummary(text); if (bad) return { ok: false, error: bad };
  const secret = secretIn(JSON.stringify([name, text])); if (secret) return { ok: false, error: `the proposal contains ${secret}` };
  const date = now.toISOString().slice(0, 10), base = `${effortSlug(effortId).slice(0, 48)}-proposal`;
  let folder = base;
  for (let i = 2; db.prepare('SELECT 1 FROM decision_docs WHERE task_id = ?').get(`decision:${date}/${folder}`) || db.prepare('SELECT 1 FROM tasks WHERE id = ?').get(`decision:${date}/${folder}`); i += 1) folder = `${base}-${i}`;
  const stream = (db.prepare('SELECT stream_id FROM efforts WHERE id = ?').get(effortId) || {}).stream_id;
  const doc = {
    title: `Proposal: ${name}`, summary: text.trim(), ...(stream ? { stream } : {}), round: 1,
    decisions: [
      { id: 'direction', title: 'Direction', question: 'Accept this direction, change it, or stop?', type: 'choice', status: 'open', recommended: 'accept',
        options: [{ id: 'accept', label: 'Accept', detail: 'Go ahead as described.' }, { id: 'change', label: 'Change', detail: 'Go ahead with the changes in my notes.' }, { id: 'stop', label: 'Stop', detail: 'Do not build this.' }] },
      { id: 'notes', title: 'Notes', question: 'Anything to change or add?', type: 'text', status: 'open', maxLength: 4000 },
    ],
  };
  const made = createDecisionDoc(db, { sessions, date, folder, doc, now });
  if (made.error) return { ok: false, error: made.error };
  // The folder's card is a decision item; it joins the effort through add_item. It is a new direction check by definition, so new_because is given.
  const placed = runOp(db, { op: 'add_item', actorKind: 'agent', actor: 'agent', now, args: { effort: effortId, kind: 'decision', title: doc.title, item: made.id, new_because: 'a new proposal for the user' } });
  if (!placed.ok) return { ok: false, error: placed.error };
  addEvent(db, { at: now.toISOString(), card: made.id, stream: stream || null, kind: 'agent', refs: { effort: effortId }, facts: `Proposal submitted: ${name}` }, 'mcp');
  return { ok: true, cardId: made.id, effortId, title: doc.title };
}
// The proposal's folder copy: the mirrors write decisions.json (forced, whatever the mirrors switch says, because a decision folder with no file is dropped on the next scan).
export function writeProposalFolder(db, { dir, cardId }) {
  return flushMirrors(db, { dir, kinds: ['decision:' + cardId], force: true });
}

// ---- request_review ----
// A PR is ready for the user. It joins the item that already carries it, found by the PR itself (lib/writers.mjs reviewRequested), or becomes a pr item
// on the effort; the same PR on another effort's card is refused. The fact is a `pr` event on that item, so the PR joins its card the way any `pr` event
// does (lib/prlinks.mjs). No new state.
export function requestReview(db, { effort, pr, note, card, actor = 'agent', now = new Date() } = {}) {
  const effortId = resolveEffort(db, oneLine(effort, 120));
  if (!effortId) return { ok: false, error: `no effort ${oneLine(effort, 60) || '(none)'}: call start_effort first` };
  const r = reviewRequested(db, { effortId, pr, note, card, actor, now });
  if (!r.ok) return r;
  const why = oneLine(note, 300);
  const seq = effortEvent(db, { effort: effortId, kind: 'pr', card: r.itemId, facts: `Review requested on ${r.key}${why ? ': ' + why : ''}`, refs: { pr: r.key, review: 'requested' }, now });
  return { ok: true, effortId, pr: r.key, cardId: r.itemId, created: r.created, seq };
}
