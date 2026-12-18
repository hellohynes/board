// The details panel: one click on a building, or on a telegram, opens it. It is a floating, non-modal sheet in Look 4
// (weathered paper, engraved header band; look4.css). Buildings listed in REAL_EFFORTS show the board's real tasks,
// fetched when they are clicked; every other building shows the board facts the sample snapshot carries.
// If the real data cannot be fetched, the panel falls back to the sample facts and says so in a plain note.
// A telegram opens it on the effort's open questions, its link on the decision card. Esc, the close button or a click on empty ground closes it.
import { REAL_EFFORTS, REAL_EFFORT_URL, tierFor } from './config.js';
import { headerBand, initialsOf } from './look4.js';

const DATE = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const day = iso => { const d = iso && new Date(iso); return d && !isNaN(d) ? DATE.format(d) : null; };
const STATE = { active: 'Active', 'needs-you': 'Needs you', closed: 'Closed', paused: 'Paused', blocked: 'Blocked' };
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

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

const BADGE = { 'Waiting on you': 'warn', 'Awaiting you': 'warn', Blocked: 'crit', 'Needs changes': 'crit', 'Changes requested': 'crit', 'Ready to merge': 'pos', Mergeable: 'pos', Answered: 'pos', Working: 'info', Responding: 'info' };
const ago = iso => { const t = Date.parse(iso); if (isNaN(t)) return ''; const m = Math.floor(Math.max(0, Date.now() - t) / 60000); if (m < 1) return 'just now'; if (m < 60) return `${m} min`; const h = Math.floor(m / 60); return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d`; };
const capital = s => s ? s[0].toUpperCase() + s.slice(1) : s;

// The real task list, grouped by stage in the order the endpoint sends (column order). The Done group starts folded.
export function tasksHtml(tasks, { doneOpen = false } = {}) {
  if (!tasks.length) return '<p class="note note--quiet">No tasks in this effort yet.</p>';
  const groups = []; for (const t of tasks) { const g = groups.find(x => x.stage === t.stage); g ? g.items.push(t) : groups.push({ stage: t.stage, items: [t] }); }
  return groups.map(g => {
    const done = g.stage === 'Done';
    const head = done ? `<h3 class="h"><button type="button" class="fold" aria-expanded="${doneOpen}">${esc(g.stage)} <span class="n">${g.items.length}</span></button></h3>` : `<h3 class="h">${esc(g.stage)} <span class="n">${g.items.length}</span></h3>`;
    const rows = !done || doneOpen ? `<ul class="tasks">${g.items.map(t => `<li class="task" data-task="${esc(t.id)}"><span class="task__title">${esc(t.title)}</span><span class="task__meta">${t.label && t.label !== t.stage ? `<span class="badge" data-t="${BADGE[t.label] || 'neutral'}">${esc(t.label)}</span>` : ''}${t.since ? `<span title="${esc(t.since)}">since ${esc(ago(t.since))}</span>` : ''}</span></li>`).join('')}</ul>` : '';
    return `<section aria-label="${esc(g.stage)}">${head}${rows}</section>`;
  }).join('');
}

export function createPanel({ snap, cards, onClose, fetchJson = u => fetch(u).then(r => { if (!r.ok) throw new Error(`${u} ${r.status}`); return r.json(); }) }) {
  const el = document.createElement('aside'); el.id = 'panel'; el.hidden = true; el.setAttribute('aria-live', 'polite'); el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'false'); el.setAttribute('aria-labelledby', 'ov-title');
  document.body.append(el);
  let current = null, seq = 0, doneOpen = false, redraw = null;

  // The bottom edge stops above the map inset, so the panel never covers a scene control.
  function place() {
    const inset = document.getElementById('inset'), r = inset && inset.getBoundingClientRect();
    el.style.setProperty('--panel-bottom', r && r.height ? `${Math.round(innerHeight - r.top + 12)}px` : '24px');
  }
  addEventListener('resize', () => { if (!el.hidden) place(); });

  function frame({ tier, name, initials, area, code, since, metaHtml, bodyHtml }) {
    const tools = '<div class="tools"><button type="button" class="iconbtn close" aria-label="Close panel">&#10005;</button></div>';
    const band = headerBand({ tier, initials, area, name, code: code || '', since });
    return `<div class="sheet-wrap"><div class="sheet"><div class="grain" aria-hidden="true"></div>
      <header class="head">${tier === 0 ? `<div class="hbrow">${band}${tools}</div>` : `<div class="hbrow hbrow--end">${tools}</div>${band}`}<div class="meta">${metaHtml}</div></header>
      <div class="body" tabindex="0" role="region" aria-label="Details, scrollable">${bodyHtml}</div></div></div>`;
  }

  function show(html, effort, which, others, { focusTitle = true } = {}) {
    const s = (snap && snap()) || { efforts: [], runs: [], regions: [] }, keep = el.querySelector('.body')?.scrollTop || 0;
    el.dataset.effortId = effort.id; el.dataset.which = which;
    el.innerHTML = html;
    el.hidden = false; place();
    const b = el.querySelector('.body'); if (b && !focusTitle) b.scrollTop = keep;
    el.querySelector('.close').onclick = () => close();
    for (const x of el.querySelectorAll('button.other')) x.onclick = () => { const o = s.efforts.find(y => y.id === x.dataset.effortId); if (o) open(o, { others: [effort, ...others.filter(y => y !== o)] }); };
    const a = el.querySelector('a.open-card');
    if (a) { a.onclick = ev => { ev.preventDefault(); cards.open(effort, ev, which); }; a.onauxclick = ev => { if (ev.button === 1) { ev.preventDefault(); cards.open(effort, ev, which); } }; }
    const f = el.querySelector('.fold'); if (f) f.onclick = () => { doneOpen = !doneOpen; redraw?.({ focusTitle: false }); el.querySelector('.fold')?.focus({ preventScroll: true }); };
    if (focusTitle) el.querySelector('#ov-title')?.focus({ preventScroll: true });
  }

  const linkHtml = (which, id) => id ? `<a class="open-card" href="/#card=${encodeURIComponent(id)}">${which === 'decision' ? 'Open decision card' : 'Open card'}</a>` : '<p class="nocard">No card</p>';
  const othersHtml = others => others.length ? `<p class="others">Also here: ${others.map(o => `<button type="button" class="linkbtn other" data-effort-id="${esc(o.id)}">${esc(o.name)}</button>`).join(' ')}</p>` : '';

  // What the sample snapshot says about one effort: the header band by its sub-effort count, and the fact rows.
  function sampleView(effort, { question, others, note }, opts) {
    const s = snap(), which = question ? 'decision' : 'effort', id = question ? (effort.decisionCardId || effort.cardId) : effort.cardId;
    const subs = s.efforts.filter(x => x.parentId === effort.id), top = effort.parentId ? s.efforts.find(x => x.id === effort.parentId) : effort;
    const region = (s.regions || []).find(r => r.id === (top && top.region));
    const rows = effortFacts(s, effort, { question }).map(([k, v]) => `<div data-fact="${esc(k)}"${question && k === 'Open questions' ? ' class="focus"' : ''}><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
    show(frame({
      tier: tierFor(subs.length), name: effort.name, initials: initialsOf(effort.name), area: (region && region.name) || 'Town', since: effort.createdAt,
      metaHtml: `<span>${esc(STATE[effort.state] || effort.state)}</span><span>Sample data</span>`,
      bodyHtml: `${note ? `<p class="note" role="status" data-note="fallback">${esc(note)}</p>` : ''}<dl>${rows}</dl>${othersHtml(others)}${linkHtml(which, id)}`,
    }), effort, which, others, opts);
  }

  // The real building: the header band by task count, the board's code and area, and its tasks.
  function realView(effort, real, { others }, opts) {
    const e = real.effort, n = real.tasks.length, cardEffort = { ...effort, cardId: e.id };
    show(frame({
      tier: tierFor(n), name: e.title, initials: initialsOf(e.title), area: capital(e.area || 'Dialpad'), code: e.code, since: e.since,
      metaHtml: `<span class="code">${esc(e.code || e.id)}</span><span>${esc(e.area ? capital(e.area) + ' · ' : '')}${esc(e.state)}</span><span data-source="live">Live from the board</span>`,
      bodyHtml: `<p class="intro" data-count="${n}">${n} ${n === 1 ? 'task' : 'tasks'}.</p>${tasksHtml(real.tasks, { doneOpen })}${othersHtml(others)}<p style="margin-top:var(--sp-4)">${linkHtml('effort', e.id)}</p>`,
    }), cardEffort, 'effort', others, opts);
  }

  async function open(effort, { question = false, others = [] } = {}) {
    const my = ++seq, realId = !question && REAL_EFFORTS[effort.id];
    current = { effort, question };
    if (!realId) { redraw = opts => sampleView(effort, { question, others }, opts); redraw(); return; }
    // A real building: the sample header at once with a loading line, then the board's tasks.
    redraw = null; sampleView(effort, { question, others, note: 'Loading this effort from the board…' });
    try {
      const real = await fetchJson(REAL_EFFORT_URL + encodeURIComponent(realId));
      if (!real || !real.ok || !Array.isArray(real.tasks) || !real.effort) throw new Error('unexpected answer');
      if (my !== seq) return;
      redraw = opts => realView(effort, real, { others }, opts); redraw();
    } catch (err) {
      if (my !== seq) return;
      redraw = opts => sampleView(effort, { question, others, note: `Could not reach the board (${err.message}). Showing sample data instead.` }, opts); redraw();
    }
  }
  // A building opened by effort id (the Denver town): the board's real tasks, fetched on click. `known` is the effort's row from the efforts
  // list, which stands in for the tasks, with a plain note, when the board cannot be reached.
  function listFacts(known) {
    if (!known) return '';
    const rows = [['State', STATE[known.state] || known.state], ['Merged PRs', String(known.mergedPrs || 0)], ['Tasks', String(known.tasks || 0)]];
    return `<dl>${rows.map(([k, v]) => `<div data-fact="${esc(k)}"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;
  }
  async function openEffort(id, { known = null } = {}) {
    const my = ++seq, name = (known && known.title) || id, stub = { id, name, cardId: id };
    current = { effort: stub, question: false };
    const view = (note, body) => frame({
      tier: 0, name, initials: initialsOf(name), area: capital((known && (known.areaName || known.area)) || 'Dialpad'), code: (known && known.code) || '', since: known && known.createdAt,
      metaHtml: `<span class="code">${esc((known && known.code) || id)}</span><span>${esc(known ? STATE[known.state] || known.state : '')}</span>`,
      bodyHtml: `<p class="note" role="status" data-note="${note.key}">${esc(note.text)}</p>${body}${linkHtml('effort', id)}`,
    });
    redraw = null; show(view({ key: 'loading', text: 'Loading this effort from the board…' }, listFacts(known)), stub, 'effort', []);
    try {
      const real = await fetchJson(REAL_EFFORT_URL + encodeURIComponent(id));
      if (!real || !real.ok || !Array.isArray(real.tasks) || !real.effort) throw new Error('unexpected answer');
      if (my !== seq) return;
      redraw = opts => realView(stub, real, { others: [] }, opts); redraw();
    } catch (err) {
      if (my !== seq) return;
      redraw = opts => show(view({ key: 'fallback', text: `Could not reach the board (${err.message}). Showing the facts from the effort list instead.` }, listFacts(known)), stub, 'effort', [], opts); redraw();
    }
  }
  // A building that stands for several efforts (a parent and the sub-efforts that serve it, or a merged block): each effort with its code and a link.
  function openShared(building) {
    const members = building.members || [], stub = { id: building.id, name: building.name, cardId: null };
    ++seq; current = { effort: stub, question: false }; redraw = null;
    const rows = members.map(m => `<li class="task" data-effort="${esc(m.id)}"><span class="task__title">${m.parentId ? '<span aria-hidden="true">&#8627; </span>' : ''}${esc(m.title)}</span><span class="task__meta"><span class="code">${esc(m.code || m.id)}</span><span>${esc(STATE[m.state] || m.state)}</span><span>${m.mergedPrs || 0} merged ${m.mergedPrs === 1 ? 'PR' : 'PRs'}</span><a class="open-card" href="/#card=${encodeURIComponent(m.id)}">Open card</a></span></li>`).join('');
    show(frame({
      tier: tierFor(members.length), name: building.name, initials: initialsOf(building.name), area: building.areaName || capital(building.area || 'Dialpad'), code: '', since: null,
      metaHtml: `<span>${members.length} efforts</span><span>${building.prs || 0} merged PRs</span><span data-source="live">Live from the board</span>`,
      bodyHtml: `<p class="intro" data-count="${members.length}">${members.length} efforts share this building.</p><ul class="tasks" data-shared="${esc(building.id)}">${rows}</ul>`,
    }), stub, 'effort', []);
  }
  // One entry for the page: a building with one effort opens that effort; a shared one lists its efforts.
  function openBuilding(building) {
    const m = building.members || [];
    return m.length > 1 ? openShared(building) : openEffort(building.effortIds[0], { known: m[0] || null });
  }
  function close() { if (el.hidden) return; seq++; el.hidden = true; current = null; redraw = null; onClose?.(); }
  return { open, openEffort, openShared, openBuilding, close, get current() { return current; }, el };
}
