// The branch ledger: one row per (repo, branch), imported from an audit snapshot (branches.json).
//
// The generator of that snapshot still lives outside this repo (bin/branches-ledger.mjs holds the
// plan for moving it here), so an import is a snapshot: a re-import updates the rows it knows and
// never duplicates them (the primary key is repo + branch).
// On a stage change it appends one `branch_stage` event to the log, and only then.
//
// Items are derived from the ledger for the branches whose next move is the user's (`who = me`):
//   - the "merge it" rows collapse into one item,   "Merge N approved PRs"
//   - the "close out" rows into one,                 "Close out N merged branches"
//   - the "keep or drop" rows into one,              "Keep or drop N quiet branches"
//   - merged PRs that are not a close-out candidate into one "Unshipped work" item
//   - one item per PR whose review threads need a human call, with every drafted reply in the payload.
// A batch is one item even when it names many branches: the branches are in the payload, not the title.
// The batches are cross-effort work (they span branches from many efforts), so their window is always
// today: they are never ranked into the live window, even when one of their branches is.
import { addEvent } from './db.mjs';

const parse = (s, fallback = null) => { try { return s ? JSON.parse(s) : fallback; } catch { return fallback; } };
const atMs = s => { const t = Date.parse(s || ''); return Number.isNaN(t) ? NaN : t; };
const iso = v => { const t = atMs(v); return Number.isNaN(t) ? null : new Date(t).toISOString(); };
const num = v => (v == null || Number.isNaN(Number(v)) ? null : Number(v));

// The window a branch sits in, from its effort: an ada-* effort is live, everything else is today
// (a stream may still name its own window), and no effort is today.
export function branchWindow(effort, streamWindow = null) {
  if (effort && /^ada-/.test(String(effort))) return 'live';
  return streamWindow || 'today';
}
// A today item that has waited more than 24 hours is carried over and ranks with live, exactly as a card is.
export const CARRY_OVER_HOURS = 24;
export function carriedOver(effectiveWindow, waitingSince, now = Date.now()) {
  const t = atMs(waitingSince);
  if (effectiveWindow !== 'today' || Number.isNaN(t)) return false;
  const n = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  return t < n - CARRY_OVER_HOURS * 3600e3;
}

const branchBrief = (row, data) => {
  const pr = data.pr || {};
  return { repo: row.repo, branch: row.branch, pr: num(pr.number ?? row.pr_number), url: pr.url || null };
};

// The PR threads that need a human call. A thread may be a string or an object with text/body and a
// `suggested` drafted reply; the ledger's newer `thread_authors` rows also carry the author and the
// comment excerpt. Both shapes normalize to { author, text, suggested }. When the ledger only carries
// the unresolved count, one placeholder item per thread is made: the count is a fact, the thread text
// is not invented.
function threadsOf(data) {
  const pr = data.pr || {};
  const list = Array.isArray(pr.threads) ? pr.threads : [];
  const authored = Array.isArray(pr.thread_authors) ? pr.thread_authors : [];
  const source = list.length ? list : authored;
  const out = [];
  for (const th of source) {
    if (th && typeof th === 'object' && th.needs_human === false) continue;
    const text = typeof th === 'string' ? th : (th && (th.text || th.body || th.comment || th.excerpt || th.title)) || null;
    const suggested = th && typeof th === 'object' && th.suggested != null ? String(th.suggested) : null;
    const author = th && typeof th === 'object' && (th.author || th.user || th.login) ? String(th.author || th.user || th.login) : null;
    out.push({ author, text, suggested });
  }
  if (!source.length) {
    const n = Number(pr.unresolved_threads) || 0;
    for (let i = 0; i < n; i++) out.push({ author: null, text: null, suggested: null });
  }
  return out;
}

// The card a thread item's approved reply is sent on: the card that carries the PR, else the effort's
// own umbrella card. Null when neither exists (the page then has nothing to send it on).
function cardFor(db, { repo, n, effort }) {
  if (repo && n != null) {
    const r = db.prepare('SELECT task_id FROM prs WHERE repo = ? AND n = ? ORDER BY task_id LIMIT 1').get(String(repo), Number(n));
    if (r && r.task_id) return r.task_id;
  }
  if (effort) {
    const r = db.prepare('SELECT id FROM tasks WHERE id = ?').get(String(effort));
    if (r) return r.id;
  }
  return null;
}

