// PRs linked to a card by an event. A `pr` event on a card with refs.pr (owner/repo#n) says that PR belongs to that card: the
// scribe's PR sweep writes one when a PR joins an effort card that has no card file (a decision card, a hand card), and an
// agent's pr-comments or pr-watch result reported through event.mjs does the same. The link is read at payload time and costs no
// extra gh call: the deriver already tracks a linked PR and its review threads like any other.
import { readEvents } from './events.mjs';
import { statSync } from 'node:fs';
import { join } from 'node:path';

const PR = /^([\w.-]+\/[\w.-]+)#(\d+)$/;
export const parsePrRef = s => { const m = PR.exec(String(s || '')); return m ? { repo: m[1], n: Number(m[2]) } : null; };

// events: [{ card, kind, refs }] -> Map(cardId -> [{ repo, n }])
export function linksFromEvents(events = []) {
  const out = new Map();
  for (const e of events) {
    const p = e && e.kind === 'pr' && e.card && e.refs ? parsePrRef(e.refs.pr) : null;
    if (!p) continue;
    const list = out.get(e.card) || [];
    if (!list.some(x => x.repo === p.repo && x.n === p.n)) list.push(p);
    out.set(e.card, list);
  }
  return out;
}

let fileCache = { key: '', links: new Map() };
// The links from the store's events table, or from events.jsonl in file mode.
export function loadPrLinks({ db = null, dir = null } = {}) {
  if (db) {
    const rows = db.prepare("SELECT task_id AS card, kind, refs FROM events WHERE kind = 'pr' AND json_extract(refs, '$.pr') IS NOT NULL").all();
    return linksFromEvents(rows.map(r => { let refs = null; try { refs = JSON.parse(r.refs); } catch { /* a broken row links nothing */ } return { card: r.card, kind: r.kind, refs }; }));
  }
  if (!dir) return new Map();
  const f = join(dir, 'events.jsonl');
  try {
    const key = String(statSync(f).mtimeMs);
    if (fileCache.key !== f + key) fileCache = { key: f + key, links: linksFromEvents(readEvents(f).events) };
    return fileCache.links;
  } catch { return new Map(); }
}

// cards: payload cards. Adds each linked PR a card does not already list; a card folded into an effort head hands its PRs to the head.
// live: the deriver's map ("repo#n" -> record), so a linked chip starts with its live state instead of "open".
export function withLinkedPrs(cards, links, live = {}) {
  if (!links || !links.size) return cards;
  const byId = new Map(cards.map(c => [c.id, c]));
  const target = id => { const c = byId.get(id); return c && c.collapsedInto && byId.has(c.collapsedInto) ? c.collapsedInto : id; };
  const add = new Map();
  for (const [id, list] of links) {
    if (!byId.has(id)) continue;
    const t = target(id);
    const have = add.get(t) || [];
    for (const p of list) if (!have.some(x => x.repo === p.repo && x.n === p.n)) have.push(p);
    add.set(t, have);
  }
  return cards.map(c => {
    const extra = (add.get(c.id) || []).filter(p => !(c.prs || []).some(x => x.n === p.n && (!x.repo || x.repo === p.repo)));
    if (!extra.length) return c;
    return { ...c, prs: [...(c.prs || []), ...extra.map(p => ({ n: p.n, repo: p.repo, state: (live.prs && live.prs[`${p.repo}#${p.n}`] && live.prs[`${p.repo}#${p.n}`].state) || 'open' }))] };
  });
}
