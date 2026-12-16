// The Efforts tab's Worktrees list: grouping, ordering and wording, kept out of the component so a test can import them without the page.
// The scan itself comes from the server (worktreesApi.js); the page never runs git.

export const CLASS_ORDER = { safe: 0, 'needs a look': 1, unknown: 2 };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Orphaned (no effort links it), Conflict (two efforts claim it: both are shown, nothing is picked), Suggested (one effort probably owns it by a name, branch or ticket match; nothing is
// stored) and Linked (an agent stored the link with start_effort), in that order; inside a group the safe ones come first.
export function groupWorktrees(items = [], kind = 'all') {
  const rows = items.filter(i => kind === 'all' || i.kind === kind);
  const order = (a, b) => (CLASS_ORDER[a.class] ?? 3) - (CLASS_ORDER[b.class] ?? 3) || String(a.repo).localeCompare(String(b.repo)) || String(a.branch || a.path).localeCompare(String(b.branch || b.path));
  const pick = (state, suggested = false) => rows.filter(i => i.link.state === state && (state !== 'linked' || !!i.link.suggested === suggested)).sort(order);
  return [
    { key: 'orphaned', title: 'Orphaned', note: 'no effort links it', rows: pick('orphaned') },
    { key: 'conflict', title: 'Conflict', note: 'two efforts claim it; nothing is picked for you', rows: pick('conflict') },
    { key: 'suggested', title: 'Suggested', note: 'matched to an effort by name; no link is stored', rows: pick('linked', true) },
    { key: 'linked', title: 'Linked', note: 'an effort stored the link', rows: pick('linked') },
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
  if (it.mergedCommits) f.push(`${plural(it.mergedCommits.count, 'commit')} in merged PR${it.mergedCommits.prs.length === 1 ? '' : 's'} ${it.mergedCommits.prs.map(n => `#${n}`).join(', ')}`);
  if (it.aheadOfBase != null && it.aheadOfBase > 0) f.push(`${plural(it.aheadOfBase, 'commit')} ahead of ${it.base || 'base'}`);
  if (it.merged) f.push('on base');
  if (it.pr) f.push(`PR #${it.pr.n} ${it.pr.state}`);
  if (it.kind === 'worktree') f.push(it.terminal === 'live' ? `live terminal ${it.terminals.join(', ')}` : it.terminal === 'unknown' ? 'terminal unknown' : 'no terminal');
  if (it.ageDays != null) f.push(it.ageDays === 0 ? 'last commit today' : `last commit ${plural(it.ageDays, 'day')} ago`);
  if (it.head) f.push(it.head);
  return f;
}

// What the link column says: the effort and why, or that nothing links it. A name match is labeled a suggestion, never a link.
export function linkText(link) {
  if (link.state === 'orphaned') return 'Orphaned';
  if (link.state === 'conflict') return `Conflict: ${link.efforts.map(e => (e.source === 'suggested' ? `${e.name} (suggested)` : e.name)).join(' or ')}`;
  return link.suggested ? `Suggested: ${link.efforts[0].name}` : link.efforts[0].name;
}

// The content-in-main label, shown only where it says something: a yes (the squash merge case) or an unknown. A no is what most rows with commits ahead are.
export function contentNote(it) {
  const c = it.contentInMain;
  if (!c || c.state === 'no') return '';
  return c.state === 'yes' ? `Content already in ${it.base || 'main'}: ${c.evidence}` : `Content in ${it.base || 'main'}: unknown (${c.evidence})`;
}
export const linkWhy = link => link.efforts.map(e => (link.state === 'conflict' ? `${e.name}: ${e.via}` : e.via)).join('; ');

export function countsText(c = {}) {
  return `${c.worktrees || 0} worktrees, ${c.branches || 0} branches: ${c.orphaned || 0} orphaned, ${c.safeOrphans || 0} of them safe to remove`;
}

export const checkedText = scan => (scan && scan.at ? `Last checked ${new Date(scan.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Not scanned yet');