// Every branch item for one ledger, as descriptors the items pass upserts. Only `who = me` rows count.
// `windows` maps a stream id to its window, so the branch's effort decides its window.
export function deriveBranchItems(db, { now = new Date(), windows = new Map() } = {}) {
  const current = now instanceof Date ? now : new Date(now);
  const rows = db.prepare('SELECT * FROM branches ORDER BY repo, branch').all().filter(r => r.who === 'me');
  const batches = { merge: [], closeout: [], quiet: [], unshipped: [] };
  const singles = [];
  for (const row of rows) {
    const data = parse(row.data, {}) || {};
    const pr = data.pr || {};
    const next = data.next || {};
    const batch = String(next.batch || '');
    const brief = branchBrief(row, data);
    const since = iso(pr.updated_at || row.updated_at);
    const entry = { ...brief, at: since, effort: row.effort || null };
    if (batch === 'queue-approved') { batches.merge.push(entry); continue; }
    if (batch === 'close-out-merged') { batches.closeout.push(entry); continue; }
    if (/^quiet/.test(batch)) { batches.quiet.push(entry); continue; }
    const threads = threadsOf(data);
    if (threads.length) {
      // One item per PR, not per thread: the count is in the title, every thread and its drafted reply in the payload.
      // `thread`/`suggested` stay for an older reader that only knows the first thread.
      const n = threads.length, first = threads[0];
      singles.push({
        sourceId: `threads:${row.repo}:${row.branch}`,
        title: `Answer ${n} review thread${n === 1 ? '' : 's'} on ${row.repo} #${brief.pr ?? row.branch}`,
        snippet: first.text || 'A review thread is waiting for a call.',
        at: since, effort: row.effort || null, importance: 95,
        payload: { kind: 'threads', repo: row.repo, branch: row.branch, pr: brief.pr, url: brief.url, count: n, threads, thread: first.text, suggested: first.suggested, cardId: cardFor(db, { repo: row.repo, n: brief.pr, effort: row.effort }) },
      });
      continue;
    }
    // A merged PR that is not a close-out candidate failed the proof (or still has a content check):
    // its branch is unshipped work, and the whole set is one item.
    if (row.stage === 'merged' && String(pr.state || '').toUpperCase() === 'MERGED') batches.unshipped.push(entry);
  }
  const out = [];
  const batchItem = (kind, title, list) => {
    if (!list.length) return;
    // A batch spans efforts, so it is cross-effort: always today (a batch waiting over 24 hours is carried over).
    const effectiveWindow = 'today';
    const since = list.map(e => e.at).filter(Boolean).sort()[0] || null;
    const carried = carriedOver(effectiveWindow, since, current);
    const branches = list.map(({ repo, branch, pr, url }) => ({ repo, branch, pr, url }));
    out.push({
      sourceId: `batch:${kind}`, title, snippet: branches.slice(0, 3).map(b => `${b.repo} ${b.branch}`).join(', ') + (branches.length > 3 ? `, +${branches.length - 3} more` : ''),
      at: since, effort: list.find(e => e.effort && /^ada-/.test(String(e.effort)))?.effort || list.find(e => e.effort)?.effort || null,
      importance: ({ merge: 75, closeout: 50, quiet: 40, unshipped: 60 })[kind] + (carried ? 20 : 0),
      payload: { kind, count: branches.length, branches, window: effectiveWindow, effectiveWindow, carriedOver: carried },
    });
  };
  batchItem('merge', `Merge ${batches.merge.length} approved PR${batches.merge.length === 1 ? '' : 's'}`, batches.merge);
  batchItem('closeout', `Close out ${batches.closeout.length} merged branch${batches.closeout.length === 1 ? '' : 'es'}`, batches.closeout);
  batchItem('quiet', `Keep or drop ${batches.quiet.length} quiet branch${batches.quiet.length === 1 ? '' : 'es'}`, batches.quiet);
  batchItem('unshipped', 'Unshipped work', batches.unshipped);
  for (const s of singles) {
    const effectiveWindow = branchWindow(s.effort, windows.get(s.effort));
    const carried = carriedOver(effectiveWindow, s.at, current);
    out.push({ ...s, importance: s.importance + (carried ? 20 : 0), payload: { ...s.payload, window: effectiveWindow, effectiveWindow, carriedOver: carried } });
  }
  return out;
}

