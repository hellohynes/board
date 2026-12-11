// The rule engine: the board moves cards by itself on evidence. Each rule is data (name, trigger, setting, what it does); this file holds
// the rules, the engine that fires them and the settings that switch them. Rules are event driven: the deriver's final-PR write (lib/derive.mjs
// reaches merged or closed once, then pr_final keeps it) moves a card on a merge; two sweep rules (answered decisions, ended terminals) archive quiet cards
// on a timer, and a soft rule only flags.
// Every firing writes a card event with actor `rule` and refs.rule = the rule's name, so the card says who moved it and why.
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { addEvent } from './db.mjs';
import { setArchivedInStore } from './storewrites.mjs';
import { waitingOnUser } from './agentarchive.mjs';
import { run as hcRun, hcGet, hcKill } from './hc.mjs';
import { removeWorktree, run as gitRun } from './worktree-guard.mjs';
import { cardBranches, executeJob, findWorktrees, finishJob, getJob, interruptRunning, listJobs, nextJob, queueJob, requeueJob, startJob } from './cleanup.mjs';
import { appendStreamLine, doneLine, streamFileName } from './streamline.mjs';

const MIN = 60e3, DAY = 864e5;
export const QUIET_AFTER_MS = 30 * MIN;   // an answered decision with no agent reply this long is flagged
export const TICK_MS = 5 * MIN;
export const ENDED_TERMINAL_DAYS = 3;     // an agent card whose terminal is no longer working, with no PR, this long: archive it

// Settings live in the meta table (rules.<key>). The switches are 1 or 0; the three that ship with the board default ON, the sweep rules default OFF
// until the user has read a dry run. archive_answered_after_days is a number of days, 0 = off.
export const SETTINGS = ['archive_on_merge', 'stream_line_on_archive', 'cleanup_after_archive', 'archive_ended_terminals'];
export const DEFAULTS = { archive_on_merge: true, stream_line_on_archive: true, cleanup_after_archive: true, archive_ended_terminals: false };
export const NUMBER_SETTINGS = { archive_answered_after_days: { default: 0, max: 365 } };

// The rules, as data. `trigger` is the event that makes the engine look; `setting` (if any) is the switch; `moves` says whether it changes a card.
export const RULES = [
  { name: 'archive-on-merge', trigger: 'a PR on the card reaches merged', setting: 'archive_on_merge', moves: true,
    condition: 'every PR on the card is merged, the card is not paused or on hold, and no decision on it still waits on the user',
    action: 'archive the card (reason "PR merged: <repo>#<n>")' },
  { name: 'cleanup-after-archive', trigger: 'archive-on-merge archived the card', setting: 'cleanup_after_archive', moves: true,
    condition: 'a worktree, branch or review server is found for the card',
    action: 'queue cleanup jobs: remove the worktree through the guard, git branch -d, stop an srv- terminal' },
  { name: 'cleanup-refused', trigger: 'the guard refuses to remove the worktree', moves: true,
    condition: 'the card was archived by a rule',
    action: 'restore the card from the archive and write a needs-you event with the reason' },
  { name: 'stream-line-on-archive', trigger: 'any card is archived (user, agent or rule)', setting: 'stream_line_on_archive', moves: true,
    condition: 'the card has a stream with a stream file',
    action: 'append "Done <date>: <title>; <reason>" under Where it stands (compare-and-swap)' },
  { name: 'agent-has-not-picked-up', trigger: 'every few minutes', moves: false,
    condition: 'a decision was answered, the send reached the agent, and no reply came for 30 minutes',
    action: 'flag the card with quietSince; never move it' },
  { name: 'archive-answered', trigger: 'every few minutes', setting: 'archive_answered_after_days', moves: true,
    condition: 'a decision card was answered, the chief replied, nothing else is on it (no PR, no open question), and it has had no activity for the set number of days (0 = off)',
    action: 'archive the card (reason "answered, nothing owed"); the older rounds folded into it are archived with it' },
  { name: 'archive-ended-terminal', trigger: 'every few minutes', setting: 'archive_ended_terminals', moves: true,
    condition: `the card has a terminal that is no longer working (ended, idle or done), no PR, and no activity for ${ENDED_TERMINAL_DAYS} days`,
    action: 'archive the card (reason "agent finished; no PR")' },
];

const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const ms = iso => { const t = Date.parse(iso); return Number.isNaN(t) ? 0 : t; };
const prKey = p => `${p.repo}#${p.n}`;
const rows = (db, sql, ...a) => db.prepare(sql).all(...a);

