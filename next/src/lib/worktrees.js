// The Efforts tab's Worktrees list: grouping, ordering and wording, kept out of the component so a test can import them without the page.
// The scan itself comes from the server (worktreesApi.js); the page never runs git.

export const CLASS_ORDER = { safe: 0, 'needs a look': 1, unknown: 2 };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Orphaned (no effort links it), Conflict (two efforts claim it: both are shown, nothing is picked) and Linked, in that order; inside a group the safe ones come first.
export function groupWorktrees(items = [], kind = 'all') {
  const rows = items.filter(i => kind === 'all' || i.kind === kind);
  const order = (a, b) => (CLASS_ORDER[a.class] ?? 3) - (CLASS_ORDER[b.class] ?? 3) || String(a.repo).localeCompare(String(b.repo)) || String(a.branch || a.path).localeCompare(String(b.branch || b.path));
  const pick = state => rows.filter(i => i.link.state === state).sort(order);
  return [
    { key: 'orphaned', title: 'Orphaned', note: 'no effort links it', rows: pick('orphaned') },
    { key: 'conflict', title: 'Conflict', note: 'two efforts claim it; nothing is picked for you', rows: pick('conflict') },
    { key: 'linked', title: 'Linked', note: 'one effort links it', rows: pick('linked') },
  ].filter(g => g.rows.length);
}

// The row's name: the folder for a worktree, the branch for a branch.
export const rowName = it => (it.kind === 'worktree' ? (it.path || '').split('/').filter(Boolean).pop() || it.branch || '(unnamed)' : it.branch);
export const rowWhere = it => (it.kind === 'worktree' ? (it.path || '').replace(/^\/Users\/[^/]+/, '~') : 'branch, no worktree');

// The facts on one row, short and in a fixed order.
export function rowFacts(it) {
  const f = [];
  if (it.kind === 'worktree') f.push(it.missing ? 'folder gone' : it.dirty == null ? 'status unknown' : it.dirty === 0 ? 'clean' : plural(it.dirty, 'changed path'));
  f.push(it.unpushed == null ? 'pushed? unknown' : it.unpushed === 0 ? 'all pushed' : `${plural(it.unpushed, 'commit')} on no remote`);
  if (it.aheadOfBase != null && it.aheadOfBase > 0) f.push(`${plural(it.aheadOfBase, 'commit')} ahead of ${it.base || 'base'}`);
  if (it.merged) f.push('on base');
  if (it.pr) f.push(`PR #${it.pr.n} ${it.pr.state}`);
  if (it.kind === 'worktree') f.push(it.terminal === 'live' ? `live terminal ${it.terminals.join(', ')}` : it.terminal === 'unknown' ? 'terminal unknown' : 'no terminal');
  if (it.ageDays != null) f.push(it.ageDays === 0 ? 'last commit today' : `last commit ${plural(it.ageDays, 'day')} ago`);
  if (it.head) f.push(it.head);
  return f;
}

// What the link column says: the effort and why, or that nothing links it.
export function linkText(link) {
  if (link.state === 'orphaned') return 'Orphaned';
  if (link.state === 'conflict') return `Conflict: ${link.efforts.map(e => e.name).join(' or ')}`;
  return link.efforts[0].name;
}
export const linkWhy = link => link.efforts.map(e => (link.state === 'conflict' ? `${e.name}: ${e.via}` : e.via)).join('; ');

export function countsText(c = {}) {
  return `${c.worktrees || 0} worktrees, ${c.branches || 0} branches: ${c.orphaned || 0} orphaned, ${c.safeOrphans || 0} of them safe to remove`;
}

export const checkedText = scan => (scan && scan.at ? `Last checked ${new Date(scan.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Not scanned yet');