// Upsert one snapshot. Returns how many rows were added, updated and how many stage events were written.
// A branch's stage change writes exactly one event; an unchanged stage writes none.
export function importBranches(db, rows, { now = new Date(), source = 'branches-import' } = {}) {
  const at = (now instanceof Date ? now : new Date(now)).toISOString();
  const get = db.prepare('SELECT stage, updated_at FROM branches WHERE repo = ? AND branch = ?');
  const up = db.prepare(`INSERT INTO branches (repo, branch, org, effort, stage, next_action, who, pr_number, pr_state, merge_mode, dirty, pushed, worktree, ownership, close_out_candidate, updated_at, data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(repo, branch) DO UPDATE SET org = excluded.org, effort = excluded.effort, stage = excluded.stage,
      next_action = excluded.next_action, who = excluded.who, pr_number = excluded.pr_number, pr_state = excluded.pr_state,
      merge_mode = excluded.merge_mode, dirty = excluded.dirty, pushed = excluded.pushed, worktree = excluded.worktree,
      ownership = excluded.ownership, close_out_candidate = excluded.close_out_candidate, updated_at = excluded.updated_at, data = excluded.data`);
  let inserted = 0, updated = 0, events = 0;
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !r.repo || !r.branch) continue;
    const prev = get.get(r.repo, r.branch);
    const pr = r.pr || {};
    const stamp = r.updated_at || pr.updated_at || (prev && prev.updated_at) || at;
    const bool = v => (v == null ? null : v ? 1 : 0);
    up.run(String(r.repo), String(r.branch), r.org || null, r.effort || null, r.stage || null,
      (r.next && r.next.action) || null, (r.next && r.next.who) || null, num(pr.number), pr.state || null,
      r.merge_mode || null, bool(r.dirty), bool(r.pushed), r.worktree || null, JSON.stringify(r.ownership || {}),
      bool(r.close_out_candidate), stamp, JSON.stringify(r));
    if (prev && (prev.stage || null) !== (r.stage || null)) {
      addEvent(db, {
        at, kind: 'branch_stage', stream: r.effort || null,
        facts: `branch ${r.repo} ${r.branch}: ${prev.stage || 'none'} -> ${r.stage || 'none'}`,
        refs: r.effort ? { stream: r.effort } : null,
      }, source);
      events += 1;
    }
    if (prev) updated += 1; else inserted += 1;
  }
  return { inserted, updated, events };
}

// The ledger stage a live PR record proves. Conservative on purpose: it only moves a branch
// between states the PR itself shows, and never invents a next move (the batches come from the
// snapshot's `next`). `v` is the deriver's PR value: state merged|closed|changes|approved|open,
// draft, checks, mergeState, mergeable.
export function stageForPr(v = {}) {
  if (v.state === 'merged') return 'merged';
  if (v.state === 'closed') return 'closed';
  if (v.draft) return 'draft';
  if (v.state === 'changes') return 'needs';
  if (v.state === 'approved') return 'approved';
  if (v.state === 'open') return 'review';
  return null;
}
const PR_STATE = { merged: 'MERGED', closed: 'CLOSED', approved: 'OPEN', changes: 'OPEN', open: 'OPEN' };

// Fold a live PR record into the branch ledger for the rows it names (by branch, or by PR
// number), then let importBranches write the row: it appends exactly one branch_stage event
// when the stage changed, and none when it did not. The PR's live facts (state, review
// decision, checks, unresolved threads, merge queue) are kept in `data.pr` so the queue items
// derive from them. Returns { updated, events }.
export function updateBranchFromPr(db, { repo, branch = null, number = null, value = {}, now = new Date(), source = 'repo-event' } = {}) {
  if (!repo) return { updated: 0, events: 0 };
  let all = branch
    ? db.prepare('SELECT * FROM branches WHERE repo = ? AND branch = ?').all(repo, branch)
    : db.prepare('SELECT * FROM branches WHERE repo = ?').all(repo).filter(r => Number(r.pr_number) === Number(number) || Number((parse(r.data, {}).pr || {}).number) === Number(number));
  // The ledger names a repo by a short alias (ada), GitHub by owner/repo. When the alias lookup finds nothing, match the PR's own url.
  if (!all.length && number != null) {
    const tail = `/${repo}/pull/${Number(number)}`;
    all = db.prepare('SELECT * FROM branches').all().filter(r => String((parse(r.data, {}).pr || {}).url || '').endsWith(tail));
  }
  let updated = 0, events = 0;
  for (const row of all) {
    const data = parse(row.data, {}) || {};
    const prevPr = data.pr || {};
    const pr = {
      ...prevPr, number: number ?? prevPr.number ?? row.pr_number,
      state: PR_STATE[value.state] || prevPr.state || null,
      review_decision: value.state === 'approved' ? 'APPROVED' : value.state === 'changes' ? 'CHANGES_REQUESTED' : (prevPr.review_decision || null),
      mergeable: value.mergeable ?? null, merge_state: value.mergeState || null,
      checks: value.checks || null, merge_queue: value.mergeQueue ?? null,
      updated_at: value.updatedAt || new Date(now instanceof Date ? now : now).toISOString(),
    };
    if (value.unresolvedThreads != null) {
      pr.unresolved_threads = value.unresolvedThreads;
      // The thread texts are not invented: when fewer threads are unresolved, drop the extra placeholders.
      if (Array.isArray(pr.threads) && pr.threads.length > value.unresolvedThreads) pr.threads = pr.threads.slice(0, value.unresolvedThreads);
    }
    const nextRow = { ...data, repo: row.repo, branch: row.branch, pr, stage: stageForPr(value) || row.stage, updated_at: pr.updated_at };
    const r = importBranches(db, [nextRow], { now, source });
    updated += r.inserted + r.updated; events += r.events;
  }
  return { updated, events };
}

