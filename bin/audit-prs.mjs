#!/usr/bin/env node
// Audit: does the board match the real work? Lists the user's open PRs and PRs merged in the last N days (five repos, from gh), then checks the board
// (the running server's /api/state, so it sees what the page shows) for open PRs with no card (a merged PR needs none), PRs whose ticket key names a card that does not list them,
// a card chip state that live GitHub contradicts, and a card column that disagrees.
//   node bin/audit-prs.mjs [--since 2026-11-23 | --days 7] [--url http://127.0.0.1:4177] [--json]
// Exit 0 when nothing is missing and nothing disagrees, 1 otherwise. Read-only.
import { listMyPrs } from '../lib/seed.mjs';
import { auditPrs } from '../lib/audit.mjs';

const args = process.argv.slice(2), flag = (n, d) => { const i = args.indexOf('--' + n); return i < 0 ? d : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const url = String(flag('url', process.env.BOARD_URL || 'http://127.0.0.1:4177')).replace(/\/$/, '');
const since = flag('since', null), days = since ? Math.max(1, Math.ceil((Date.now() - Date.parse(since + 'T00:00:00')) / 864e5)) : Number(flag('days', 7));
const { prs, errors } = await listMyPrs(undefined, { days });
const mine = since ? prs.filter(p => p.state === 'open' || Date.parse(p.mergedAt) >= Date.parse(since + 'T00:00:00')) : prs;
let board;
try { board = (await (await fetch(url + '/api/state')).json()).board; } catch (e) { console.error('cannot read ' + url + '/api/state: ' + e.message); process.exit(2); }
const r = auditPrs(mine, board.cards);
if (flag('json', false)) console.log(JSON.stringify({ errors, ...r }, null, 1));
else {
  console.log(`${mine.length} PRs (${mine.filter(p => p.state === 'open').length} open, ${mine.filter(p => p.state === 'merged').length} merged) · ${board.cards.length} cards`);
  errors.forEach(e => console.log('gh error: ' + e));
  console.log(`missing (open PR, no card): ${r.missing.length}` + r.missing.map(p => `\n  ${p.repo.split('/')[1]}#${p.number} ${p.state} ${p.title.slice(0, 70)}`).join(''));
  console.log(`unlinked (ticket matches a card that does not list the PR): ${r.unlinked.length}` + r.unlinked.map(u => `\n  ${u.pr.repo.split('/')[1]}#${u.pr.number} -> ${u.card}`).join(''));
  console.log(`disagree: ${r.disagree.length}` + r.disagree.map(d => `\n  ${d.card} (${d.col}): ${d.why}`).join(''));
}
process.exit(r.missing.length || r.unlinked.length || r.disagree.length || errors.length ? 1 : 0);
