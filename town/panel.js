// The details panel (round 5 item 7). One click on a building, or on a telegram, opens it with that effort's
// board facts and nothing else: what the snapshot carries (state, merged PRs, open questions, runs, parent,
// sub-efforts, dates) and a link to its card. A telegram opens it on the effort's open questions, its link on the
// decision card. Esc, the close button or a click on empty ground closes it.
const DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const day = iso => { const d = iso && new Date(iso); return d && !isNaN(d) ? DATE.format(d) : null; };
const STATE = { active: 'Active', 'needs-you': 'Needs you', closed: 'Closed', paused: 'Paused', blocked: 'Blocked' };

// The rows for one effort, from the snapshot only. Exported so the check can rebuild them independently of the DOM.
export function effortFacts(snap, e, { question = false } = {}) {
  const rows = [], subs = snap.efforts.filter(x => x.parentId === e.id), ids = new Set([e.id, ...subs.map(x => x.id)]);
  const runs = snap.runs.filter(r => ids.has(r.effortId)), running = runs.filter(r => r.status === 'running').length, blocked = runs.filter(r => r.status === 'blocked').length;
  rows.push(['State', (STATE[e.state] || e.state) + (e.state === 'closed' ? (e.everShipped ? ', shipped' : ', not shipped') : '')]);
  if (question || e.questions > 0) rows.push(['Open questions', String(e.questions || 0)]);
  rows.push(['Merged PRs', String(e.mergedPrs || 0)]);
  if (running || blocked) rows.push(['Workers', [running && `${running} running`, blocked && `${blocked} blocked`].filter(Boolean).join(', ')]);
  const parent = e.parentId && snap.efforts.find(x => x.id === e.parentId);
  if (parent) rows.push(['Part of', parent.name]);
  if (subs.length) rows.push(['Sub-efforts', `${subs.filter(x => x.state !== 'closed').length} open of ${subs.length}`]);
  if (day(e.createdAt)) rows.push(['Started', day(e.createdAt)]);
  if (e.closedAt && day(e.closedAt)) rows.push(['Closed', day(e.closedAt)]);
  return rows;
}

export function createPanel({ snap, cards, onClose }) {
  const el = document.createElement('aside'); el.id = 'panel'; el.hidden = true; el.setAttribute('aria-live', 'polite');
  document.body.append(el);
  let current = null;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function open(effort, { question = false, others = [] } = {}) {
    const s = snap(), which = question ? 'decision' : 'effort', id = question ? (effort.decisionCardId || effort.cardId) : effort.cardId;
    current = { effort, question };
    el.dataset.effortId = effort.id; el.dataset.which = which;
    el.innerHTML = `<header><h2>${esc(effort.name)}</h2><button type="button" class="close" aria-label="Close">×</button></header>
      <dl>${effortFacts(s, effort, { question }).map(([k, v]) => `<div data-fact="${esc(k)}"${question && k === 'Open questions' ? ' class="focus"' : ''}><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${others.length ? `<p class="others">Also here: ${others.map(o => `<button type="button" class="other" data-effort-id="${esc(o.id)}">${esc(o.name)}</button>`).join(' ')}</p>` : ''}
      ${id ? `<a class="open-card" href="/#card=${encodeURIComponent(id)}">${question ? 'Open decision card' : 'Open card'}</a>` : '<p class="nocard">No card</p>'}`;
    el.hidden = false;
    el.querySelector('.close').onclick = () => close();
    for (const b of el.querySelectorAll('button.other')) b.onclick = () => { const o = s.efforts.find(x => x.id === b.dataset.effortId); if (o) open(o, { others: [effort, ...others.filter(x => x !== o)] }); };
    const a = el.querySelector('a.open-card');
    if (a) { a.onclick = ev => { ev.preventDefault(); cards.open(effort, ev, which); }; a.onauxclick = ev => { if (ev.button === 1) { ev.preventDefault(); cards.open(effort, ev, which); } }; a.focus({ preventScroll: true }); }
  }
  function close() { if (el.hidden) return; el.hidden = true; current = null; onClose?.(); }
  return { open, close, get current() { return current; }, el };
}