// ---- live PR state gates the queue ----
// The ledger is written by an agent and can lag GitHub. Each time the queue is built, a branch item whose PR the board's
// live map says is merged or closed is left out. An item whose PR cannot be identified (no url) or has no live entry is kept
// and counted as unchecked, so the caller can say how much of the queue was not verified.
const PR_URL = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/;
export function prRefOf(x = {}) {
  const m = PR_URL.exec(String((x && x.url) || ''));
  return m ? { repo: m[1], n: Number(m[2]) } : null;
}
const DEAD = new Set(['merged', 'closed']);
const BATCH_TITLE = { merge: n => `Merge ${n} approved PR${n === 1 ? '' : 's'}`, quiet: n => `Keep or drop ${n} quiet branch${n === 1 ? '' : 'es'}` };
export function liveGate(items, livePrs = {}) {
  const out = [], dropped = [];
  let unchecked = 0;
  // `bad` collects what could not be checked for the item being looked at (no url, or no live entry yet).
  const check = (ref, who, bad) => { if (!ref) { unchecked += 1; bad.push(who); return null; } const v = livePrs[`${ref.repo}#${ref.n}`]; if (!v) { unchecked += 1; bad.push(who); return null; } return DEAD.has(v.state) ? v.state : 'live'; };
  // An item that is only partly verified says so: payload.uncheckedRefs lists the ledger rows (repo alias + branch) behind it, and the
  // caller stamps payload.asOf with when the ledger last knew them. The page shows "as of <time>" instead of implying a live check.
  const mark = (it, p, bad) => (bad.length ? { ...it, payload: { ...p, uncheckedRefs: bad } } : it);
  for (const it of items || []) {
    const p = it.payload || {};
    if (p.kind === 'threads') {
      const bad = [], st = check(prRefOf(p), { repo: p.repo, branch: p.branch }, bad);
      if (st && st !== 'live') { dropped.push({ title: it.title, pr: p.pr, state: st }); continue; }
      out.push(mark(it, p, bad)); continue;
    }
    if (BATCH_TITLE[p.kind] && Array.isArray(p.branches)) {
      const keep = [], bad = [];
      for (const b of p.branches) {
        const st = check(prRefOf(b), { repo: b.repo, branch: b.branch }, bad);
        if (st && st !== 'live') dropped.push({ title: `${b.repo} ${b.branch}`, pr: b.pr, state: st }); else keep.push(b);
      }
      if (!keep.length) continue;
      if (keep.length === p.branches.length) { out.push(mark(it, p, bad)); continue; }
      out.push(mark({ ...it, title: BATCH_TITLE[p.kind](keep.length), payload: { ...p, branches: keep, count: keep.length } }, { ...p, branches: keep, count: keep.length }, bad));
      continue;
    }
    out.push(it);
  }
  return { items: out, dropped, unchecked };
}

// The PRs the queue's rows are about, as `owner/repo#n` keys: a branch item's PR (and a batch's members), a card's linked PRs.
// The reconcile fetches these first.
export function queuePrKeys({ queue = [], items = [], cards = [] } = {}) {
  const bySource = new Map(items.map(i => [i.sourceId, i]));
  const byCard = new Map(cards.map(c => [c.id, c]));
  const keys = new Set();
  const add = ref => { if (ref && ref.repo && ref.n) keys.add(`${ref.repo}#${ref.n}`); };
  const addCard = c => { for (const p of (c && c.prs) || []) add(p.repo && p.n ? { repo: p.repo, n: p.n } : null); };
  for (const row of queue) {
    if (row.kind === 'branch') {
      const p = ((bySource.get(row.sourceId) || {}).payload) || {};
      add(prRefOf(p));
      for (const b of p.branches || []) add(prRefOf(b));
    } else if (row.kind === 'batch') {
      for (const c of row.cards || []) addCard(byCard.get(c.cardId));
    } else addCard(byCard.get(row.cardId));
  }
  return [...keys];
}