export function createRules({
  getDb, streamsDir,
  rememberBin = process.env.BOARD_REMEMBER_BIN || join(homedir(), 'notes', 'memory', 'bin', 'remember'),
  worktreesRoot = process.env.BOARD_WORKTREES || join(homedir(), '.herdr', 'worktrees'),
  dryRun = process.env.BOARD_RULES_DRY_RUN === '1',
  removeWorktree: remove = removeWorktree, run = gitRun, runner = hcRun,
  hc = { get: a => hcGet(a, runner), kill: a => hcKill(a, runner) },
  getLive = () => null, getCards = () => [], onChange = () => {}, log = () => {}, now = () => new Date(),
}) {
  const db = () => getDb() || null;
  const dry = msg => log(`rules (dry run): would ${msg}`);

  // ---- settings
  function settings() {
    const d = db(), out = {};
    const raw = k => { const r = d && d.prepare('SELECT value FROM meta WHERE key = ?').get(`rules.${k}`); return r ? r.value : null; };
    for (const k of SETTINGS) { const v = raw(k); out[k] = v === null ? DEFAULTS[k] : v !== '0'; }
    for (const [k, spec] of Object.entries(NUMBER_SETTINGS)) { const n = Number(raw(k)); out[k] = Number.isInteger(n) && n >= 0 && n <= spec.max ? n : spec.default; }
    return { ...out, dryRun };
  }
  function setSettings(patch) {
    const d = db(); if (!d) return { error: 'rule settings need the SQLite store' };
    for (const [k, v] of Object.entries(patch || {})) {
      if (NUMBER_SETTINGS[k]) { if (!Number.isInteger(v) || v < 0 || v > NUMBER_SETTINGS[k].max) return { error: `${k} must be a whole number of days from 0 (off) to ${NUMBER_SETTINGS[k].max}` }; continue; }
      if (!SETTINGS.includes(k)) return { error: `unknown setting "${String(k).slice(0, 40)}"; the settings are ${[...SETTINGS, ...Object.keys(NUMBER_SETTINGS)].join(', ')}` };
      if (typeof v !== 'boolean') return { error: `${k} must be true or false` };
    }
    for (const [k, v] of Object.entries(patch || {})) d.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(`rules.${k}`, NUMBER_SETTINGS[k] ? String(v) : v ? '1' : '0');
    return { settings: settings() };
  }
  const on = k => settings()[k];

  const metaGet = k => { const r = db().prepare('SELECT value FROM meta WHERE key = ?').get(k); return r ? r.value : null; };
  const metaSet = (k, v) => db().prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, v);
  const metaDel = k => db().prepare('DELETE FROM meta WHERE key = ?').run(k);

  // One event per firing: the mover is `rule`, refs.rule names it.
  function ruleEvent(row, rule, facts, { kind = 'note', refs = {} } = {}) {
    return addEvent(db(), { at: now().toISOString(), actor: 'rule', card: row.id, stream: row.stream_id || null, kind, facts: oneLine(facts).slice(0, 600), refs: { rule, ...refs } }, 'rule');
  }
  const taskRow = id => db().prepare('SELECT id, title, stream_id, terminal, data, archived_at, paused_at, hold_until FROM tasks WHERE id = ?').get(id);

  // ---- rule: archive on merge
  // The reason text when the card should be archived now, else null.
  function mergedReason(row, key) {
    const d = db();
    if (row.archived_at || row.paused_at) return null;
    if (row.hold_until && ms(row.hold_until) > now().getTime()) return null;
    const prs = rows(d, 'SELECT repo, n FROM prs WHERE task_id = ?', row.id);
    if (!prs.length || prs.some(p => !p.repo)) return null;
    const final = d.prepare('SELECT state FROM pr_final WHERE key = ?');
    if (!prs.every(p => (final.get(prKey(p)) || {}).state === 'merged')) return null;
    if (d.prepare("SELECT 1 FROM jobs WHERE card_id = ? AND status = 'refused' AND kind = 'worktree'").get(row.id)) return null; // blocked on the user; a retry settles it
    if (waitingOnUser(d, row)) return null;
    return `PR merged: ${key}`;
  }

  // A PR on a card reached merged (the deriver saw it change). Archives each card whose PRs are now all merged.
  async function onPrMerged(key) {
    const d = db(); if (!d || !on('archive_on_merge')) return [];
    const hit = [];
    for (const row of rows(d, "SELECT t.id, t.title, t.stream_id, t.terminal, t.data, t.archived_at, t.paused_at, t.hold_until FROM tasks t JOIN prs p ON p.task_id = t.id WHERE p.repo || '#' || p.n = ? GROUP BY t.id", key)) {
      const reason = mergedReason(row, key);
      if (!reason) continue;
      if (dryRun) { dry(`archive ${row.id} (${reason}), queue its cleanup and write a line to its stream`); continue; }
      await archiveByRule(row, reason);
      hit.push(row.id);
    }
    return hit;
  }

  async function archiveByRule(row, reason, { cleanup = true, rule = 'archive-on-merge' } = {}) {
    const d = db();
    setArchivedInStore(d, { id: row.id, title: row.title, archived: true, reason, by: 'rule', now: now() });
    ruleEvent(row, rule, `Archived by rule ${rule}: ${reason}`, { kind: 'card_resolved', refs: { by: 'rule' } });
    log(`rule ${rule} archived`, row.id, reason);
    onChange();
    await onArchived({ id: row.id, reason, by: 'rule' });
    if (cleanup && on('cleanup_after_archive')) await queueCleanup(row);
  }

  // ---- rule: stream line on archive (any archiver). The server calls this after a user or agent archive too.
  async function onArchived({ id, reason = null, by = 'user' }) {
    const d = db(); if (!d || !on('stream_line_on_archive')) return null;
    const row = taskRow(id); if (!row) return null;
    const name = streamFileName(d, row.stream_id, streamsDir);
    if (!name) return null; // no stream or no stream file: nothing to write
    const line = doneLine({ title: row.title, reason, now: now() });
    if (dryRun) { dry(`add to streams/${name}.md: ${line}`); return null; }
    const r = await appendStreamLine({ streamsDir, name, line, bin: rememberBin, runner });
    if (r.ok) { ruleEvent(row, 'stream-line-on-archive', `Wrote a line to the ${name} stream: ${line}`, { refs: { by } }); onChange(); }
    else if (r.error) log('stream line not written for', id, '-', r.error);
    return r;
  }

  // ---- rule: cleanup after archive
  async function queueCleanup(row) {
    const d = db();
    const repos = [...new Set(rows(d, 'SELECT repo FROM prs WHERE task_id = ? AND repo IS NOT NULL', row.id).map(p => basename(p.repo)))];
    const found = await findWorktrees({ root: worktreesRoot, repoNames: repos, branches: cardBranches(d, row.id), run });
    const t = now(); let queued = 0;
    for (const w of found) {
      if (queueJob(d, { cardId: row.id, kind: 'worktree', target: w.path, meta: { branch: w.branch }, now: t })) queued += 1;
      if (w.primary && queueJob(d, { cardId: row.id, kind: 'branch', target: w.branch, meta: { primary: w.primary }, now: t })) queued += 1;
    }
    if (row.terminal) {
      const got = await hc.get(row.terminal);
      if (got.ok && /^srv-/.test(got.term.name || '') && queueJob(d, { cardId: row.id, kind: 'server', target: row.terminal, meta: { name: got.term.name }, now: t })) queued += 1;
    }
    if (queued) { ruleEvent(row, 'cleanup-after-archive', `Queued ${queued} cleanup ${queued === 1 ? 'job' : 'jobs'} after the archive`); onChange(); }
    kick();
    return queued;
  }

  // Jobs run one at a time in the background; kick() starts the loop if it is not running and returns it.
  // `looping` is set before the first await: an async function body runs synchronously until then, so a loop that
  // finds nothing to do would otherwise clear a promise that is not assigned yet.
  let loop = null, looping = false;
  function kick() {
    if (looping || !db()) return loop;
    looping = true;
    loop = (async () => {
      try {
        for (;;) { const d = db(); const job = d && nextJob(d); if (!job) break; await runOne(job); }
      } catch (e) { log('cleanup loop failed:', e.message); } finally { looping = false; }
    })();
    return loop;
  }
  async function runOne(job) {
    const d = db();
    startJob(d, job.id); onChange();
    const res = await executeJob(job, { removeWorktree: remove, run, hc });
    finishJob(d, job.id, { ...res, now: now() });
    const row = taskRow(job.cardId);
    if (row) ruleEvent(row, 'cleanup-after-archive', `Cleanup ${job.kind} ${res.status}: ${res.detail || job.target}`, { refs: { job: job.id } });
    log('cleanup job', job.id, job.kind, res.status, res.detail || '');
    if (row && job.kind === 'worktree' && res.status === 'refused') blockCard(row, res.detail, job.id);
    else if (row) await settle(row);
    onChange();
  }

  // The guard refused: the card comes back from the archive (it is not done until the worktree is gone) and asks the user.
  function blockCard(row, reason, jobId) {
    const d = db();
    const arch = d.prepare('SELECT by FROM archive WHERE task_id = ?').get(row.id);
    if (arch && arch.by === 'rule') { setArchivedInStore(d, { id: row.id, archived: false }); metaSet(`rules.blocked:${row.id}`, '1'); }
    ruleEvent(row, 'cleanup-refused', `Needs you: cleanup blocked: ${reason}`, { refs: { job: jobId } });
    log('cleanup refused for', row.id, '-', reason);
  }
  // After a retry gets the worktree removed, the card the refusal restored goes back to the archive.
  async function settle(row) {
    const d = db();
    if (!metaGet(`rules.blocked:${row.id}`)) return;
    if (d.prepare("SELECT 1 FROM jobs WHERE card_id = ? AND kind = 'worktree' AND status IN ('queued', 'running', 'refused', 'error')").get(row.id)) return;
    metaDel(`rules.blocked:${row.id}`);
    const fresh = taskRow(row.id);
    if (!fresh || fresh.archived_at || !on('archive_on_merge')) return;
    const prs = rows(d, 'SELECT repo, n FROM prs WHERE task_id = ?', row.id);
    if (!prs.length || waitingOnUser(d, fresh)) return;
    await archiveByRule(fresh, `PR merged: ${prKey(prs[prs.length - 1])}`, { cleanup: false });
  }

  function retry(id) {
    const d = db(); if (!d) return { error: 'cleanup needs the SQLite store' };
    const job = getJob(d, id);
    if (!job) return { error: `no job ${String(id).slice(0, 20)}` };
    if (!['refused', 'error'].includes(job.status)) return { error: `job ${job.id} is ${job.status}; only a refused or failed job can be retried` };
    requeueJob(d, job.id);
    log('cleanup job', job.id, 'retried');
    const queued = getJob(d, job.id); // before the loop picks it up
    onChange();
    kick();
    return { job: queued };
  }

  // ---- the deriver's hook: a PR reached a final state. `prev` is the pr_final state before this write (null when new).
  function onFinalPr(key, state, prev) {
    if (state !== 'merged' || prev === 'merged' || !db()) return;
    setImmediate(() => { onPrMerged(key).catch(e => log('rules failed for', key, '-', e.message)); });
  }

  // ---- soft rules: flag only, nothing moves
  function quietCards() {
    const d = db(), t = now().getTime(), out = {};
    const since = new Date(t - 7 * DAY).toISOString();
    const replies = new Map(rows(d, 'SELECT task_id, MAX(at) AS at FROM replies GROUP BY task_id').map(r => [r.task_id, ms(r.at)]));
    for (const a of rows(d, "SELECT task_id, MAX(at) AS at FROM inbox WHERE kind = 'answer' AND status = 'sent' AND at > ? GROUP BY task_id", since)) {
      if (t - ms(a.at) < QUIET_AFTER_MS || (replies.get(a.task_id) || 0) > ms(a.at)) continue;
      const row = d.prepare("SELECT id, title, stream_id, data, archived_at, paused_at FROM tasks WHERE id = ? AND json_extract(data, '$.decision') IS NOT NULL").get(a.task_id);
      if (!row || row.archived_at || row.paused_at || waitingOnUser(d, row)) continue;
      const card = (() => { try { return JSON.parse(row.data); } catch { return {}; } })();
      if ((card.comments || []).some(c => ms(c.at) > ms(a.at))) continue;
      out[a.task_id] = a.at;
    }
    return out;
  }
  // The quiet flag is recomputed every tick; the page is told only when it changes.
  function tick() {
    if (!db()) return;
    const sig = JSON.stringify(quietCards());
    if (sig !== lastSig) { lastSig = sig; onChange(); }
  }
  let lastSig = null;

  // ---- sweep rules: archive cards that have gone quiet. They read the payload cards (what the user sees), so a rule never acts on a card the page does not show as settled.
  // plan() lists what would be archived and why, with no side effects; sweep() archives it (or only logs, in a dry run).
  const quietSince = (c, live) => {
    const ag = c.terminal && live && live.agents ? live.agents[c.terminal] : null;
    return Math.max(0, ...[c.touchedAt, c.updatedAt, c.lastReplyAt, ag && ag.since, c.decision && c.decision.updatedAt].map(ms));
  };
  function plan({ answeredDays = settings().archive_answered_after_days, endedTerminals = settings().archive_ended_terminals, cards = getCards(), live = getLive() } = {}) {
    const t = now().getTime(), out = [];
    const folded = new Map(); // head id -> the older rounds folded into it
    for (const c of cards) if (c.collapsedInto && !c.archived) (folded.get(c.collapsedInto) || folded.set(c.collapsedInto, []).get(c.collapsedInto)).push(c.id);
    for (const c of cards) {
      if (c.archived || c.collapsedInto || c.pin || c.pausedAt || c.paused || c.hold) continue;
      if (answeredDays > 0 && c.auto === 'decision' && c.nothingOwed && c.col === 'done' && t - quietSince(c, live) >= answeredDays * DAY) {
        out.push({ rule: 'archive-answered', id: c.id, title: c.title, stream: c.stream || null, reason: 'answered, nothing owed', alsoArchives: folded.get(c.id) || [] });
      } else if (endedTerminals && c.auto !== 'decision' && c.terminal && c.col === 'idle' && !(c.prs || []).length) {
        const ag = live && live.agents ? live.agents[c.terminal] : null;
        if ((!ag || ['gone', 'idle', 'done'].includes(ag.state)) && t - quietSince(c, live) >= ENDED_TERMINAL_DAYS * DAY) out.push({ rule: 'archive-ended-terminal', id: c.id, title: c.title, stream: c.stream || null, reason: 'agent finished; no PR', alsoArchives: [] });
      }
    }
    return out;
  }
  async function sweep() {
    const d = db(); if (!d) return [];
    const s = settings();
    if (!(s.archive_answered_after_days > 0) && !s.archive_ended_terminals) return [];
    const hit = [];
    for (const p of plan()) {
      const row = taskRow(p.id) || { id: p.id, title: p.title, stream_id: p.stream };
      if (dryRun) { dry(`archive ${p.id} by ${p.rule} (${p.reason})${p.alsoArchives.length ? ` with ${p.alsoArchives.length} older round(s)` : ''}`); continue; }
      await archiveByRule(row, p.reason, { cleanup: false, rule: p.rule });
      for (const id of p.alsoArchives) { const r = taskRow(id); if (r && !r.archived_at) await archiveByRule(r, p.reason, { cleanup: false, rule: p.rule }); }
      hit.push(p.id);
    }
    return hit;
  }

  // ---- what the page reads: per card jobs, rule moves and flags, merged into the state payload's cards
  function view() {
    const d = db(); if (!d) return { jobs: {}, moves: {}, quiet: {} };
    const jobs = {};
    for (const j of listJobs(d)) (jobs[j.cardId] ||= []).push({ id: j.id, kind: j.kind, target: j.target, status: j.status, detail: j.detail, createdAt: j.createdAt, finishedAt: j.finishedAt });
    const moves = {};
    for (const e of rows(d, "SELECT at, task_id, facts, refs FROM events WHERE actor = 'rule' AND task_id IS NOT NULL ORDER BY seq DESC LIMIT 300")) {
      const list = (moves[e.task_id] ||= []);
      if (list.length < 6) list.push({ at: e.at, by: 'rule', rule: (() => { try { return JSON.parse(e.refs).rule; } catch { return null; } })(), facts: e.facts });
    }
    return { jobs, moves, quiet: quietCards() };
  }
  // A refused worktree job keeps the card in Needs you (Waiting on you) with the reason, whatever its PRs say.
  function decorate(payload) {
    if (!payload || !payload.board || !db()) return payload;
    const v = view();
    const cards = payload.board.cards.map(c => {
      const extra = {};
      if (v.jobs[c.id]) extra.cleanup = { jobs: v.jobs[c.id] };
      if (v.moves[c.id]) extra.moves = v.moves[c.id];
      if (v.quiet[c.id]) extra.quietSince = v.quiet[c.id];
      const refused = !c.archived && (v.jobs[c.id] || []).find(j => j.kind === 'worktree' && j.status === 'refused');
      if (refused) Object.assign(extra, { cleanupBlocked: refused.detail, col: 'waiting', status: 'Cleanup blocked', need: `Cleanup blocked: ${refused.detail}` });
      return Object.keys(extra).length ? { ...c, ...extra } : c;
    });
    return { ...payload, board: { ...payload.board, cards } };
  }

  let timer = null;
  function start() {
    const d = db(); if (!d) return;
    const n = interruptRunning(d, now());
    if (n) log(`cleanup: ${n} job(s) were running when the server stopped; marked error "interrupted"`);
    kick();
    if (!timer) { timer = setInterval(() => { try { tick(); } catch (e) { log('rules tick failed:', e.message); } sweep().catch(e => log('rules sweep failed:', e.message)); }, TICK_MS); timer.unref(); }
  }
  function stop() { clearInterval(timer); timer = null; }

  return { settings, setSettings, onFinalPr, onPrMerged, onArchived, retry, kick, idle: () => (looping ? loop : Promise.resolve()), start, stop, tick, plan, sweep, view, decorate, jobs: id => listJobs(db(), id || null), job: id => getJob(db(), id) };
}
