(function () {
  var data = { streams: [], cards: [], asOf: '' }, scribe = null, live = { prs: {}, jira: {}, agents: {}, sources: {}, inbox: [] }, serverError = null, warnings = [], loaded = false, online = false, chatReplies = {}, clockSkew = 0;
  var icons = JSON.parse(document.getElementById('board-icons').textContent);
  // The one column list: this order is the board's order, left to right (top to bottom on a narrow screen).
  // Blocked and With chief ids match BLOCKED_COL and WITH_CHIEF_COL in lib/columns.mjs. A column is open when it has cards, except Done (open only when you open it).
  var COLS = [
    { id: 'responding', title: 'Responding', color: 'var(--dt-color-surface-ai)' },
    { id: 'building', title: 'Building', color: 'var(--dt-color-surface-info-strong)' },
    { id: 'waiting', title: 'Waiting on you', color: 'var(--dt-color-surface-warning-strong)' },
    { id: 'blocked', title: 'Blocked', color: 'var(--dt-color-surface-critical-strong, var(--dt-color-surface-warning-strong))' },
    { id: 'chief', title: 'With chief', color: 'var(--dt-color-magenta-300)' },
    { id: 'review', title: 'In review', color: 'var(--dt-color-surface-brand-strong)' },
    { id: 'needs', title: 'Needs changes', color: 'var(--dt-color-surface-critical-strong, var(--dt-color-surface-warning-strong))' },
    { id: 'ready', title: 'Ready to merge', color: 'var(--dt-color-surface-positive-strong)' },
    { id: 'idle', title: 'Idle', color: 'var(--dt-color-surface-bold)' },
    { id: 'done', title: 'Done', color: 'var(--dt-color-surface-bold)', closedByDefault: true }
  ];
  var BADGE = { 'Responding': 'ai', 'Working': 'info', 'Idle': 'subtle', 'Blocked': 'critical', 'Awaiting you': 'warning', 'Awaiting review': 'bulletin', 'Mergeable': 'success', 'Approved, checks running': 'info', 'Approved, checks failing': 'critical', 'Done': 'subtle', 'Answered': 'success', 'With chief': 'decorate-magenta-300', 'Approved, waiting for checks': 'bulletin', 'Approved, not mergeable yet': 'bulletin', 'Changes requested': 'critical', 'Conflicts': 'critical', 'Checks failing': 'critical', 'Closed, not merged': 'subtle' };
  var themes = JSON.parse(document.getElementById('board-themes').textContent);
  var COL_DEFAULT = 320, COL_MIN = 240, COL_MAX = 640;
  var DRAWER_MIN = 320, DRAWER_SHARE = 0.33; // first-open width is a third of the window (drawerDefault below); the most the user can drag the drawer to is half the work area (drawerMax below)
  var MOBILE = window.matchMedia('(max-width: 760px)');

  // Everything is kept for the session only (sessionStorage). Every access is guarded: the page works without storage.
  function store(key, value) {
    try { if (value === undefined) return window.sessionStorage.getItem(key); window.sessionStorage.setItem(key, value); } catch (e) { /* storage unavailable */ }
    return null;
  }
  function loadJson(key, fallback) { try { return JSON.parse(store(key)) || fallback; } catch (e) { return fallback; } }
  // The layout (panel mode, drawer width, column widths) is remembered across tabs and reloads: localStorage first, sessionStorage if that is blocked.
  function lstore(key, value) {
    try { if (value === undefined) return window.localStorage.getItem(key); window.localStorage.setItem(key, value); return null; } catch (e) { return store(key, value); }
  }
  var saved = (function () { try { return JSON.parse(lstore('board.layout')) || loadJson('board.layout', {}); } catch (e) { return {}; } })();
  var state = {
    streams: {}, q: '', earlierOpen: false, sel: null, page: 'board', sOpen: {}, sGroups: {},
    mode: saved.mode === 'overlay' ? 'overlay' : 'push',
    drawerW: saved.drawerW || null, // null until the user drags: the drawer then follows drawerDefault()
    colW: saved.colW || {},
    // columns you opened (true) or closed (false) by hand; a column not listed follows its default (open when it has cards)
    cols: (function () { var o = {}, s = saved.cols || {}; COLS.forEach(function (c) { if (typeof s[c.id] === 'boolean') o[c.id] = s[c.id]; }); return o; })(),
    answers: {}, drafts: {}, noteOpen: {}, ctxOpen: {}, pending: [], view: null, att: {}, chat: { to: 'chief', msgs: [] }
  };
  (loadJson('board.sOpen', []) || []).forEach(function (id) { state.sOpen[id] = true; }); // expanded Streams rows survive a reload in this tab
  function persist() { lstore('board.layout', JSON.stringify({ mode: state.mode, drawerW: state.drawerW, colW: state.colW, cols: state.cols })); }

  // ---------- drafts: unsent text and choices survive a reload ----------
  // state.drafts is the working copy ({ cardId: { comment, note, opt, dec } }, chat under BoardDrafts.CHAT per recipient). It is read from localStorage at load and written there 300 ms after the last edit; drafts.cjs holds the storage rules. Without storage the board works from memory, as before.
  var draftStore = BoardDrafts.create(function () { return window.localStorage; }), draftsSaved = true, draftTimer = null, draftDirty = {}, draftHolds = BoardDrafts.holds();
  var DRAFT_SAVED = 'Draft saved', DRAFT_TAB = 'Draft kept in this tab only';
  state.drafts = draftStore.load();
  state.chat.to = lstore('board.chat.to') || 'chief';
  function draftOf(card) { return state.drafts[card] || {}; }
  function setDraft(card, field, v) {
    // A sent field is empty in memory while its stored copy waits for the server; re-reading the empty field is no edit.
    if (BoardDrafts.isEmpty(field, v) && draftHolds.isHeld(card, field)) return;
    draftHolds.release(card, field);
    var m = state.drafts[card] = state.drafts[card] || {};
    if (BoardDrafts.isEmpty(field, v)) delete m[field]; else m[field] = field === 'dec' ? BoardDrafts.compactDec(v) : v;
    if (!Object.keys(m).length) delete state.drafts[card];
    draftDirty[card + '\n' + field] = [card, field];
    clearTimeout(draftTimer); draftTimer = setTimeout(flushDrafts, 300);
  }
  function flushDrafts() {
    clearTimeout(draftTimer);
    var ok = true; Object.keys(draftDirty).forEach(function (k) { var d = draftDirty[k]; ok = draftStore.save(d[0], d[1], draftOf(d[0])[d[1]]) && ok; });
    draftDirty = {}; draftsSaved = ok; paintDraftStatus();
  }
  // On send: save what is typed, empty the field in memory only, and keep the stored copy until the inbox lists the send (a send that never reaches the server comes back after a reload).
  function holdDrafts(clientId, pairs) {
    flushDrafts();
    var held = pairs.filter(function (p) { return !BoardDrafts.isEmpty(p[1], draftOf(p[0])[p[1]]); });
    draftHolds.hold(clientId, held);
    held.forEach(function (p) { var m = state.drafts[p[0]]; delete m[p[1]]; if (!Object.keys(m).length) delete state.drafts[p[0]]; });
  }
  function confirmDrafts(clientId) {
    draftHolds.confirm(clientId).forEach(function (p) { draftStore.save(p[0], p[1], null); });
  }
  window.addEventListener('pagehide', flushDrafts);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flushDrafts(); });
  // The status line next to a field says when it holds an unsent draft. A warning already there is left alone.
  function paintDraftStatus() {
    var v = state.view; if (!v) return;
    var label = draftsSaved ? DRAFT_SAVED : DRAFT_TAB;
    function put(id, has) { var el = $(id); if (!el) return; var t = el.textContent; if (t && t !== DRAFT_SAVED && t !== DRAFT_TAB) return; el.textContent = has ? label : ''; }
    function typed(el) { return !!(el && el.value.trim()); }
    if (v.type === 'chat') put('chat-status', typed($('chat-text')));
    else if (v.type === 'card') {
      var form = $('decision-form') || $('answer-form');
      put('comment-status', typed($('comment-text')));
      put('send-status', !!form && ([].some.call(form.querySelectorAll('textarea'), typed) || !!form.querySelector('input:checked')));
    }
  }
  function clearNote(el) { if (el && el.textContent !== DRAFT_SAVED && el.textContent !== DRAFT_TAB) { el.className = 'send-status'; el.textContent = ''; } }
  // A card that is gone takes its drafts with it. Only when the board loaded cleanly, so a read error never wipes them.
  function pruneDrafts() {
    draftStore.prune(function (id) { return !!cardById[id]; });
    Object.keys(state.drafts).forEach(function (id) { if (id !== BoardDrafts.CHAT && !cardById[id]) { delete state.drafts[id]; draftHolds.forgetCard(id); } });
  }

  var streamById = {}, cardById = {};
  function rebuildIndex() { streamById = {}; cardById = {}; data.streams.forEach(function (s) { streamById[s.id] = s; }); data.cards.forEach(function (c) { cardById[c.id] = c; }); }

  // Archived cards are hidden from every column, count and filter; they only show in the Archived view.
  function active() { return data.cards.filter(function (c) { return !c.archived; }); }
  function archivedCards() { return data.cards.filter(function (c) { return c.archived; }).sort(function (a, b) { return String(b.archived.at) < String(a.archived.at) ? -1 : 1; }); }

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function ico(name) { return '<span class="ico" aria-hidden="true">' + icons[name] + '</span>'; }
  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
  function $(id) { return document.getElementById(id); }

  // ---------- markdown (marked, vendored). Raw HTML in the data is escaped, links are limited to http(s)/mailto, images are dropped. ----------
  var keepHeadings = false;
  var SAFE_LINK = /^(https?:\/\/|mailto:|#)/i;
  marked.use({
    gfm: true, breaks: false,
    renderer: {
      html: function (h) { return esc(typeof h === 'string' ? h : (h && h.text) || ''); },
      image: function (href, title, text) { return esc(text || ''); },
      link: function (href, title, text) {
        if (!SAFE_LINK.test(href || '')) return text;
        return '<a class="d-link" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + text + '</a>';
      },
      heading: function (text, level) { return keepHeadings ? '<h' + (level <= 2 ? 4 : level === 3 ? 5 : 6) + ' class="md-h">' + text + '</h' + (level <= 2 ? 4 : level === 3 ? 5 : 6) + '>' : '<p><strong>' + text + '</strong></p>'; },
      codespan: function (text) { return '<code class="d-code-small">' + text.replace(/\//g, '/<wbr>') + '</code>'; },
      code: function (code, info) {
        var lang = String(info || '').split(/\s+/)[0].replace(/[^\w-]/g, '');
        return '<div class="codeblock"><div class="codeblock__bar"><span class="codeblock__lang">' + esc(lang || 'text') + '</span><button type="button" class="d-btn d-btn--muted d-btn--xs copy" data-copy>Copy</button></div><pre class="d-codeblock d-code--md"><code>' + esc(code) + '</code></pre></div>';
      }
    },
    extensions: [{
      name: 'kbd', level: 'inline',
      start: function (src) { return src.indexOf('[['); },
      tokenizer: function (src) { var m = /^\[\[([^\]\n]+)\]\]/.exec(src); if (m) return { type: 'kbd', raw: m[0], text: m[1] }; },
      renderer: function (t) { return '<kbd>' + esc(t.text) + '</kbd>'; }
    }]
  });
  // A table scrolls inside its own region instead of squeezing its columns.
  function wrapTables(html) { return html.replace(/<table>/g, '<div class="md-scroll" tabindex="0" role="region" aria-label="Table"><table>').replace(/<\/table>/g, '</table></div>'); }
  function md(src, headings) { keepHeadings = !!headings; try { return '<div class="md">' + wrapTables(marked.parse(String(src || ''), { async: false })) + '</div>'; } finally { keepHeadings = false; } }

  // ---------- search text ----------
  function cardText(c) {
    var s = streamById[c.stream] || {};
    return [c.title, s.name, c.ref, c.branch, c.status, c.need].concat(c.prs.map(function (p) { return '#' + p.n + ' ' + p.state; })).join(' \n ');
  }
  function drawerText(c) {
    var d = c.drawer || {};
    var dec = c.decision ? [c.decision.summary].concat(c.decision.blocks.map(blockText), c.decision.items.reduce(function (acc, it) { return acc.concat([it.title, it.question], (it.options || []).map(function (o) { return o.label + ' ' + o.detail; }), it.blocks.map(blockText)); }, [])) : [];
    var parts = dec.concat([d.summary, d.changed, d.waitingOn, d.next, d.link && d.link.label], d.steps || [], (d.options || []).map(function (o) { return o.label + ' ' + o.detail; }));
    return parts.concat(thread(c.id).map(function (m) { return m.who + ' ' + m.text + ' ' + (m.files || []).map(function (f) { return f.name; }).join(' '); })).join(' \n ');
  }
  function terms() { return state.q ? state.q.split(/\s+/).filter(Boolean) : []; }
  function hasAll(text, ts) { var t = text.toLowerCase(); return ts.every(function (x) { return t.indexOf(x) !== -1; }); }
  function matchKind(c) { // 'card', 'detail' or ''
    var ts = terms(); if (!ts.length) return 'card';
    var ct = cardText(c);
    if (hasAll(ct, ts)) return 'card';
    return hasAll(ct + ' \n ' + drawerText(c), ts) ? 'detail' : '';
  }
  function streamOk(c) { var keys = Object.keys(state.streams); return !keys.length || state.streams[c.stream]; }
  function visible(c) { return streamOk(c) && matchKind(c) !== ''; }
  function filtering() { return !!state.q || Object.keys(state.streams).length > 0; }

  // highlight matches inside an element's text nodes
  function unhighlight(root) {
    root.querySelectorAll('mark.hit').forEach(function (m) { var p = m.parentNode; p.replaceChild(document.createTextNode(m.textContent), m); p.normalize(); });
  }
  function highlight(root) {
    unhighlight(root);
    var ts = terms(); if (!ts.length) return;
    var re = new RegExp('(' + ts.map(function (t) { return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')', 'gi');
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: function (n) {
      var p = n.parentNode; if (!n.nodeValue.trim() || /^(TEXTAREA|SCRIPT|STYLE|BUTTON)$/.test(p.nodeName) && !p.closest('.card__open')) return NodeFilter.FILTER_REJECT;
      return re.test(n.nodeValue) ? (re.lastIndex = 0, NodeFilter.FILTER_ACCEPT) : (re.lastIndex = 0, NodeFilter.FILTER_REJECT);
    } });
    var nodes = [], n; while ((n = walker.nextNode())) nodes.push(n);
    nodes.forEach(function (node) {
      var frag = document.createDocumentFragment(), parts = node.nodeValue.split(re);
      parts.forEach(function (part, i) {
        if (!part) return;
        if (i % 2) { var m = document.createElement('mark'); m.className = 'hit'; m.textContent = part; frag.appendChild(m); }
        else frag.appendChild(document.createTextNode(part));
      });
      node.parentNode.replaceChild(frag, node);
    });
  }

  // ---------- comments ----------
  function leadName(c) { var s = streamById[c.stream]; return s && s.lead ? s.lead.name : ((s || {}).name || c.stream) + ' lead'; }
  function fmtAt(iso) { return BoardClock.stamp(iso); }
  function rel(ms) { var s = Math.max(0, (Date.now() - ms) / 1000); return s < 60 ? 'now' : s < 3600 ? Math.floor(s / 60) + 'm ago' : s < 86400 ? Math.floor(s / 3600) + 'h ago' : Math.floor(s / 86400) + 'd ago'; }
  function ageMs(c) {
    var t = c.updatedAt ? Date.parse(c.updatedAt) : NaN;
    if (isNaN(t) && c.age) { var m = /^(\d+)(m|h|d)$/.exec(c.age); if (m) t = Date.now() - m[1] * ({ m: 6e4, h: 36e5, d: 864e5 }[m[2]]); }
    var ag = agentOf(c); if (ag && ag.since && Date.parse(ag.since) > (t || 0)) t = Date.parse(ag.since);
    return t;
  }

  // ---------- live data (from the server) ----------
  function agentOf(c) { return c.terminal && live.agents ? live.agents[c.terminal] : null; }
  function jiraOf(c) { var j = c.ref && live.jira ? live.jira[c.ref] : null; return j && !j.missing ? j : null; }
  function prsOf(c) {
    return (c.prs || []).map(function (p) {
      var l = p.repo ? (live.prs || {})[p.repo + '#' + p.n] : null;
      return { n: p.n, repo: p.repo, state: l ? l.state : p.state, url: l ? l.url : (p.repo ? 'https://github.com/' + p.repo + '/pull/' + p.n : null), checks: l ? l.checks : null, stale: !!(l && l.stale) };
    });
  }
  function checksGlyph(k) {
    if (!k) return '';
    var t = k.fail ? ['fail', '✕', k.fail + ' failing'] : k.pending ? ['pending', '…', k.pending + ' running'] : k.pass ? ['pass', '✓', k.pass + ' passing'] : null;
    return t ? '<span class="pr__checks pr__checks--' + t[0] + '" title="Checks: ' + t[2] + (k.pass && t[0] !== 'pass' ? ', ' + k.pass + ' passing' : '') + '" aria-label="checks ' + t[2] + '">' + t[1] + '</span>' : '';
  }
  function prChip(p, long) {
    var inner = '#' + p.n + (long ? ' ' + p.state : '') + checksGlyph(p.checks) + '<span class="sr-only"> ' + p.state + '</span>';
    return p.url ? '<a class="pr pr--' + p.state + '" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer" title="' + esc((p.repo || '') + ' #' + p.n + ' · ' + p.state) + '">' + inner + '</a>' : '<span class="pr pr--' + p.state + '" title="' + p.state + '">' + inner + '</span>';
  }
  // "Agent ..." so a terminal that finished never reads as the card being Done, Idle or Blocked.
  var AGENT_LABEL = { working: 'Agent working', idle: 'Agent idle', blocked: 'Agent blocked', done: 'Agent done', gone: 'Terminal gone' };
  // The card's one Dialtone badge is its state (c.status). Around it, as plain text: who is holding a PR up and a Stale mark for PRs untouched for over 14 days.
  function statusChips(c) {
    var kind = BADGE[c.status] || 'subtle'; // 'decorate-*' is a Dialtone decorated badge: the default badge with a colored dot, so the label carries the meaning
    return '<span class="d-badge d-badge--' + kind + '">' + (/^decorate-/.test(kind) ? '<span class="d-badge__decorative" aria-hidden="true"></span>' : '') + '<span class="d-badge__label">' + esc(c.status) + '</span></span>' +
      (c.blockedBy ? '<span class="blocked-by">' + esc(c.blockedBy) + '</span>' : '') +
      (c.stale ? '<span class="stale-mark">Stale</span>' : ''); // plain text: the state badge is the card's only Dialtone badge
  }
  function agentChip(c) {
    var a = agentOf(c); if (!a) return '';
    return '<span class="agent agent--' + a.state + '" title="' + esc(c.terminal + (a.name ? ' · ' + a.name : '') + (a.since ? ' · changed ' + rel(Date.parse(a.since)) : '')) + '"><span class="agent__dot" aria-hidden="true"></span>' + AGENT_LABEL[a.state] + '<span class="sr-only"> (agent)</span></span>';
  }

  // ---------- replies you have not read yet: remembered in this browser only (localStorage; the page works without it) ----------
  var seen = (function () { try { return JSON.parse(window.localStorage.getItem('board.seen')) || {}; } catch (e) { return {}; } })();
  function hasNewReply(c) { return !!(c && c.lastReplyAt && (seen[c.id] || '') < c.lastReplyAt); }
  function markSeen(c) {
    if (!c || !c.lastReplyAt || !hasNewReply(c)) return;
    seen[c.id] = c.lastReplyAt;
    try { window.localStorage.setItem('board.seen', JSON.stringify(seen)); } catch (e) { /* storage unavailable: the dot just comes back after a reload */ }
  }
  // ---------- inbox: what was sent (answers, comments, chat), kept by the server and shown back ----------
  function inboxAll(kind) {
    var seen = {}, out = [];
    (live.inbox || []).forEach(function (r) { if (r.kind === kind) { seen[r.clientId] = 1; out.push({ clientId: r.clientId, kind: r.kind, cardId: r.cardId, option: r.option, answers: r.answers, text: r.text, to: r.to, files: r.files || [], at: r.at, deliveredTo: r.delivery && r.delivery.label, status: r.delivery && r.delivery.status === 'failed' ? 'failed' : r.delivery && r.delivery.status === 'sent' ? 'sent' : 'sending', error: r.delivery && r.delivery.error }); } });
    state.pending.forEach(function (p) { if (p.kind === kind && !seen[p.clientId]) out.push(p); });
    return out.sort(function (a, b) { return String(a.at) < String(b.at) ? -1 : 1; });
  }
  // Sends that cover the card as it is now: sent for this version of the page and not refused by the terminal (the server sets `counts`).
  function countedSends(c) { return ((c.decision && c.decision.answered && c.decision.answered.sends) || []).filter(function (s) { return s.counts !== false; }); }
  // The Answered mark: every open question has an answer (decision cards), or an answer went out (other cards).
  function isAnswered(c) { return !!(c && (c.decision ? countedSends(c).length && !(c.decision.open || []).length : lastAnswer(c.id))); }
  function lastAnswer(id) { var a = inboxAll('answer').filter(function (r) { return r.cardId === id && r.status !== 'failed'; }); return a.length ? a[a.length - 1] : null; }
  // Who gets a send from this card: the server decides (Ada cards go to the Ada chief) and says so when it cannot tell.
  function routeLabel(c) { return c.route ? c.route.label : 'the chief of staff'; }
  function routeNote(c) { return c.route ? '<p class="muted route-note">' + esc(c.route.note) + '</p>' : ''; }
  function targetLabel(m) { return m.deliveredTo || (m.kind === 'chat' ? (m.to && m.to.label) || 'the chief of staff' : 'the chief of staff'); }
  // One conversation: the card's comments (chief replies, hand-written notes) and what you sent, in time order.
  // Hand-written comments whose time is free text ("Today 16:50") cannot be ordered: they stay first, as written.
  function thread(id) {
    var legacy = [], timed = [];
    ((cardById[id] || {}).comments || []).forEach(function (m) {
      var t = Date.parse(m.at), item = { who: m.who, at: isNaN(t) ? m.at : fmtAt(m.at), text: m.text, files: [], status: 'seed', reply: m.who !== 'You' };
      if (isNaN(t)) legacy.push(item); else { item.t = t; timed.push(item); }
    });
    inboxAll('comment').filter(function (r) { return r.cardId === id; }).forEach(function (r) { var t = Date.parse(r.at); timed.push({ t: isNaN(t) ? Date.now() : t, who: 'You', at: fmtAt(r.at), text: r.text, files: r.files, deliveredTo: r.deliveredTo, status: r.status, error: r.error, clientId: r.clientId, kind: 'comment' }); });
    timed.sort(function (a, b) { return a.t - b.t; });
    var lastYou = null; // a reply says how long it took after the comment it answers
    timed.forEach(function (m) { if (m.kind === 'comment' && m.status === 'sent') lastYou = m.t; else if (m.reply && lastYou !== null) { m.after = BoardClock.span(m.t - lastYou); lastYou = null; } });
    return legacy.concat(timed);
  }
  // When did the newest comment or answer go out with no reply since? null when nothing is waiting (a failed or still-sending send is not waiting: the thread says so).
  function waitingSince(c) {
    var th = thread(c.id), newestReply = 0, sent = 0;
    th.forEach(function (m) { if (m.reply && m.t) newestReply = Math.max(newestReply, m.t); else if (m.kind === 'comment' && m.status === 'sent') sent = Math.max(sent, m.t); });
    if (c.respond) sent = Math.max(sent, Date.parse(c.respond.at) || 0);
    return sent && sent > newestReply ? sent : null;
  }
  function waitHtml(c) {
    var t = waitingSince(c); if (!t) return '';
    return '<li class="cmt cmt--wait" id="wait-line" title="Replies appear here the moment the chief writes one."><span class="wait__dot" aria-hidden="true"></span><span>Sent, waiting for a reply</span><span class="wait__t" data-since="' + t + '">· ' + BoardClock.span(Date.now() - t) + '</span></li>';
  }
  function statusHtml(m) {
    var cm = m.kind === 'comment';
    if (m.status === 'sent') return '<span class="cmt__sent">' + (cm ? 'Delivered to ' + (targetLabel(m) === 'the chief of staff' ? 'the chief' : esc(targetLabel(m))) : 'Sent to ' + esc(targetLabel(m))) + '</span>';
    if (m.status === 'sending') return '<span class="cmt__pending">Sending…</span>';
    if (m.status === 'failed') return '<span class="cmt__failed">' + (cm ? 'Not delivered' : 'Failed to send') + '</span><span class="cmt__err">' + esc(m.error || '') + '</span><button type="button" class="d-btn d-btn--outlined d-btn--xs" data-retry="' + esc(m.clientId) + '">Retry</button>';
    return '';
  }
  function commentHtml(m) {
    return '<li class="cmt' + (m.reply ? ' cmt--reply' : m.who === 'You' ? ' cmt--you' : '') + '"><div class="cmt__meta"><span class="cmt__who">' + esc(m.who) + '</span><span>' + esc(m.at) + '</span>' + (m.after ? '<span class="cmt__after">replied after ' + esc(m.after) + '</span>' : '') + statusHtml(m) + '</div>' + (m.text ? md(m.text) : '') + (m.files && m.files.length ? attHtml(m.files, false) : '') + '</li>';
  }
  function renderThread() { var t = $('thread'); if (t && state.view && state.view.type === 'card') { var th = thread(state.view.id); t.innerHTML = th.map(commentHtml).join('') + waitHtml(cardById[state.view.id] || { id: state.view.id }); var nc = $('no-comments'); if (nc) nc.hidden = th.length > 0; highlight(t); } }

  // ---------- attachments: paste, drop or attach; images get thumbnails, other files get chips ----------
  var ATT_MAX = 10, ATT_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|heic|pdf|txt|md|markdown|json|csv)$/i;
  var ATT_TYPES = /^(image\/|application\/pdf$|text\/plain$|text\/markdown$|application\/json$|text\/csv$)/;
  var ATT_HINT = 'Paste a screenshot with Cmd+V or drop files';
  var shotN = 0, attId = 0;
  function attOk(f) { return ATT_TYPES.test(f.type) || ((f.type === '' || f.type === 'application/octet-stream') && ATT_EXT.test(f.name)); }
  function attList(key) { return state.att[key] || (state.att[key] = []); }
  function fmtSize(n) { return n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB'; }
  function fileIcon(f) { return /pdf/i.test(f.type) || /\.pdf$/i.test(f.name) ? 'file-pdf' : /^text|json|csv|markdown/i.test(f.type) || /\.(txt|md|markdown|json|csv)$/i.test(f.name) ? 'file-text' : 'file'; }
  function attHtml(files, removable, key) {
    return files.map(function (f) {
      var x = removable ? '<button type="button" class="att__x" data-att-remove="' + esc(key) + '|' + f.id + '" aria-label="Remove ' + esc(f.name) + '">' + ico('close') + '</button>' : '';
      if (f.url && /^image\//.test(f.type || 'image/')) return '<span class="att att--img"><button type="button" class="att__open" data-zoom="' + esc(f.url) + '" data-name="' + esc(f.name) + '" aria-label="Enlarge ' + esc(f.name) + '"><img src="' + esc(f.url) + '" alt="' + esc(f.name) + '"></button>' + x + '</span>';
      return '<span class="att att--file">' + ico(fileIcon(f)) + (f.url ? '<a class="att__name" href="' + esc(f.url) + '" target="_blank" rel="noopener" title="' + esc(f.name) + '">' + esc(f.name) + '</a>' : '<span class="att__name" title="' + esc(f.name) + '">' + esc(f.name) + '</span>') + '<span class="att__size">' + fmtSize(f.size) + '</span>' + x + '</span>';
    }).join('');
  }
  function updateTray(key) {
    document.querySelectorAll('[data-att-tray]').forEach(function (t) { if (t.getAttribute('data-att-tray') === key) t.innerHTML = attHtml(attList(key), true, key); });
  }
  function attMsg(key, text) { document.querySelectorAll('[data-att-msg]').forEach(function (m) { if (m.getAttribute('data-att-msg') === key) m.textContent = text || ''; }); }
  function addFiles(key, files, pasted) {
    var arr = attList(key), bad = [], over = 0;
    [].slice.call(files).forEach(function (f) {
      if (!attOk(f)) { bad.push(f.name || 'file'); return; }
      if (arr.length >= ATT_MAX) { over += 1; return; }
      var img = /^image\//.test(f.type);
      arr.push({ id: ++attId, file: f, size: f.size, type: f.type, name: pasted && (!f.name || /^image\.\w+$/.test(f.name)) ? 'screenshot-' + (++shotN) + '.' + ((f.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/\+.*/, '')) : (f.name || 'file'), url: img ? URL.createObjectURL(f) : null });
    });
    updateTray(key);
    var msg = [];
    if (bad.length) msg.push('Not attached: ' + bad.join(', ') + '. Images, PDF, text, markdown, JSON and CSV only.');
    if (over) msg.push(over + ' more than the ' + ATT_MAX + ' files per message were skipped.');
    attMsg(key, msg.join(' '));
  }
  function removeAtt(key, id) {
    var arr = attList(key), i = arr.findIndex(function (f) { return String(f.id) === String(id); });
    if (i < 0) return;
    if (arr[i].url) URL.revokeObjectURL(arr[i].url);
    arr.splice(i, 1); updateTray(key); attMsg(key, '');
  }
  function takeAtt(key) { var arr = state.att[key] || []; state.att[key] = []; updateTray(key); attMsg(key, ''); return arr; } // URLs stay alive: the sent message shows them
  function attExtras(key) {
    return '<div class="att-tray" data-att-tray="' + esc(key) + '">' + attHtml(attList(key), true, key) + '</div>' +
      '<div class="att-row"><button type="button" class="d-btn d-btn--muted d-btn--xs" data-attach="' + esc(key) + '">' + ico('paperclip') + '&nbsp;Attach</button>' +
      '<input type="file" class="sr-only" tabindex="-1" multiple accept="image/*,.pdf,.txt,.md,.markdown,.json,.csv" data-file="' + esc(key) + '" aria-label="Attach files">' +
      '<span class="att-hint">' + ATT_HINT + '</span></div><p class="att-msg" role="alert" data-att-msg="' + esc(key) + '"></p>';
  }

  // image preview
  var lightbox = $('lightbox'), lightboxFrom = null;
  function openZoom(url, name, from) { $('lightbox-img').src = url; $('lightbox-img').alt = name; $('lightbox-name').textContent = name; lightbox.hidden = false; lightboxFrom = from; $('lightbox-close').focus(); }
  function closeZoom() { if (lightbox.hidden) return false; lightbox.hidden = true; $('lightbox-img').removeAttribute('src'); if (lightboxFrom && document.contains(lightboxFrom)) lightboxFrom.focus(); lightboxFrom = null; return true; }
  lightbox.addEventListener('click', function (e) { if (e.target === lightbox || e.target.closest('#lightbox-close')) closeZoom(); });
  lightbox.addEventListener('keydown', function (e) { if (e.key === 'Tab') { e.preventDefault(); $('lightbox-close').focus(); } });

  // paste, drop and the file picker, for every composer (they carry data-att-zone)
  function zoneKey(el) { var z = el.closest && el.closest('[data-att-zone]'); return z ? z.getAttribute('data-att-zone') : null; }
  document.addEventListener('paste', function (e) {
    var key = zoneKey(e.target); if (!key || !e.clipboardData) return;
    var files = [].slice.call(e.clipboardData.files || []);
    if (!files.length && e.clipboardData.items) files = [].slice.call(e.clipboardData.items).filter(function (i) { return i.kind === 'file'; }).map(function (i) { return i.getAsFile(); }).filter(Boolean);
    if (!files.length) return;
    e.preventDefault(); addFiles(key, files, true);
  });
  function hasFiles(e) { return e.dataTransfer && [].indexOf.call(e.dataTransfer.types || [], 'Files') >= 0; }
  document.addEventListener('dragover', function (e) { if (!hasFiles(e)) return; e.preventDefault(); var z = e.target.closest && e.target.closest('[data-att-zone]'); document.querySelectorAll('.is-drop').forEach(function (x) { if (x !== z) x.classList.remove('is-drop'); }); if (z) z.classList.add('is-drop'); });
  document.addEventListener('dragleave', function (e) { var z = e.target.closest && e.target.closest('[data-att-zone]'); if (z && !z.contains(e.relatedTarget)) z.classList.remove('is-drop'); });
  document.addEventListener('drop', function (e) {
    if (!hasFiles(e)) return; e.preventDefault();
    document.querySelectorAll('.is-drop').forEach(function (x) { x.classList.remove('is-drop'); });
    var key = zoneKey(e.target); if (key) addFiles(key, e.dataTransfer.files, false);
  });
  document.addEventListener('change', function (e) { var k = e.target.getAttribute && e.target.getAttribute('data-file'); if (k) { addFiles(k, e.target.files, false); e.target.value = ''; } });
  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-attach]');
    if (a) { var inp = a.parentNode.querySelector('[data-file]'); if (inp) inp.click(); return; }
    var r = e.target.closest('[data-att-remove]');
    if (r) { var p = r.getAttribute('data-att-remove').split('|'); var zone = r.closest('[data-att-zone]'); removeAtt(p[0], p[1]); var ta = zone && zone.querySelector('textarea'); if (ta) ta.focus(); return; }
    var z = e.target.closest('[data-zoom]'); if (z) openZoom(z.getAttribute('data-zoom'), z.getAttribute('data-name'), z);
  });

  // ---------- header stream filter: split button (Dialtone d-split-btn) + checkbox dropdown ----------
  // paused or done streams with no cards would only add noise to the filter; a selected one always stays
  function filterStreams() { return data.streams.filter(function (s) { return state.streams[s.id] || !/^(paused|done)$/.test(s.status || '') || active().some(function (c) { return c.stream === s.id; }); }).sort(function (x, y) { return x.name.localeCompare(y.name); }); }
  function selectedIds() { return Object.keys(state.streams); }
  function renderFilters() {
    var sel = selectedIds(), n = sel.length;
    var label = n === 0 ? 'All streams' : n === 1 ? streamById[sel[0]].name : n + ' streams';
    $('sfilter-main').textContent = label;
    $('sfilter-main').title = n > 1 ? sel.map(function (id) { return streamById[id].name; }).join(', ') : '';
    $('sfilter-clear').disabled = !n;
    var focusId = document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-stream');
    $('sfilter-list').innerHTML = filterStreams().map(function (s) {
      var mine = active().filter(function (c) { return c.stream === s.id; });
      var open = mine.filter(function (c) { return c.col !== 'done'; }).length;
      var waits = mine.some(function (c) { return c.col === 'waiting'; });
      return '<label class="sfilter-row d-checkbox-group"><div class="d-checkbox__input"><input type="checkbox" class="d-checkbox" data-stream="' + s.id + '"' + (state.streams[s.id] ? ' checked' : '') + ' aria-label="' + esc(s.name) + ', ' + open + ' open' + (waits ? ', waiting on you' : '') + '"></div>' +
        '<span class="sfilter-row__name">' + esc(s.name) + '</span><span class="dot' + (waits ? ' on' : '') + '" aria-hidden="true"></span><span class="sfilter-row__n" aria-hidden="true">' + open + '</span></label>';
    }).join('');
    if (focusId) { var again = $('sfilter-list').querySelector('[data-stream="' + focusId + '"]'); if (again) again.focus(); }
  }

  // ---------- cards and board ----------
  function colWidth(id) { return clamp(state.colW[id] || COL_DEFAULT, COL_MIN, COL_MAX); }

  function card(c) {
    var s = streamById[c.stream] || { name: c.stream };
    var ji = jiraOf(c), sub = c.ref || c.branch;
    var refHtml = c.ref ? (ji && ji.url ? '<a class="ref ref-link" href="' + esc(ji.url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(ji.status + (ji.assignee ? ' · ' + ji.assignee : '')) + '">' + esc(c.ref) + '</a>' : '<span class="ref" title="' + (live.sources && live.sources.jira && live.sources.jira.ok === false ? 'Jira not available' : 'Not a Jira ticket') + '">' + esc(c.ref) + '</span>') : '';
    var meta = '<div class="card__meta"><span class="stream-tag">' + esc(s.name) + '</span>' +
      (sub ? '<span aria-hidden="true">·</span>' + (c.ref ? refHtml : '<span title="' + esc(c.branch) + '">' + ico('branch') + ' ' + esc(c.branch) + '</span>') : '') + '</div>';
    var branch = c.ref && c.branch ? '<div class="card__meta">' + ico('branch') + '<span>' + esc(c.branch) + '</span></div>' : '';
    var pl = prsOf(c), prs = pl.length ? '<div class="prs">' + pl.map(function (p) { return prChip(p, false); }).join('') + '</div>' : '';
    var line = c.line ? '<p class="card__line" title="' + esc(c.line) + '">' + esc(c.line) + '</p>' : '';
    var need = c.need ? '<p class="need"><span class="sr-only">Needed: </span>' + esc(c.need) + '</p>' : '';
    var rsp = c.respond ? '<p class="resp-line"><span class="resp-chip">' + ico('message') + (c.respond.kind === 'answer' ? 'Responding to your answers' : 'Responding to your comment') + '</span><span class="resp-at">' + esc(BoardClock.clock(c.respond.at)) + '</span>' + (c.respond.kind === 'comment' && c.respond.text ? '<span class="resp-text" title="' + esc(c.respond.text) + '">' + esc(c.respond.text) + '</span>' : '') + '</p>' : '';
    var cls = 'card' + (state.sel === c.id ? ' card--selected' : '') + (isAnswered(c) ? ' card--answered' : '') + (c.respond ? ' card--responding' : '') + (hasNewReply(c) ? ' card--newreply' : '');
    var n = thread(c.id).length, t = ageMs(c);
    var detail = matchKind(c) === 'detail' ? '<span class="detail-hit">Match in details</span>' : '';
    return '<li><article class="' + cls + '" data-id="' + c.id + '">' +
      '<button type="button" class="card__archive" data-archive="' + esc(c.id) + '" aria-label="Archive: ' + esc(c.title) + '" title="Archive (not moving forward with this)">' + ico('archive') + '</button>' +
      '<h3 class="card__title"><button class="card__open" type="button" data-open="' + c.id + '"><span class="clamp">' + esc(c.title) + '</span></button></h3>' + meta + branch + prs + need + line + rsp +
      '<div class="card__foot">' + statusChips(c) + agentChip(c) +
      '<span class="reply-dot" title="New reply from the chief"><span class="reply-dot__dot" aria-hidden="true"></span><span class="reply-dot__t">New reply</span></span>' +
      '<span class="answered-mark">' + ico('check-circle-filled') + 'Answered</span>' + (c.decision ? '<span class="dec-count" title="Decisions answered">' + decProgress(c).n + '/' + decProgress(c).total + ' answered</span>' : '') +
      '<span class="cmt-count' + (n ? ' has' : '') + '" title="Comments">' + ico('message') + '<span class="cmt-n">' + n + '</span><span class="sr-only"> comments</span></span>' +
      detail + '<span class="age" data-ts="' + (t || '') + '">' + (t ? rel(t) : '') + '</span></div></article></li>';
  }

  function handle(colId, title) {
    var w = colWidth(colId);
    return '<div class="d-resizable-handle d-resizable-handle--row board-handle" data-resize="col:' + colId + '" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize ' + esc(title) + ' column" aria-valuenow="' + w + '" aria-valuemin="' + COL_MIN + '" aria-valuemax="' + COL_MAX + '" aria-valuetext="' + w + ' pixels"><div class="d-resizable-handle__indicator"></div></div>';
  }

  // ---------- column open/closed ----------
  // A column is open when you opened it, or when it has cards and you did not close it. Done starts closed. The count is every card in the column (not the search), so searching never reshuffles the board.
  function colTotal(id) { return active().filter(function (c) { return c.col === id; }).length; }
  function colOpen(col) { var o = state.cols[col.id]; return typeof o === 'boolean' ? o : !col.closedByDefault && colTotal(col.id) > 0; }
  // A card arrives when a column's total goes from 0 to more on a later update (never on the first load). That open wins over a hand-closed column once:
  // the hand choice is dropped, so the column follows its cards again (Done, which never follows them, is opened).
  var lastTotals = null;
  function openArrivals() {
    if (!loaded) return;
    var now = {}, changed = false;
    COLS.forEach(function (col) { now[col.id] = colTotal(col.id); });
    if (lastTotals) COLS.forEach(function (col) {
      if (lastTotals[col.id] !== 0 || !(now[col.id] > 0)) return;
      if (col.closedByDefault) { if (state.cols[col.id] !== true) { state.cols[col.id] = true; changed = true; } }
      else if (state.cols[col.id] === false) { delete state.cols[col.id]; changed = true; }
    });
    lastTotals = now;
    if (changed) persist();
  }
  function cardsWord(n) { return n + (n === 1 ? ' card' : ' cards'); }
  // The header is always a real button inside the column's h2: Tab reaches every column, Enter or Space opens or closes it. A closed column renders no cards, so Tab cannot reach into it.
  function colHead(col, n, open) {
    return '<h2 class="col__h"><button class="col__head" type="button" data-col-toggle="' + col.id + '" aria-expanded="' + open + '"' + (open ? ' aria-controls="col-' + col.id + '-cards"' : '') + ' aria-label="' + esc(col.title) + ', ' + cardsWord(n) + '">' +
      '<span class="col__mark" style="background:' + col.color + '" aria-hidden="true"></span><span class="col__title">' + esc(col.title) + '</span><span class="count" aria-hidden="true">' + n + '</span><span class="chev" aria-hidden="true">' + ico('chevron-down') + '</span></button></h2>';
  }

  function renderBoard() {
    var board = $('board');
    var keepLeft = board.scrollLeft, keepTops = {}, ae = document.activeElement, keepFocus = ae && ae.getAttribute ? ae.getAttribute('data-col-toggle') : null;
    board.querySelectorAll('.col').forEach(function (c) { var l = c.querySelector('.col__cards'); if (l) keepTops[c.getAttribute('data-col')] = l.scrollTop; });
    openArrivals();
    var html = '', shown = 0;
    var emptyText = filtering() ? 'No matches' : 'Nothing here.';
    COLS.forEach(function (col) {
      var cards = active().filter(function (c) { return c.col === col.id && visible(c); });
      shown += cards.length;
      var open = colOpen(col);
      if (!open) { html += '<section class="col is-collapsed" id="col-' + col.id + '" data-col="' + col.id + '" aria-label="' + esc(col.title) + '">' + colHead(col, cards.length, false) + '</section>'; return; }
      var big = function (c) { var t = ageMs(c); return isNaN(t) || !t ? Infinity : t; };
      if (col.id === 'waiting') cards = cards.slice().sort(function (a, b) { return big(a) - big(b); }); // oldest first: the one waiting longest is on top
      var list = '<ul class="col__cards" id="col-' + col.id + '-cards">' + (cards.map(card).join('') || '<li class="empty">' + emptyText + '</li>') + '</ul>';
      if (col.id === 'done') { // finished in the last 24 hours stay in the column; older ones fold into "Done, earlier"
        var cutoff = Date.now() - 864e5, newest = cards.slice().sort(function (a, b) { return (ageMs(b) || 0) - (ageMs(a) || 0); });
        var recent = newest.filter(function (c) { var t = ageMs(c); return isNaN(t) || !t || t >= cutoff; }), older = newest.filter(function (c) { return recent.indexOf(c) < 0; });
        list = '<ul class="col__cards" id="col-done-cards">' + (recent.map(card).join('') || (older.length ? '' : '<li class="empty">' + emptyText + '</li>')) +
          (older.length ? '<li class="earlier"><details class="earlier__d" data-earlier' + (state.earlierOpen ? ' open' : '') + '><summary>Done, earlier <span class="count">' + older.length + '</span></summary><ul class="earlier__list">' + older.map(card).join('') + '</ul></details></li>' : '') + '</ul>';
      }
      html += '<section class="col" id="col-' + col.id + '" data-col="' + col.id + '" style="--w:' + colWidth(col.id) + 'px" aria-label="' + esc(col.title) + '">' + colHead(col, cards.length, true) + list + handle(col.id, col.title) + '</section>';
    });
    board.innerHTML = html;
    board.scrollLeft = keepLeft;
    if (keepFocus) { var again = board.querySelector('[data-col-toggle="' + keepFocus + '"]'); if (again) again.focus({ preventScroll: true }); }
    board.querySelectorAll('.col').forEach(function (c) { var l = c.querySelector('.col__cards'); if (l && keepTops[c.getAttribute('data-col')]) l.scrollTop = keepTops[c.getAttribute('data-col')]; });
    highlight(board);
    $('waiting-count').textContent = active().filter(function (c) { return c.col === 'waiting'; }).length;
    $('shown').toggleAttribute('data-active', filtering()); $('shown').textContent = filtering() ? 'Showing ' + shown + ' of ' + active().length + ' cards' : active().length + ' cards';
    applyInert();
  }

  // footer: what the card writer has done this hour (calls and tokens), and whether it is on
  function fmtTok(n) { return n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n); }
  function renderFoot() {
    var f = $('foot'), s = scribe; if (!f) return;
    if (!s) { f.textContent = ''; return; }
    var state0 = !s.on ? 'OFF (scribe.off exists)' : s.running ? 'running' : 'not running';
    f.className = 'foot' + (!s.on || !s.running ? ' foot--warn' : '');
    f.textContent = 'Card writer ' + state0 + ' · ' + s.model + ' (' + s.effort + ') · ' + s.callsLastHour + ' of ' + s.maxCallsPerHour + ' calls this hour · ' + fmtTok(s.tokensLastHour) + ' tokens' + (s.costLastHour != null ? ' · $' + s.costLastHour.toFixed(4) : '') + (s.lastCallAt ? ' · last ' + BoardClock.clock(s.lastCallAt) : '');
  }
  $('board').addEventListener('toggle', function (e) { if (e.target.hasAttribute && e.target.hasAttribute('data-earlier')) state.earlierOpen = e.target.open; }, true);
  function renderAll() { renderFilters(); renderBoard(); renderStreams(); renderArchived(); }


  // ---------- streams view: one dense row per stream (from the memory stream files, merged by the server) ----------
  var SBADGE = { active: 'success', blocked: 'critical', paused: 'subtle', done: 'subtle' };
  function fmtDay(d) { return BoardClock.day(d); }
  function streamCounts(id) {
    var n = { waiting: 0, building: 0, responding: 0, open: 0 };
    active().forEach(function (c) { if (c.stream !== id) return; if (c.col === 'waiting') n.waiting += 1; if (c.col === 'building') n.building += 1; if (c.col === 'responding') n.responding += 1; if (c.col !== 'done') n.open += 1; });
    return n;
  }
  function cut(t, n) { t = String(t || ''); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; }
  // a lead terminal (or a card's terminal) in this stream that hc says is working right now
  function workingAgent(s) {
    var ags = live.agents || {}, w = null;
    if (s.lead && s.lead.terminal && ags[s.lead.terminal] && ags[s.lead.terminal].state === 'working') return s.lead.name || s.lead.terminal;
    active().forEach(function (c) { if (!w && c.stream === s.id && agentOf(c) && agentOf(c).state === 'working') w = agentOf(c).name || c.terminal; });
    return w;
  }
  function staleClass(s) { return !/^(active|blocked)$/.test(s.status || '') || s.staleDays == null ? '' : s.staleDays > 14 ? ' srow__stale--bad' : s.staleDays > 7 ? ' srow__stale--warn' : ''; }
  // One line per cell while collapsed (ellipsis, full text in the title); the expand row below holds the full text.
  function pv(text, none) { return '<span class="spv d-truncate' + (none ? ' spv--none' : '') + '" title="' + esc(text) + '">' + esc(text) + '</span>'; }
  function nowPreview(s) {
    var l = s.now || [];
    if (!l.length) { var w = workingAgent(s); return pv(w ? 'Working: ' + w : 'Nothing running', !w); }
    return '<span class="spv-row">' + pv(l[0]) + (l.length > 1 ? '<span class="spv-more">+' + (l.length - 1) + '</span>' : '') + '</span>';
  }
  function upcomingPreview(s) {
    var q = s.queue || [];
    if (!q.length) return pv(s.queueNote || (s.migrated ? 'Nothing queued' : 'Not listed yet'), true);
    return '<span class="spv-row"><strong class="spv-more">' + q.length + ' queued</strong>' + pv(q[0].title || q[0].key || '') + '</span>';
  }
  function waitingPreview(s, n) {
    var first = (s.waiting || [])[0];
    return '<span class="spv-row"><span class="cnt' + (n.waiting ? ' cnt--wait' : '') + '">' + n.waiting + ' waiting</span>' + (first ? pv(first) : '') + '</span>';
  }
  function queueItem(i) {
    return '<li><strong>' + esc(i.key || 'No ticket') + '</strong> ' + esc(i.title) + (i.kind ? ' <span class="srow__kind">' + esc(i.kind) + '</span>' : '') + (i.needs ? ' <span class="srow__needs">' + esc(i.needs) + '</span>' : '') + '</li>';
  }
  var SCOLS = 7;
  function streamDetail(s, n) {
    var lead = s.lead ? s.lead.name + (s.lead.terminal ? ' (' + s.lead.terminal + ')' : '') : 'No lead terminal';
    var list = function (arr, f) { return arr.length === 1 ? f(arr[0]).replace(/^<li>|<\/li>$/g, '') : '<ul class="srow__list">' + arr.map(f).join('') + '</ul>'; };
    var li = function (l) { return '<li>' + esc(l) + '</li>'; };
    return '<div class="srow__detail"><dl class="facts">' +
      '<dt>Waiting on</dt><dd>' + ((s.waiting || []).length ? list(s.waiting, li) : 'Nobody listed.') + '</dd>' +
      '<dt>Now</dt><dd>' + ((s.now || []).length ? list(s.now, li) : esc(workingAgent(s) ? 'Working: ' + workingAgent(s) : 'Nothing running')) + '</dd>' +
      '<dt>Next</dt><dd>' + md(s.next || 'Not set.') + '</dd>' +
      '<dt>Upcoming</dt><dd>' + ((s.queue || []).length ? list(s.queue, queueItem) : esc(s.queueNote || (s.migrated ? 'Nothing queued.' : 'Not listed yet.'))) + (s.queueNote && (s.queue || []).length ? '<p class="srow__needs">' + esc(s.queueNote) + '</p>' : '') + '</dd>' +
      '<dt>About</dt><dd>' + esc(s.description || 'No description.') + '</dd>' +
      '<dt>Where it stands</dt><dd>' + md(s.stand || 'Nothing written yet.') + '</dd><dt>Ticket order</dt><dd>' + md(s.tickets || 'None listed.') + '</dd><dt>Lead</dt><dd>' + esc(lead) + '</dd></dl>' +
      '<div class="send-row"><button type="button" class="d-btn d-btn--outlined d-btn--xs" data-sshow="' + esc(s.id) + '" data-fk="sd:' + esc(s.id) + '">Show ' + n.open + ' open cards</button><button type="button" class="d-btn d-btn--outlined d-btn--xs" data-schat="' + esc(s.id) + '" data-fk="sc:' + esc(s.id) + '">Message the lead</button></div></div>';
  }
  // Two table rows per stream: the summary row and a detail row (hidden until expanded) that spans every column.
  function streamRow(s) {
    var n = streamCounts(s.id), open = !!state.sOpen[s.id], status = s.status || 'no file', stale = /^(active|blocked)$/.test(s.status || '') && s.staleDays >= 7;
    var missing = (s.missing || []).length ? '<span class="srow__missing" title="This stream file has no ' + esc(s.missing.join(', ')) + '">Missing: ' + esc(s.missing.join(', ')) + '</span>' : '';
    var id = esc(s.id), did = 'sdet-' + id;
    return '<tr class="srow srow--' + esc(status.replace(/\s/g, '-')) + (open ? ' srow--open' : '') + '" data-stream-row="' + id + '">' +
      '<th scope="row" class="srow__name"><div class="srow__head">' +
        '<button type="button" class="d-btn d-btn--muted d-btn--xs d-btn--icon-only srow__more" data-smore="' + id + '" data-fk="sm:' + id + '" aria-expanded="' + open + '" aria-controls="' + did + '" aria-label="Details for ' + esc(s.name) + '">' + ico(open ? 'chevron-up' : 'chevron-down') + '</button>' +
        '<span class="srow__id"><button type="button" class="srow__open" data-sshow="' + id + '" data-fk="ss:' + id + '" title="Show this stream\'s cards on the board">' + esc(s.name) + '</button>' +
        '<span class="srow__group">' + esc(s.group) + '</span>' + (open ? '' : '<span class="srow__tldr d-truncate" title="' + esc(s.description || '') + '">' + esc(s.description || '') + '</span>') + missing + '</span></div></th>' +
      '<td class="srow__wait">' + waitingPreview(s, n) + '</td>' +
      '<td><span class="d-badge d-badge--' + (SBADGE[s.status] || 'subtle') + ' srow__status"><span class="d-badge__label">' + esc(status) + '</span></span></td>' +
      '<td class="srow__nowc">' + nowPreview(s) + '</td>' +
      '<td class="srow__next">' + pv(s.next || 'Not set', !s.next) + '</td>' +
      '<td class="srow__up">' + upcomingPreview(s) + '</td>' +
      '<td class="srow__date' + staleClass(s) + '" title="Stream file updated">' + (s.date ? esc(fmtDay(s.date)) : '') + (stale ? ' <span class="srow__stale">' + s.staleDays + 'd</span>' : '') + '</td></tr>' +
      '<tr class="srow__detailrow" id="' + did + '"' + (open ? '' : ' hidden') + '><td colspan="' + SCOLS + '">' + (open ? streamDetail(s, n) : '') + '</td></tr>';
  }
  var SHEAD = '<thead><tr><th scope="col">Stream</th><th scope="col">Waiting on</th><th scope="col">Status</th><th scope="col">Now</th><th scope="col">Next</th><th scope="col">Upcoming</th><th scope="col">Updated</th></tr></thead>';
  var SCOLGROUP = '<colgroup><col class="scol scol--stream"><col class="scol scol--wait"><col class="scol scol--status"><col class="scol scol--now"><col class="scol scol--next"><col class="scol scol--up"><col class="scol scol--date"></colgroup>';
  // A semantic table per group. The scroller is a focusable named region so a keyboard user can scroll it when the window is narrow.
  function streamTable(label, arr) { return '<div class="stbl-wrap" role="region" tabindex="0" aria-label="' + label + ' table"><table class="d-table stbl"><caption class="sr-only">' + label + '</caption>' + SCOLGROUP + SHEAD + '<tbody>' + arr.map(streamRow).join('') + '</tbody></table></div>'; }
  // streams with cards waiting on you first, then the most stale file first
  function streamOrder(a, b) { return ((streamCounts(b.id).waiting > 0) - (streamCounts(a.id).waiting > 0)) || ((b.staleDays || 0) - (a.staleDays || 0)) || a.name.localeCompare(b.name); }
  function saveSOpen() { store('board.sOpen', JSON.stringify(Object.keys(state.sOpen).filter(function (k) { return state.sOpen[k]; }))); }
  function renderStreams() {
    var el = $('streams'), list = data.streams.slice().sort(streamOrder);
    var live = list.filter(function (s) { return s.status !== 'paused' && s.status !== 'done'; }), paused = list.filter(function (s) { return s.status === 'paused'; }), done = list.filter(function (s) { return s.status === 'done'; });
    var top = el.scrollTop, ae = document.activeElement, fk = ae && el.contains(ae) ? ae.getAttribute('data-fk') || (ae.getAttribute('data-sall') ? 'sall' : '') : '';
    var scrolls = [].map.call(el.querySelectorAll('.stbl-wrap'), function (w) { return w.scrollLeft; });
    var allOpen = list.length > 0 && list.every(function (s) { return state.sOpen[s.id]; });
    var group = function (key, title, arr) { return arr.length ? '<details class="sgroup" data-sgroup="' + key + '"' + (state.sGroups[key] ? ' open' : '') + '><summary>' + title + ' <span class="count">' + arr.length + '</span></summary>' + streamTable(title + ' streams', arr) + '</details>' : ''; };
    el.innerHTML = (list.length ? '<div class="sbar"><button type="button" class="d-btn d-btn--muted d-btn--xs" data-sall="' + (allOpen ? 'close' : 'open') + '">' + (allOpen ? 'Collapse all' : 'Expand all') + '</button></div>' : '') +
      '<div class="sgroup sgroup--live"><h2 class="sgroup__head">Active and blocked <span class="count">' + live.length + '</span></h2>' + (live.length ? streamTable('Active and blocked streams', live) : '<p class="empty">No active streams.</p>') + '</div>' + group('paused', 'Paused', paused) + group('done', 'Done', done);
    el.scrollTop = top;
    [].forEach.call(el.querySelectorAll('.stbl-wrap'), function (w, i) { if (scrolls[i]) w.scrollLeft = scrolls[i]; });
    if (fk) { var again = el.querySelector('[data-fk="' + fk + '"]') || (fk === 'sall' ? el.querySelector('[data-sall]') : null); if (again) again.focus({ preventScroll: true }); }
  }
  // ---------- archived view: cards you chose not to move forward with. Not Done. Restore puts one back where its evidence says it belongs. ----------
  function archivedRow(c) {
    var s0 = streamById[c.stream] || { name: c.stream }, a = c.archived;
    return '<article class="arow' + (state.sel === c.id ? ' arow--selected' : '') + '" data-arow="' + esc(c.id) + '"><div class="arow__main"><h3 class="arow__title"><button type="button" class="arow__open" data-open="' + esc(c.id) + '" title="' + esc(c.title) + '">' + esc(c.title) + '</button></h3>' +
      '<div class="arow__meta"><span class="stream-tag">' + esc(s0.name) + '</span><span>Archived ' + esc(fmtAt(a.at)) + '</span>' + (a.newActivity ? '<span class="newact" title="A reply or update arrived after you archived it. It stays archived until you restore it.">New activity</span>' : '') + '</div></div>' +
      '<button type="button" class="d-btn d-btn--outlined d-btn--xs" data-restore="' + esc(c.id) + '">Restore</button></article>';
  }
  function renderArchived() {
    var list = archivedCards(), shownList = list.filter(visible), el = $('archived'), n = list.length;
    $('view-archived').querySelector('.d-btn__label').textContent = n ? 'Archived ' + n : 'Archived';
    var top = el.scrollTop, ae = document.activeElement, fk = ae && el.contains(ae) ? (ae.getAttribute('data-restore') ? 'restore:' + ae.getAttribute('data-restore') : ae.getAttribute('data-open') ? 'open:' + ae.getAttribute('data-open') : '') : '';
    el.innerHTML = '<p class="archived__intro">Cards you chose not to move forward with. They are hidden from the board and do not count as Waiting or Done. A new reply or update marks a card here but never brings it back; only Restore does.</p>' +
      (shownList.map(archivedRow).join('') || '<p class="empty">' + (n ? 'No matches' : 'Nothing archived.') + '</p>');
    el.scrollTop = top;
    if (fk) { var kv = fk.split(':'), again = el.querySelector('[data-' + kv[0] + '="' + kv[1] + '"]'); if (again) again.focus({ preventScroll: true }); }
  }
  // View tabs: Dialtone's tab pattern with manual activation (its default). Left/Right move focus and wrap, Home/End jump to the ends,
  // Enter or Space (the button's own click) opens the focused tab. Roving tabindex: the tab you last focused, else the open one.
  var PAGES = ['board', 'streams', 'archived'], tablist = $('view-tabs'), focusedTab = null;
  function tabOf(page) { return $('view-' + page); }
  function paintTabs() {
    PAGES.forEach(function (pg) {
      var t = tabOf(pg), on = state.page === pg;
      t.setAttribute('aria-selected', String(on)); t.classList.toggle('d-tab--is-selected', on); t.classList.toggle('d-btn--muted', !on);
      t.tabIndex = (focusedTab || state.page) === pg ? 0 : -1;
    });
  }
  function setPage(page, focus) {
    state.page = page;
    $('board').hidden = page !== 'board'; $('streams').hidden = page !== 'streams'; $('archived').hidden = page !== 'archived';
    if (!tablist.contains(document.activeElement)) focusedTab = null;
    paintTabs();
    if (page === 'streams') renderStreams();
    if (page === 'archived') renderArchived();
    if (focus) tabOf(page).focus();
  }
  PAGES.forEach(function (pg) {
    tabOf(pg).addEventListener('click', function () { setPage(pg); });
    tabOf(pg).addEventListener('focus', function () { focusedTab = pg; paintTabs(); });
  });
  tablist.addEventListener('keydown', function (e) {
    var from = PAGES.indexOf(focusedTab || state.page), to = -1;
    if (e.key === 'ArrowRight') to = (from + 1) % PAGES.length;
    else if (e.key === 'ArrowLeft') to = (from + PAGES.length - 1) % PAGES.length;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = PAGES.length - 1;
    else return;
    e.preventDefault(); tabOf(PAGES[to]).focus();
  });
  $('streams').addEventListener('click', function (e) {
    var more = e.target.closest('[data-smore]'), show = e.target.closest('[data-sshow]'), chat = e.target.closest('[data-schat]'), all = e.target.closest('[data-sall]');
    if (more) { var id = more.getAttribute('data-smore'); state.sOpen[id] = !state.sOpen[id]; saveSOpen(); renderStreams(); return; }
    if (all) { var on = all.getAttribute('data-sall') === 'open'; data.streams.forEach(function (s) { state.sOpen[s.id] = on; }); saveSOpen(); renderStreams(); return; }
    if (show) { state.streams = {}; state.streams[show.getAttribute('data-sshow')] = true; setPage('board'); renderAll(); return; }
    if (chat) { state.chat.to = chat.getAttribute('data-schat'); openView({ type: 'chat' }, chat); }
  });
  $('streams').addEventListener('toggle', function (e) { var g = e.target.getAttribute && e.target.getAttribute('data-sgroup'); if (g) state.sGroups[g] = e.target.open; }, true);

  function refreshCard(id) {
    var row = $('archived').querySelector('[data-arow="' + id + '"]'); if (row) row.classList.toggle('arow--selected', state.sel === id);
    var el = $('board').querySelector('.card[data-id="' + id + '"]');
    if (!el) return;
    el.classList.toggle('card--selected', state.sel === id);
    el.classList.toggle('card--answered', !!isAnswered(cardById[id]));
    el.classList.toggle('card--newreply', hasNewReply(cardById[id]));
    var n = thread(id).length;
    el.querySelector('.cmt-count').classList.toggle('has', n > 0);
    el.querySelector('.cmt-n').textContent = n;
  }
  function tickAges() {
    document.querySelectorAll('.age[data-ts]').forEach(function (a) { var t = Number(a.getAttribute('data-ts')); if (t) a.textContent = rel(t); });
    document.querySelectorAll('.wait__t[data-since]').forEach(function (a) { a.textContent = '· ' + BoardClock.span(Date.now() - Number(a.getAttribute('data-since'))); });
  }
  setInterval(tickAges, 15000);

  // ---------- drawer ----------
  var drawer = $('drawer'), work = $('work');

  // While an overlay drawer (or the phone's full-screen drawer) covers the board, the board is inert: no hover, clicks or focus.
  function overlayActive() { return !drawer.hidden && (state.mode === 'overlay' || MOBILE.matches); }
  function applyInert() { var on = overlayActive(); ['board', 'streams', 'archived'].forEach(function (id) { var el = $(id); el.inert = on; if (on) el.setAttribute('aria-hidden', 'true'); else el.removeAttribute('aria-hidden'); }); }

  function applyMode() {
    work.setAttribute('data-mode', state.mode);
    document.querySelectorAll('.panel-mode [data-mode]').forEach(function (x) { var on = x.getAttribute('data-mode') === state.mode; x.setAttribute('aria-pressed', String(on)); x.classList.toggle('d-btn--active', on); x.querySelector('.panel-mode__check').hidden = !on; });
    applyInert();
  }
  function drawerMax() { return Math.max(DRAWER_MIN, Math.floor(work.clientWidth * 0.5)); }
  function drawerDefault() { return clamp(Math.round(window.innerWidth * DRAWER_SHARE), DRAWER_MIN, drawerMax()); }
  function drawerWidth() { return state.drawerW || drawerDefault(); }
  function applyDrawerWidth() {
    var max = drawerMax();
    var w = clamp(drawerWidth(), DRAWER_MIN, max);
    drawer.style.setProperty('--drawer-w', w + 'px'); work.style.setProperty('--drawer-w', w + 'px'); // the notices read it from .work to stay left of the panel
    var h = $('drawer-handle');
    h.setAttribute('aria-valuenow', w); h.setAttribute('aria-valuemin', DRAWER_MIN); h.setAttribute('aria-valuemax', max); h.setAttribute('aria-valuetext', w + ' pixels');
    return w;
  }

  function answerLastHtml(c) {
    var all = inboxAll('answer').filter(function (r) { return r.cardId === c.id; }), a = all[all.length - 1];
    if (!a) return '';
    return '<div class="att-sent" id="answer-last"><span class="att-sent__label">Your last answer · ' + esc(fmtAt(a.at)) + '</span>' +
      '<div class="answer-last__body">' + (a.option ? '<strong>' + esc(a.option.label) + '</strong>' : '') + (a.text ? md(a.text) : '') + (a.files.length ? attHtml(a.files, false) : '') + '</div>' +
      '<div class="send-row">' + (a.status === 'sent' ? '<span class="send-status">Sent to ' + esc(targetLabel(a)) + '</span>' : a.status === 'sending' ? '<span class="send-status">Sending…</span>' : '<span class="send-status send-status--warn">Failed to send. ' + esc(a.error || '') + ' Saved in the inbox.</span><button type="button" class="d-btn d-btn--outlined d-btn--xs" data-retry="' + esc(a.clientId) + '">Retry</button>') + '</div></div>';
  }
  function opts(c) {
    var d = c.drawer, dr = draftOf(c.id);
    var html = '<form id="answer-form" data-att-zone="answer:' + c.id + '" novalidate><fieldset><legend>Your answer</legend>';
    (d.options || []).forEach(function (o) {
      var rec = d.recommended === o.id;
      html += '<div class="opt"><label class="d-radio-group"><div class="d-radio__input"><input class="d-radio" type="radio" name="opt" value="' + esc(o.id) + '"' + (dr.opt === o.id ? ' checked' : '') + '></div>' +
        '<div class="d-radio__copy d-radio__label"><span class="opt__row d-d-flex d-ai-center d-g-100"><span>' + esc(o.label) + '</span>' + (rec ? '<span class="d-badge"><span class="d-badge__label">Recommended</span></span>' : '') + '</span></div></label>' +
        '<div class="detail">' + md(o.detail) + '</div></div>';
    });
    html += '</fieldset><div><label class="d-input__label-text" for="answer-notes">Notes (optional)</label>' +
      '<textarea id="answer-notes" class="d-textarea" rows="3" placeholder="Anything the agent should know">' + esc(dr.note || '') + '</textarea></div>' + attExtras('answer:' + c.id) + routeNote(c) +
      '<div class="send-row"><button class="d-btn d-btn--primary" type="submit">Send answer</button><span class="send-status" id="send-status" role="status"></span></div>' + answerLastHtml(c) + '</form>';
    return html;
  }

  function waitingBody(c) {
    var d = c.drawer, h = '<section><h3>What is waiting on you</h3>' + md(d.summary) + '</section>';
    if (d.link) h += '<section><h3>Live link</h3><p><a class="d-link" href="' + esc(d.link.url) + '" target="_blank" rel="noopener noreferrer">' + esc(d.link.label) + ' ' + ico('external-link') + '</a></p></section>';
    if (d.steps && d.steps.length) h += '<section><h3>Click steps</h3><ol class="steps">' + d.steps.map(function (s) { return '<li>' + md(s) + '</li>'; }).join('') + '</ol></section>';
    return h + opts(c);
  }
  function otherBody(c) {
    var d = c.drawer, pl = prsOf(c), ji = jiraOf(c), ag = agentOf(c), t = ageMs(c);
    var prs = pl.length ? '<div class="prs">' + pl.map(function (p) { return prChip(p, true); }).join('') + '</div>' : '';
    var colRow = c.colFrom ? '<dt>Column</dt><dd><span class="auto-mark">auto</span> Column set from: ' + esc(c.colFrom) + (c.was && c.was.from ? ' <span class="muted">(otherwise: ' + esc(c.was.from) + ')</span>' : '') + (c.colHand && c.colHand !== c.col && !c.respond ? ' <span class="muted">(hand-set: ' + esc(c.colHand) + '; add "pin": true to keep it)</span>' : '') + '</dd>' : '';
    return '<dl class="facts"><dt>Status</dt><dd>' + statusChips(c) + ' ' + (t ? esc(rel(t)) : '') + '</dd>' + colRow +
      (ji ? '<dt>Jira</dt><dd><a class="d-link" href="' + esc(ji.url) + '" target="_blank" rel="noopener noreferrer">' + esc(c.ref) + '</a> ' + esc(ji.status) + (ji.assignee ? ' · ' + esc(ji.assignee) : ' · unassigned') + '</dd>' : '') +
      (ag ? '<dt>Agent</dt><dd>' + agentChip(c) + (ag.since ? ' <span class="muted">changed ' + esc(rel(Date.parse(ag.since))) + '</span>' : '') + '</dd>' : '') +
      (c.auto === 'agent' ? '<dt>Terminal</dt><dd><code class="d-code-small">' + esc(c.terminal) + '</code></dd>' + (d.cwd ? '<dt>Folder</dt><dd><code class="d-code-small">' + esc(d.cwd) + '</code></dd>' : '') : '') +
      (d.changed ? '<dt>' + (c.auto === 'agent' ? 'Status line' : 'Changed last') + '</dt><dd>' + md(d.changed) + '</dd>' : '') +
      (d.waitingOn ? '<dt>Waiting on</dt><dd>' + md(d.waitingOn) + '</dd>' : '') +
      (prs ? '<dt>PRs</dt><dd>' + prs + '</dd>' : '') +
      (d.next ? '<dt>Next step</dt><dd>' + md(d.next) + '</dd>' : '') + '</dl>';
  }

  // ---------- decision cards (built by the server from the session decision folders) ----------
  function blockText(b) { return [b.title, b.label, b.path, b.text].concat(b.items || []).filter(Boolean).join(' '); }
  function fence(text, lang) { var n = 3, m = String(text).match(/`+/g) || []; m.forEach(function (x) { if (x.length >= n) n = x.length + 1; }); var f = new Array(n + 1).join('`'); return f + (lang || '') + '\n' + text + '\n' + f; }
  function copyBtn(text, label) { return '<button type="button" class="d-btn d-btn--muted d-btn--xs copy" data-copy data-src="' + esc(text) + '">' + esc(label || 'Copy') + '</button>'; }
  function blockHtml(b, ctx) {
    var head = !ctx && b.title && b.type !== 'evidence' ? '<h4 class="dec-block__title">' + esc(b.title) + '</h4>' : '';
    var body;
    if (b.type === 'link') {
      var url = /^https?:\/\//i.test(b.path || '');
      body = '<div class="dec-box"><div class="dec-box__bar"><span class="dec-box__name">' + esc(b.label || '') + '</span>' + copyBtn(b.path || '', 'Copy path') + '</div><div class="dec-box__body">' +
        (url ? '<p><a class="d-btn d-btn--outlined d-btn--sm" href="' + esc(b.path) + '" target="_blank" rel="noopener noreferrer">' + esc(b.label || b.path) + ' ' + ico('external-link') + '</a></p>' : '') +
        '<p class="dec-path">' + esc(b.path || '') + '</p></div></div>';
    } else if (b.type === 'evidence') {
      var items = b.items || [], numbered = items.length && items.every(function (i) { return /^\d+\.\s/.test(i); });
      var list = (numbered ? '<ol class="steps">' : '<ul class="dec-list">') + items.map(function (i) { return '<li>' + md(numbered ? i.replace(/^\d+\.\s/, '') : i) + '</li>'; }).join('') + (numbered ? '</ol>' : '</ul>');
      if (ctx) return list;
      return '<details class="dec-block dec-evidence"' + (b.open === false ? '' : ' open') + '><summary>' + esc(b.title || 'Evidence') + '</summary>' + list + '</details>';
    } else if (b.type === 'markdown') body = '<div class="dec-box"><div class="dec-box__bar"><span class="dec-box__name">' + esc(b.filename || '') + '</span>' + copyBtn(b.text || '', 'Copy') + '</div><div class="dec-box__body">' + md(b.text, true) + '</div></div>';
    else if (b.type === 'code') body = (b.filename ? '<p class="muted">' + esc(b.filename) + '</p>' : '') + md(fence(b.text || '', b.language || ''));
    else if (b.type === 'matrix') {
      var sh = b.shapes || [], mark = { yes: '✓', no: '✗', unknown: '?' };
      body = '<div class="dec-matrix"><table><thead><tr><th></th>' + sh.map(function (x) { return '<th>' + esc(x.label) + '</th>'; }).join('') + '</tr></thead><tbody>' + (b.requirements || []).map(function (r) { return '<tr><th scope="row">' + esc(r.label) + '</th>' + sh.map(function (x) { var v = ((b.cells || {})[r.id] || {})[x.id]; return '<td>' + esc(mark[v] || '?') + '<span class="sr-only"> ' + esc(v || 'unknown') + '</span></td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
    } else body = '<p class="muted">A "' + esc(b.type) + '" block is not shown on the board. Open the decision page for it.</p>';
    return '<section class="dec-block">' + head + body + '</section>';
  }
  function decAnswerText(it, a) {
    var lab = function (id) { var o = (it.options || []).filter(function (x) { return x.id === id; })[0]; return o ? o.label : id; };
    var v = a.option != null ? lab(a.option) : a.options ? a.options.map(lab).join(', ') : a.value != null ? (a.value ? 'Yes' : 'No') : a.text || '';
    return v;
  }
  function decAnswersHtml(c, answers) {
    return '<dl class="facts dec-answers">' + answers.map(function (a) {
      var it = c.decision.items.filter(function (x) { return x.id === a.id; })[0] || { title: a.id, options: [] };
      return '<dt>' + esc(it.title) + '</dt><dd>' + (a.text ? md(a.text) : '<strong>' + esc(decAnswerText(it, a)) + '</strong>') + (a.note ? md(a.note) : '') + '</dd>';
    }).join('') + '</dl>';
  }
  function decPendingHtml(c) {
    return inboxAll('answer').filter(function (r) { return r.cardId === c.id && r.answers && r.status !== 'sent'; }).map(function (r) {
      return '<div class="send-row"><span class="send-status' + (r.status === 'failed' ? ' send-status--warn' : '') + '">' + (r.status === 'failed' ? 'Failed to send. ' + esc(r.error || '') + ' Saved in the inbox.' : 'Sending…') + '</span>' + (r.status === 'failed' ? '<button type="button" class="d-btn d-btn--outlined d-btn--xs" data-retry="' + esc(r.clientId) + '">Retry</button>' : '') + '</div>';
    }).join('');
  }
  // Titles of the questions that still have no answer for this version of the page (the server lists them in decision.open).
  function openTitles(c) { return (c.decision.open || []).map(function (id) { var it = c.decision.items.filter(function (x) { return x.id === id; })[0]; return it ? it.title : id; }); }
  function decAnsweredHtml(c) {
    var sends = (c.decision.answered && c.decision.answered.sends) || [], last = sends[sends.length - 1];
    if (!last && !decPendingHtml(c)) return '';
    var failed = last && last.delivery && last.delivery.status === 'failed', stale = last && last.counts === false && !failed, left = openTitles(c), sent = last ? 'Sent ' + esc(fmtAt(last.at)) + '. ' : '';
    var head = !last ? 'Sending your answer' : failed ? 'Your answer was not delivered' : stale ? 'Earlier answers, before this card was asked again' : left.length ? 'Partly answered' : 'Answered, with the chief';
    var note = !last ? '' : failed ? sent + 'Delivery failed and it is saved in the inbox. Send it again below.' : stale ? sent + 'They were for an earlier version of this card, so they do not count for it. Answer below.' : left.length ? sent + 'Still open: ' + esc(left.join('; ')) + '. The card stays in Waiting on you until every question has an answer.' : sent + 'The chief has it. This card goes away when the chief closes it.';
    var h = '<section class="dec-answered' + (last && (failed || stale || left.length) ? ' dec-answered--open' : '') + '" id="dec-answered" aria-labelledby="dec-answered-h"><h3 id="dec-answered-h">' + head + '</h3>';
    if (last) {
      h += '<p class="muted">' + note + '</p>' + decAnswersHtml(c, last.answers) + (last.files.length ? attHtml(last.files, false) : '');
      if (sends.length > 1) h += '<p class="send-status send-status--warn">You have sent this card ' + sends.length + ' times. Every send is in the inbox; the chief sees all of them. The newest is shown.</p>';
    }
    return h + decPendingHtml(c) + '</section>';
  }
  function decDraftOf(c) { return BoardDrafts.fitDec(draftOf(c.id).dec, c.decision.items); }
  function decItemHtml(c, it, dd) {
    var d = dd[it.id] || {}, name = 'dec-' + it.id, h = '<fieldset class="dec" data-dec="' + esc(it.id) + '" data-type="' + esc(it.type) + '"><legend>' + esc(it.title) + '</legend>' + md(it.question);
    h += it.blocks.map(blockHtml).join('');
    if (!it.supported) return h + '<p class="muted">This board cannot answer a ' + esc(it.type) + ' decision yet. Say your answer in a comment below, or open the decision page.</p>' + (it.options ? '<ul class="dec-list">' + it.options.map(function (o) { return '<li>' + esc(o.label) + '</li>'; }).join('') + '</ul>' : '') + '</fieldset>';
    if (it.type === 'choice') h += it.options.map(function (o) {
      var rec = it.recommended === o.id;
      return '<div class="opt"><label class="d-radio-group"><div class="d-radio__input"><input class="d-radio" type="radio" name="' + esc(name) + '" value="' + esc(o.id) + '"' + (d.pick === o.id ? ' checked' : '') + '></div><div class="d-radio__copy d-radio__label"><span class="opt__row d-d-flex d-ai-center d-g-100"><span>' + esc(o.label) + '</span>' + (rec ? '<span class="d-badge"><span class="d-badge__label">Recommended</span></span>' : '') + '</span></div></label>' +
        (o.detail ? '<div class="detail">' + md(o.detail) + '</div>' : '') + ((o.pros.length || o.cons.length) ? '<ul class="detail dec-pc">' + o.pros.map(function (x) { return '<li><span aria-hidden="true">✓</span><span class="sr-only">Pro: </span> ' + esc(x) + '</li>'; }).join('') + o.cons.map(function (x) { return '<li><span aria-hidden="true">✗</span><span class="sr-only">Con: </span> ' + esc(x) + '</li>'; }).join('') + '</ul>' : '') + '</div>';
    }).join('');
    else if (it.type === 'multi') h += '<p class="muted">Pick ' + (it.min === it.max ? it.min : it.min + ' to ' + it.max) + '.</p>' + it.options.map(function (o) {
      return '<div class="opt"><label class="d-checkbox-group"><div class="d-checkbox__input"><input class="d-checkbox" type="checkbox" name="' + esc(name) + '" value="' + esc(o.id) + '"' + ((d.picks || []).indexOf(o.id) >= 0 ? ' checked' : '') + '></div><div class="d-checkbox__copy d-checkbox__label"><span>' + esc(o.label) + '</span></div></label>' + (o.detail ? '<div class="detail">' + md(o.detail) + '</div>' : '') + '</div>';
    }).join('');
    else if (it.type === 'toggle') h += (it.detail ? '<p class="muted">' + esc(it.detail) + '</p>' : '') + ['true', 'false'].map(function (v) {
      return '<div class="opt"><label class="d-radio-group"><div class="d-radio__input"><input class="d-radio" type="radio" name="' + esc(name) + '" value="' + v + '"' + (d.pick === v ? ' checked' : '') + '></div><div class="d-radio__copy d-radio__label"><span>' + (v === 'true' ? 'Yes' : 'No') + '</span></div></label></div>';
    }).join('');
    else if (it.type === 'text') return h + '<textarea class="d-textarea" rows="4" name="' + esc(name) + '" maxlength="' + it.maxLength + '" aria-label="' + esc(it.title) + '" placeholder="' + esc(it.placeholder || 'Your answer') + '">' + esc(d.text || '') + '</textarea></fieldset>';
    // The note field stays in the form (same name, id and payload) but folds away behind "Add note". It is open when it holds text, when "I need more information" is picked, or when it was opened by hand.
    var has = !!(d.note && d.note.trim()), open = has || infoPick(it, d.pick) || !!state.noteOpen[c.id + '/' + it.id];
    return h + '<div class="dec-note"><button type="button" class="d-link dec-note__add" id="add-note-' + esc(it.id) + '" data-add-note aria-expanded="' + open + '" aria-controls="note-wrap-' + esc(it.id) + '"' + (has ? ' hidden' : '') + '>Add note</button>' +
      '<div class="dec-note__field" id="note-wrap-' + esc(it.id) + '"' + (open ? '' : ' hidden') + '><label class="d-input__label-text" for="note-' + esc(it.id) + '">Notes (optional)</label><textarea id="note-' + esc(it.id) + '" class="d-textarea" rows="2" name="note" maxlength="4000" placeholder="Anything the agent should know">' + esc(d.note || '') + '</textarea></div></div></fieldset>';
  }
  // The option that asks for more information; picking it opens the question's note field.
  function infoPick(it, pick) { var o = pick && (it.options || []).filter(function (x) { return x.id === pick; })[0]; return !!o && (o.id === 'info' || /need more information/i.test(o.label)); }
  function decisionForm(c) {
    var dd = decDraftOf(c), answered = countedSends(c).length && !(c.decision.open || []).length; // fold the form away only once every question has an answer
    var form = '<form id="decision-form" data-att-zone="answer:' + c.id + '" novalidate>' + c.decision.items.map(function (it) { return decItemHtml(c, it, dd); }).join('') + attExtras('answer:' + c.id) +
      routeNote(c) + '</form>';
    return answered ? '<details class="dec-again"' + (Object.keys(dd).length ? ' open' : '') + '><summary>Answer again</summary><p class="muted">A second send is saved next to the first and the chief receives both.</p>' + form + '</details>' : form;
  }
  // Same count the page header shows: decisions already decided, plus the open ones answered from the board.
  function decProgress(c) {
    var dec = c.decision, ids = {}, total = dec.total || dec.items.length;
    countedSends(c).forEach(function (s) { (s.answers || []).forEach(function (a) { ids[a.id] = 1; }); });
    // the optional free-text "notes" question does not hold the count back
    total -= (dec.optionalIds || []).filter(function (id) { return !ids[id]; }).length;
    var n = Math.min(total, (dec.decided || 0) + dec.items.filter(function (it) { return ids[it.id]; }).length);
    return { n: n, total: total };
  }
  function decMeter(c) {
    var p = decProgress(c), pct = p.total ? Math.round(p.n / p.total * 100) : 0;
    return '<div class="dec-meter" role="progressbar" aria-label="Answered" aria-valuemin="0" aria-valuemax="' + p.total + '" aria-valuenow="' + p.n + '" aria-valuetext="' + p.n + ' of ' + p.total + ' answered"><span class="dec-meter__bar"><span style="width:' + pct + '%"></span></span><span class="dec-meter__t">' + p.n + '/' + p.total + ' answered</span></div>';
  }
  // The long context blocks fold away by default (Dialtone collapsible: a button anchor with aria-expanded, and its content region). Open state is kept for the session, so a redraw never closes one.
  function ctxLabel(b) { return b.title || b.label || b.filename || (b.type === 'evidence' ? 'Evidence' : 'Details'); }
  function ctxHtml(c) {
    return c.decision.blocks.map(function (b, i) {
      var key = c.id + '|' + i + '|' + ctxLabel(b), open = !!state.ctxOpen[key], n = 'ctx-' + i;
      return '<div class="dec-ctx"><button type="button" class="d-btn d-btn--muted d-btn--sm dec-ctx__anchor" id="' + n + '-a" data-ctx="' + esc(key) + '" aria-expanded="' + open + '" aria-controls="' + n + '-c"><span class="d-collapsible__icon" aria-hidden="true">' + icons[open ? 'chevron-up' : 'chevron-down'] + '</span><span class="d-collapsible__anchor-text">' + esc(ctxLabel(b)) + '</span></button>' +
        '<div class="dec-ctx__body" id="' + n + '-c" role="region" aria-labelledby="' + n + '-a"' + (open ? '' : ' hidden') + '>' + blockHtml(b, true) + '</div></div>';
    }).join('');
  }
  // Ids of the questions already answered by a send that counts for this version of the card.
  function sentIds(c) { var o = {}; countedSends(c).forEach(function (x) { (x.answers || []).forEach(function (a) { o[a.id] = true; }); }); return o; }
  // Every question has an answer and nothing is being redone: the form sits folded in "Answer again".
  function formFolded(c) { return !!(countedSends(c).length && !(c.decision.open || []).length && !Object.keys(decDraftOf(c)).length); }
  // Pinned header row: "n of m answered" (polite live region) and a jump link to every question. Folded away with the form once every question has an answer.
  function quickHtml(c) {
    var dec = c.decision, dd = decDraftOf(c), cnt = BoardProgress.count(dec.items, dd, dec.optionalIds, sentIds(c)), num = 0;
    if (!cnt.m) return '';
    var folded = formFolded(c);
    var jumps = dec.items.length < 2 ? '' : '<div class="dec-jump" role="group" aria-label="Jump to a question">' + dec.items.map(function (it) {
      var optional = (dec.optionalIds || []).indexOf(it.id) >= 0, label = optional ? 'Notes' : String(++num), full = (optional ? 'Optional notes: ' : 'Question ' + num + ': ') + it.title;
      return '<a class="d-btn d-btn--muted d-btn--xs dec-jump__a" id="jump-' + esc(it.id) + '" href="#q-' + esc(it.id) + '" data-jump="' + esc(it.id) + '" data-label="' + esc(full) + '" aria-label="' + esc(full + (cnt.done[it.id] ? ', answered' : '')) + '">' + label + '<span class="dec-jump__done" aria-hidden="true"' + (cnt.done[it.id] ? '' : ' hidden') + '>✓</span></a>';
    }).join('') + '</div>';
    return '<div class="drawer__quick" id="dec-quick"' + (folded ? ' hidden' : '') + '><span class="dec-count" id="dec-quick-count" role="status" aria-live="polite">' + cnt.n + ' of ' + cnt.m + ' answered</span>' + jumps + '</div>';
  }
  // Updates the count (header and footer) and the jump links from the form as it stands. Text is set only when it changes, so the live region speaks on a real change, not on every keystroke.
  function paintAnswered(draft) {
    var c = state.sel && cardById[state.sel], df = $('decision-form'); if (!c || !c.decision || !df) return;
    var cnt = BoardProgress.count(c.decision.items, draft || readDecisionForm(df).draft, c.decision.optionalIds, sentIds(c)), txt = cnt.n + ' of ' + cnt.m + ' answered';
    ['dec-quick-count', 'dec-foot-count'].forEach(function (id) { var el = $(id); if (el && el.textContent !== txt) el.textContent = txt; });
    c.decision.items.forEach(function (it) {
      var a = $('jump-' + it.id); if (!a) return;
      var ok = !!cnt.done[it.id], mark = a.querySelector('.dec-jump__done');
      if (mark) mark.hidden = !ok;
      a.setAttribute('aria-label', a.getAttribute('data-label') + (ok ? ', answered' : ''));
    });
  }
  function decFieldset(id) { return [].filter.call(document.querySelectorAll('#decision-form fieldset[data-dec]'), function (x) { return x.getAttribute('data-dec') === id; })[0] || null; }
  // Shows or hides one question's note field from its state: open when it holds text or was opened; the Add note button hides while there is text (text must stay visible).
  function syncNote(fs) {
    var btn = fs.querySelector('[data-add-note]'), wrap = fs.querySelector('.dec-note__field'), ta = fs.querySelector('textarea[name="note"]'); if (!btn || !wrap || !ta) return;
    var has = !!ta.value.trim(), open = has || !!state.noteOpen[state.sel + '/' + fs.getAttribute('data-dec')];
    wrap.hidden = !open; btn.setAttribute('aria-expanded', String(open)); btn.hidden = has;
  }
  // Scroll the question below the pinned header, then move focus to its first control (the picked option if there is one).
  function jumpTo(id) {
    var fs = decFieldset(id), body = $('drawer-body'); if (!fs) return;
    var again = fs.closest('details.dec-again'); if (again && !again.open) again.open = true;
    var head = body.querySelector('.drawer__head');
    body.scrollTop += fs.getBoundingClientRect().top - body.getBoundingClientRect().top - (head ? head.offsetHeight : 0) - 8;
    var f = fs.querySelector('input:checked') || fs.querySelector('input, textarea');
    if (!f) { fs.tabIndex = -1; f = fs; }
    f.focus({ preventScroll: true });
  }
  // The pinned header and the footer cover part of the scroll area: tell the browser how much, so Tab never leaves a control under them.
  var stickyObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(function () { syncSticky(); }) : null;
  function syncSticky() {
    var body = $('drawer-body'), head = body.querySelector('.drawer__head'), foot = body.querySelector('.dec-foot');
    body.style.setProperty('--drawer-head-h', (head ? head.offsetHeight : 0) + 'px'); body.style.setProperty('--drawer-foot-h', (foot ? foot.offsetHeight : 0) + 'px');
  }
  // Sticky footer: a sibling right after the form's section (so Tab goes questions, then Send answers, then comments), pinned to the bottom of the drawer while the form is above it.
  // Same submit button and status line as before, linked to the form by its id, plus the count.
  function footHtml(c) {
    var dec = c.decision, cnt = BoardProgress.count(dec.items, decDraftOf(c), dec.optionalIds, sentIds(c));
    return '<div class="dec-foot" id="dec-foot"' + (formFolded(c) ? ' hidden' : '') + '><div class="send-row"><button class="d-btn d-btn--primary" type="submit" form="decision-form">Send answers</button>' + (cnt.m ? '<span class="dec-count" id="dec-foot-count">' + cnt.n + ' of ' + cnt.m + ' answered</span>' : '') + '<span class="send-status" id="send-status" role="status"></span></div></div>';
  }
  function decisionBody(c) {
    var dec = c.decision, h = (c.colFrom && !c.respond ? '<p class="muted col-from"><span class="auto-mark">auto</span> Column set from: ' + esc(c.colFrom) + '</p>' : '') + (BoardProgress.count(dec.items, {}, dec.optionalIds).m && !formFolded(c) ? '' : decMeter(c)) + (dec.summary ? '<section><h3>What is waiting on you</h3>' + md(dec.summary, true) + '</section>' : '');
    h += dec.blocks.length ? '<section class="dec-ctxs" aria-label="Background">' + ctxHtml(c) + '</section>' : '';
    return h + decAnsweredHtml(c) + '<section><h3>' + (dec.items.length > 1 ? 'Your answers' : 'Your answer') + '</h3>' + decisionForm(c) + '</section>' + footHtml(c);
  }
  function readDecisionForm(f) {
    var out = {}, errors = [], answers = [];
    f.querySelectorAll('fieldset[data-dec]').forEach(function (fs) {
      var id = fs.getAttribute('data-dec'), type = fs.getAttribute('data-type'), it = cardById[state.sel].decision.items.filter(function (x) { return x.id === id; })[0];
      var note = fs.querySelector('textarea[name="note"]'), d = out[id] = { note: note ? note.value : '' }, a = { id: id };
      if (!it || !it.supported) return;
      if (type === 'choice' || type === 'toggle') { var r = fs.querySelector('input[type="radio"]:checked'); d.pick = r ? r.value : ''; if (r) { if (type === 'choice') a.option = r.value; else a.value = r.value === 'true'; } }
      else if (type === 'multi') { d.picks = [].map.call(fs.querySelectorAll('input[type="checkbox"]:checked'), function (x) { return x.value; }); if (d.picks.length) a.options = d.picks; }
      else if (type === 'text') { var t = fs.querySelector('textarea'); d.text = t.value; if (t.value.trim()) a.text = t.value.trim(); }
      var has = a.option != null || a.value != null || a.options || a.text;
      if (type === 'multi' && a.options && (a.options.length < it.min || a.options.length > it.max)) errors.push('Pick ' + (it.min === it.max ? it.min : it.min + ' to ' + it.max) + ' for "' + it.title + '".');
      else if (!has && d.note.trim()) errors.push('Pick an answer for "' + it.title + '" or clear its note.');
      else if (has) { if (d.note.trim() && type !== 'text') a.note = d.note.trim(); answers.push(a); }
    });
    return { draft: out, errors: errors, answers: answers };
  }
  // Top of the drawer while the chief has not answered yet: what you sent and when, and why the card is where it is.
  function respondingBanner(c) {
    var r = c.respond; if (!r) return '';
    var where = c.pin ? 'This card is pinned, so it stays in ' + esc(colTitle(c.col)) + '.' : c.was ? 'It goes back to ' + esc(colTitle(c.was.col)) + ' when the chief replies.' : '';
    return '<section class="resp-banner" role="status" aria-label="Responding"><p class="resp-banner__head"><span class="d-badge d-badge--ai"><span class="d-badge__label">Responding to your ' + (r.kind === 'answer' ? 'answers' : 'comment') + '</span></span><span class="auto-mark">auto</span><span class="muted">' + esc(fmtAt(r.at)) + '</span></p>' +
      (r.kind === 'comment' && r.text ? '<blockquote class="resp-banner__q">' + md(r.text) + '</blockquote>' : '') + '<p class="muted">' + where + ' No reply from the chief yet.</p></section>';
  }
  function archivedBanner(c) {
    var a = c.archived; if (!a) return '';
    return '<section class="arch-banner" role="status" aria-label="Archived"><p><span class="d-badge d-badge--subtle"><span class="d-badge__label">Archived</span></span> <span class="muted">' + esc(fmtAt(a.at)) + '</span>' + (a.newActivity ? ' <span class="newact">New activity</span>' : '') + '</p><p class="muted">Hidden from the board and not counted as Waiting or Done. ' + (a.newActivity ? 'A reply or update arrived after you archived it; it stays archived until you restore it.' : 'Restore it to put it back on the board.') + '</p></section>';
  }
  function scribeNote(c) { return c.scribed ? '<p class="muted scribe-note">Card text written automatically ' + esc(fmtAt(c.scribed.at)) + ' from the recorded facts.</p>' : ''; }
  function colTitle(id) { var c = COLS.filter(function (x) { return x.id === id; })[0]; return c ? c.title : id; }
  function commentsSection(c) {
    var th = thread(c.id);
    return '<section class="drawer__comments" aria-labelledby="cmt-h"><h3 id="cmt-h">Comments</h3>' +
      '<ul class="thread" id="thread">' + th.map(commentHtml).join('') + waitHtml(c) + '</ul>' +
      '<p class="no-comments" id="no-comments"' + (th.length ? ' hidden' : '') + '>No comments yet.</p>' +
      '<form id="comment-form" data-att-zone="comment:' + c.id + '" novalidate><label class="d-input__label-text" for="comment-text">Comment for ' + esc(routeLabel(c)) + ' (about ' + esc(leadName(c)) + ')</label>' +
      '<textarea id="comment-text" class="d-textarea" rows="3" placeholder="Feedback, a question, or a change request. Markdown works.">' + esc(draftOf(c.id).comment || '') + '</textarea>' + attExtras('comment:' + c.id) + routeNote(c) +
      '<div class="send-row"><button class="d-btn d-btn--outlined" type="submit">Send comment</button><span class="send-status" id="comment-status" role="status"></span></div></form></section>';
  }

  function drawerHead(title, sub, closeLabel, extra, below) {
    return '<div class="drawer__head"><div><h2 class="drawer__title" id="drawer-title" tabindex="-1">' + esc(title) + '</h2>' + (sub ? '<p class="drawer__sub">' + esc(sub) + '</p>' : '') + '</div>' +
      '<div class="drawer__tools">' + (extra || '') + '<button type="button" class="d-btn d-btn--muted d-btn--md d-btn--icon-only" id="drawer-close" aria-label="' + closeLabel + '"><span class="ico" aria-hidden="true">' + icons.close + '</span></button></div>' + (below || '') + '</div>';
  }

  // settings: mode (System / Light / Dark) and the color-theme list, same keys, names and swatches as Beacon
  function themeCss(t) { var m = BoardTheme.resolved(); return '--sf:' + t[m].surface + ';--ac:' + t[m].accent; }
  function settingsBody() {
    var st = BoardTheme.state();
    var modes = [['system', 'System', 'monitor'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']];
    var h = '<section><h3>Mode</h3><div class="d-btn-group" role="group" aria-label="Color mode">' + modes.map(function (m) {
      return '<button type="button" class="d-btn d-btn--outlined d-btn--sm" data-theme-mode="' + m[0] + '" aria-pressed="' + (st.mode === m[0]) + '">' + ico(m[2]) + '&nbsp;' + m[1] + '</button>';
    }).join('') + '</div><p class="settings-note">System follows your device. Showing ' + BoardTheme.resolved() + ' now.</p></section>';
    h += '<section class="panel-mode"><h3>Panel</h3><div class="d-btn-group" role="group" aria-label="Panel: Beside / Over">' + [['push', 'Beside'], ['overlay', 'Over']].map(function (m) {
      return '<button type="button" class="d-btn d-btn--outlined d-btn--sm" data-mode="' + m[0] + '" aria-pressed="false"><span class="panel-mode__check" aria-hidden="true">' + ico('check-circle-filled') + '&nbsp;</span>' + m[1] + '</button>';
    }).join('') + '</div><p class="settings-note">Beside opens cards next to the board. Over opens them over the board.</p></section>';
    h += '<section><h3>Color theme</h3><div class="themes" role="radiogroup" aria-label="Color theme">' + themes.map(function (t) {
      var on = st.color === t.name;
      return '<button type="button" role="radio" class="tchip' + (on ? ' tchip--on' : '') + '" aria-checked="' + on + '" tabindex="' + (on ? 0 : -1) + '" data-theme="' + t.name + '" title="' + esc(t.displayName) + '">' +
        '<span class="tchip__sw" style="' + themeCss(t) + '"><span class="tchip__ac"></span></span>' +
        '<span class="tchip__row"><span class="tchip__name">' + esc(t.displayName) + '</span>' + (on ? '<span class="tchip__check">' + ico('check-circle-filled') + '</span>' : '') + '</span></button>';
    }).join('') + '</div></section><p class="settings-note">Saved in this browser.</p>';
    return h;
  }
  function chatThreadItems() {
    var out = inboxAll('chat').map(function (m) { m.t = Date.parse(m.at) || 0; return m; });
    Object.keys(chatReplies).forEach(function (k) { (chatReplies[k] || []).forEach(function (r) { out.push({ reply: true, to: { id: k.slice(5) }, who: r.who, at: r.at, t: Date.parse(r.at) || 0, text: r.text, files: [] }); }); });
    return out.sort(function (a, b) { return a.t - b.t; });
  }
  // one waiting line per recipient whose newest sent message has no reply after it
  function chatWaitHtml(items) {
    var sent = {}, replied = {};
    items.forEach(function (m) { var id = m.to && m.to.id; if (!id) return; if (m.reply) replied[id] = Math.max(replied[id] || 0, m.t); else if (m.status === 'sent') sent[id] = Math.max(sent[id] || 0, m.t); });
    return Object.keys(sent).filter(function (id) { return sent[id] > (replied[id] || 0); }).map(function (id) {
      return '<li class="msg msg--wait"><span class="wait__dot" aria-hidden="true"></span><span>Sent to ' + esc(chatLabel(id)) + ', waiting for a reply</span><span class="wait__t" data-since="' + sent[id] + '">· ' + BoardClock.span(Date.now() - sent[id]) + '</span></li>';
    }).join('');
  }
  function chatListHtml() { var items = chatThreadItems(); return items.map(chatMsgHtml).join('') + chatWaitHtml(items); }
  function chatMsgHtml(m) {
    if (m.reply) return '<li class="msg msg--reply"><div class="msg__bubble">' + md(m.text) + '</div><div class="msg__meta"><span class="cmt__who">' + esc(m.who) + '</span> · ' + esc(fmtAt(m.at)) + '</div></li>';
    return '<li class="msg"><div class="msg__bubble">' + (m.text ? md(m.text) : '') + (m.files && m.files.length ? attHtml(m.files, false) : '') + '</div><div class="msg__meta">' + esc(fmtAt(m.at)) + ' · ' + statusHtml({ status: m.status, error: m.error, clientId: m.clientId, kind: 'chat', to: m.to, deliveredTo: m.deliveredTo }) + '</div></li>';
  }
  function renderChatThread() { var th = $('chat-thread'); if (!th || !state.view || state.view.type !== 'chat') return; var pin = th.scrollTop + th.clientHeight >= th.scrollHeight - 40; th.innerHTML = chatListHtml(); if (pin) th.scrollTop = th.scrollHeight; }
  function chatDraft() { return draftOf(BoardDrafts.CHAT)[state.chat.to] || ''; }
  function chatTargets() { return [{ id: 'chief', label: 'Chief of staff' }, { id: 'ada-chief', label: 'Ada chief of staff' }].concat(data.streams.slice().sort(function (a, b) { return a.name.localeCompare(b.name); }).map(function (s) { return { id: s.id, label: s.lead ? s.lead.name : s.name + ' lead' }; })); }
  function chatLabel(id) { var t = chatTargets().filter(function (x) { return x.id === id; })[0]; return t ? t.label : id; }
  function chatBody() {
    if (!chatTargets().some(function (t) { return t.id === state.chat.to; })) state.chat.to = 'chief';
    return '<div class="chat__to"><label class="d-select__label-text d-input__label-text" for="chat-to">Talk to</label><div class="d-select"><select id="chat-to" class="d-select__input">' +
      chatTargets().map(function (t) { return '<option value="' + t.id + '"' + (state.chat.to === t.id ? ' selected' : '') + '>' + esc(t.label) + '</option>'; }).join('') + '</select></div></div>' +
      '<ul class="chat__thread" id="chat-thread" aria-live="polite" aria-label="Messages">' + chatListHtml() + '</ul>' +
      '<form id="chat-form" class="chat__composer" data-att-zone="chat" novalidate>' +
      '<label class="sr-only" for="chat-text">Message</label><textarea id="chat-text" class="d-textarea" rows="3" placeholder="Message… (Enter sends, Shift+Enter for a new line)">' + esc(chatDraft()) + '</textarea>' + attExtras('chat') +
      '<div class="send-row"><button class="d-btn d-btn--primary" type="submit">Send</button><span class="send-status" id="chat-status" role="status"></span></div></form>';
  }

  function renderDrawer() {
    var v = state.view, body = $('drawer-body');
    body.classList.toggle('drawer__body--chat', v.type === 'chat');
    if (v.type === 'settings') body.innerHTML = drawerHead('Settings', 'Look and feel for this board', 'Close settings') + settingsBody();
    else if (v.type === 'chat') { body.innerHTML = drawerHead('New chat', '', 'Close chat') + chatBody(); }
    else {
      var c = cardById[v.id], s = streamById[c.stream] || { name: c.stream };
      body.innerHTML = drawerHead(c.title, [s.name, c.ref, c.branch, c.decision ? 'Decision ' + c.decision.date : ''].filter(Boolean).join(' · '), 'Close details', c.archived ? '<button type="button" class="d-btn d-btn--outlined d-btn--xs" data-restore="' + esc(c.id) + '">Restore</button>' : '<button type="button" class="d-btn d-btn--muted d-btn--md d-btn--icon-only" data-archive="' + esc(c.id) + '" aria-label="Archive" title="Archive: hide this card. It is not Done, and you can restore it from Archived.">' + ico('archive') + '</button>', c.decision ? quickHtml(c) : '') + archivedBanner(c) + respondingBanner(c) + scribeNote(c) + (c.decision ? decisionBody(c) : (c.was ? c.was.col : c.col) === 'waiting' && c.drawer && c.drawer.options && c.drawer.options.length ? waitingBody(c) : otherBody(c)) + commentsSection(c);
      highlight(body); state.mainSig = drawerMainSig(c); markSeen(c); refreshCard(c.id);
    }
    paintDraftStatus(); applyMode();
    if (stickyObserver) { stickyObserver.disconnect(); [body.querySelector('.drawer__head'), body.querySelector('.dec-foot')].forEach(function (el) { if (el) stickyObserver.observe(el); }); }
    syncSticky();
  }

  function syncHeaderButtons() {
    var t = state.view && state.view.type;
    $('settings-btn').setAttribute('aria-expanded', String(t === 'settings'));
    $('chat-btn').setAttribute('aria-expanded', String(t === 'chat'));
  }
  // The sticky drawer header gets a hairline once the body has scrolled under it.
  document.addEventListener('scroll', function (e) { var b = e.target; if (b && b.id === 'drawer-body') b.classList.toggle('drawer__body--scrolled', b.scrollTop > 0); }, true);
  function openView(view, returnEl) {
    var prev = state.sel;
    state.view = view; state.sel = view.type === 'card' ? view.id : null;
    if (prev && prev !== state.sel) refreshCard(prev);
    if (state.sel) refreshCard(state.sel);
    state.returnEl = returnEl || null;
    renderDrawer();
    $('drawer-body').classList.remove('drawer__body--scrolled');
    drawer.hidden = false;
    applyDrawerWidth(); applyInert(); syncHeaderButtons();
    if (view.type === 'chat') { var th = $('chat-thread'); if (th) th.scrollTop = th.scrollHeight; } // scroll only once the drawer is visible: a hidden box has no height
    var first = view.type === 'chat' ? $('chat-text') : $('drawer-title');
    first.focus({ preventScroll: true });
    syncHash();
  }
  // The address bar names the open card so it can be copied. replaceState: no history entry and no hashchange.
  function syncHash() {
    var cur = state.view && state.view.type === 'card' ? state.view.id : '';
    if (BoardLink.parse(location.hash) === cur) return;
    try { history.replaceState(null, '', location.pathname + location.search + (cur ? BoardLink.format(cur) : '')); } catch (e) { /* sandboxed frame */ }
  }
  // Opens the card a link names. An unknown id only shows a notice; the board stays as it is.
  function openFromHash() {
    var id = BoardLink.parse(location.hash); if (!id || !loaded) return;
    var c = cardById[id];
    if (!c) { toast('No card with this id: ' + id); return; }
    if (state.sel === id && state.view && state.view.type === 'card') return;
    if (c.archived) setPage('archived'); else if (state.page !== 'board') setPage('board');
    openCard(id);
  }
  window.addEventListener('hashchange', openFromHash);
  function openCard(id) { openView({ type: 'card', id: id }, null); }

  function closeDrawer() {
    if (drawer.hidden) return;
    var id = state.sel, ret = state.returnEl;
    drawer.hidden = true;
    state.sel = null; state.view = null; state.returnEl = null;
    syncHash();
    applyInert(); // the board must be live again before focus goes back
    syncHeaderButtons();
    if (id) refreshCard(id);
    var back = id ? $('board').querySelector('[data-open="' + id + '"]') : ret;
    if (back) back.focus({ preventScroll: true });
  }

  function rerenderSettings(focusMode, focusTheme) {
    if (!state.view || state.view.type !== 'settings') return;
    var keep = $('drawer-body').scrollTop;
    renderDrawer(); $('drawer-body').scrollTop = keep;
    var f = focusMode ? $('drawer-body').querySelector('[data-theme-mode="' + focusMode + '"]') : focusTheme ? $('drawer-body').querySelector('[data-theme="' + focusTheme + '"]') : null;
    if (f) f.focus({ preventScroll: true });
  }
  BoardTheme.onChange(function () { if (state.view && state.view.type === 'settings' && !document.activeElement.closest('.themes')) rerenderSettings(); });
  // Beside / Over: a board-wide setting, kept in the browser; the control lives in the settings view
  $('drawer-body').addEventListener('click', function (e) {
    var m = e.target.closest('.panel-mode [data-mode]'); if (!m) return;
    state.mode = m.getAttribute('data-mode') === 'overlay' ? 'overlay' : 'push'; applyMode(); persist(); applyDrawerWidth();
  });
  // Each recipient keeps its own chat draft: switching the recipient swaps the text.
  $('drawer-body').addEventListener('change', function (e) {
    if (e.target.id !== 'chat-to') return;
    state.chat.to = e.target.value; lstore('board.chat.to', state.chat.to);
    var ct = $('chat-text'); if (ct) ct.value = chatDraft();
    clearNote($('chat-status')); paintDraftStatus();
  });
  $('drawer-body').addEventListener('click', function (e) {
    if (e.target.closest('#drawer-close')) return closeDrawer();
    var jl = e.target.closest('[data-jump]'); if (jl) { e.preventDefault(); jumpTo(jl.getAttribute('data-jump')); return; }
    var an = e.target.closest('[data-add-note]');
    if (an) {
      var nfs = an.closest('fieldset[data-dec]'), nk = state.sel + '/' + nfs.getAttribute('data-dec');
      state.noteOpen[nk] = !state.noteOpen[nk]; syncNote(nfs);
      if (state.noteOpen[nk]) nfs.querySelector('textarea[name="note"]').focus();
      return;
    }
    var cx = e.target.closest('[data-ctx]');
    if (cx) {
      var ck = cx.getAttribute('data-ctx'), on = state.ctxOpen[ck] = !state.ctxOpen[ck];
      cx.setAttribute('aria-expanded', String(on)); cx.querySelector('.d-collapsible__icon').innerHTML = icons[on ? 'chevron-up' : 'chevron-down'];
      $(cx.getAttribute('aria-controls')).hidden = !on;
      return;
    }
    var tm = e.target.closest('[data-theme-mode]');
    if (tm) { BoardTheme.setMode(tm.getAttribute('data-theme-mode')); rerenderSettings(tm.getAttribute('data-theme-mode')); return; }
    var tc = e.target.closest('[data-theme]');
    if (tc) { BoardTheme.setColor(tc.getAttribute('data-theme')); rerenderSettings(null, tc.getAttribute('data-theme')); return; }
    var cp = e.target.closest('[data-copy]');
    if (cp) {
      var text = cp.hasAttribute('data-src') ? cp.getAttribute('data-src') : cp.closest('.codeblock').querySelector('code').textContent;
      var label0 = cp.textContent;
      var done = function () { cp.textContent = 'Copied'; cp.classList.add('done'); setTimeout(function () { cp.textContent = label0; cp.classList.remove('done'); }, 1600); };
      var fallback = function () {
        var ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (err) { /* ignore */ } document.body.removeChild(ta); done();
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
    }
  });
  // The header's answered row and the footer belong to the form: they show only while the form does ("Answer again" folds it away once every question has an answer).
  $('drawer-body').addEventListener('toggle', function (e) { var q = $('dec-quick'), ft = $('dec-foot'); if (e.target.classList && e.target.classList.contains('dec-again')) { if (q) q.hidden = !e.target.open; if (ft) ft.hidden = !e.target.open; syncSticky(); } }, true);
  $('drawer-body').addEventListener('input', function (e) {
    if (e.target.id === 'chat-text') { clearNote($('chat-status')); setDraft(BoardDrafts.CHAT, state.chat.to, e.target.value); return; }
    var id = state.sel; if (!id) return;
    if (e.target.id === 'comment-text') { clearNote($('comment-status')); setDraft(id, 'comment', e.target.value); return; }
    var df = e.target.closest('#decision-form');
    if (df) {
      var rd = readDecisionForm(df), qfs = e.target.closest('fieldset[data-dec]'), qit = qfs && cardById[id].decision.items.filter(function (x) { return x.id === qfs.getAttribute('data-dec'); })[0];
      setDraft(id, 'dec', rd.draft);
      // typing a note, or picking "I need more information", opens that question's note field and keeps it open
      if (qit && (e.target.name === 'note' || (e.target.type === 'radio' && infoPick(qit, e.target.value)))) { state.noteOpen[id + '/' + qit.id] = true; syncNote(qfs); }
      paintAnswered(rd.draft);
    } else if (e.target.name === 'opt') setDraft(id, 'opt', e.target.value);
    else if (e.target.id === 'answer-notes') setDraft(id, 'note', e.target.value);
    clearNote($('send-status'));
  });
  // One send path for answers, comments and chat: upload the files, post the record, show Sending / Sent / Failed with Retry.
  var HDR = { 'x-board-request': '1' };
  function uid() { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'c-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  function afterSend(entry) {
    if (entry.kind === 'chat') renderChatThread(); else renderThread();
    if (entry.cardId) { refreshCard(entry.cardId); if (entry.answers && state.view && state.view.type === 'card' && state.view.id === entry.cardId && cardById[entry.cardId]) softRerenderDrawer(cardById[entry.cardId]); else if (entry.kind === 'answer' && !entry.answers && state.view && state.view.type === 'card' && state.view.id === entry.cardId) { var box = $('answer-last'), c = cardById[entry.cardId]; var tmp = document.createElement('div'); tmp.innerHTML = answerLastHtml(c); if (box) box.replaceWith(tmp.firstChild); else if (tmp.firstChild) $('answer-form').appendChild(tmp.firstChild); } }
  }
  async function sendEntry(entry) {
    entry.status = 'sending'; entry.error = ''; afterSend(entry);
    try {
      if (!entry.saved) for (const f of entry.files) {
        if (f.uploadId) continue;
        const r = await fetch('/api/upload?name=' + encodeURIComponent(f.name) + '&type=' + encodeURIComponent(f.type || ''), { method: 'PUT', headers: Object.assign({ 'content-type': 'application/octet-stream' }, HDR), body: f.file });
        const j = await r.json().catch(function () { return {}; });
        if (!r.ok || !j.ok) throw new Error(j.error || 'could not upload ' + f.name);
        f.uploadId = j.id;
      }
      const body = { clientId: entry.clientId, text: entry.text, uploads: entry.files.map(function (f) { return f.uploadId; }).filter(Boolean) };
      if (entry.kind === 'chat') body.to = entry.to.id; else body.cardId = entry.cardId;
      if (entry.kind === 'answer') { body.optionId = entry.option ? entry.option.id : null; if (entry.answers) body.answers = entry.answers; }
      const r = await fetch('/api/' + entry.kind, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, HDR), body: JSON.stringify(body) });
      const j = await r.json().catch(function () { return {}; });
      if (j.saved) entry.saved = true; if (j.second) entry.second = true;
      if (r.ok && j.ok) { entry.status = 'sent'; entry.deliveredTo = j.delivery && j.delivery.label; } else { entry.status = 'failed'; entry.error = j.error || ('HTTP ' + r.status); }
    } catch (e) { entry.status = 'failed'; entry.error = (e && e.message) || 'network error'; }
    afterSend(entry);
  }
  function queue(entry) { state.pending.push(entry); return sendEntry(entry); }
  $('drawer-body').addEventListener('submit', function (e) {
    e.preventDefault();
    var id = state.sel, f = e.target, nowIso = new Date().toISOString();
    if (f.id === 'chat-form') {
      var cta = $('chat-text'), cst = $('chat-status'), ctext = cta.value.trim();
      if (!ctext && !attList('chat').length) { cst.className = 'send-status send-status--warn'; cst.textContent = 'Write a message first.'; return; }
      var to = { id: state.chat.to, label: chatLabel(state.chat.to) };
      var ccid = uid();
      cta.value = ''; holdDrafts(ccid, [[BoardDrafts.CHAT, state.chat.to]]); cst.className = 'send-status'; cst.textContent = ''; cta.focus();
      queue({ clientId: ccid, kind: 'chat', to: to, text: ctext, files: takeAtt('chat'), at: nowIso, status: 'sending' });
      return;
    }
    if (f.id === 'comment-form') {
      var ta = $('comment-text'), cs = $('comment-status'), text = ta.value.trim();
      if (!text && !attList('comment:' + id).length) { cs.className = 'send-status send-status--warn'; cs.textContent = 'Write a comment first.'; return; }
      var mcid = uid();
      ta.value = ''; holdDrafts(mcid, [[id, 'comment']]); cs.className = 'send-status'; cs.textContent = '';
      queue({ clientId: mcid, kind: 'comment', cardId: id, text: text, files: takeAtt('comment:' + id), at: nowIso, status: 'sending' });
      return;
    }
    if (f.id === 'decision-form') {
      var dst = $('send-status'), rd = readDecisionForm(f);
      if (rd.errors.length || !rd.answers.length) { dst.className = 'send-status send-status--warn'; dst.textContent = rd.errors[0] || 'Answer at least one decision first.'; return; }
      dst.className = 'send-status'; dst.textContent = '';
      f.querySelectorAll('input:checked').forEach(function (x) { x.checked = false; }); f.querySelectorAll('textarea').forEach(function (x) { x.value = ''; });
      Object.keys(state.noteOpen).forEach(function (k) { if (k.indexOf(id + '/') === 0) delete state.noteOpen[k]; });
      var dcid = uid(); holdDrafts(dcid, [[id, 'dec']]);
      queue({ clientId: dcid, kind: 'answer', cardId: id, option: null, answers: rd.answers, text: '', files: takeAtt('answer:' + id), at: nowIso, status: 'sending' });
      return;
    }
    var st = $('send-status');
    var picked = f.querySelector('input[name="opt"]:checked');
    if (!picked) { st.className = 'send-status send-status--warn'; st.textContent = 'Pick an option first.'; return; }
    var card = cardById[id], opt = card.drawer.options.filter(function (o) { return o.id === picked.value; })[0];
    var note = f.querySelector('#answer-notes').value.trim();
    var ocid = uid(); picked.checked = false; f.querySelector('#answer-notes').value = ''; holdDrafts(ocid, [[id, 'opt'], [id, 'note']]); st.className = 'send-status'; st.textContent = '';
    queue({ clientId: ocid, kind: 'answer', cardId: id, option: { id: opt.id, label: opt.label }, text: note, files: takeAtt('answer:' + id), at: nowIso, status: 'sending' });
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-retry]'); if (!b) return;
    var cid = b.getAttribute('data-retry'), entry = state.pending.filter(function (p) { return p.clientId === cid; })[0];
    if (!entry) { var r = (live.inbox || []).filter(function (x) { return x.clientId === cid; })[0]; if (!r) return; entry = { clientId: cid, kind: r.kind, cardId: r.cardId, option: r.option, answers: r.answers, text: r.text, to: r.to, files: [], at: r.at, saved: true }; state.pending.push(entry); }
    sendEntry(entry);
  });
  // Enter sends in the chat composer, Shift+Enter adds a line
  $('drawer-body').addEventListener('keydown', function (e) {
    if (e.target.id === 'chat-text' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('chat-form').requestSubmit(); return; }
    var chip = e.target.closest && e.target.closest('.tchip');
    if (chip && ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Home', 'End'].indexOf(e.key) >= 0) {
      var all = [].slice.call($('drawer-body').querySelectorAll('.tchip')), i = all.indexOf(chip), n = i;
      if (e.key === 'ArrowRight') n = i + 1; else if (e.key === 'ArrowLeft') n = i - 1; else if (e.key === 'ArrowDown') n = i + 3; else if (e.key === 'ArrowUp') n = i - 3; else if (e.key === 'Home') n = 0; else n = all.length - 1;
      n = clamp(n, 0, all.length - 1); e.preventDefault(); all[n].focus();
    }
  });

  // ---------- archive, restore, refresh ----------
  var toastTimer = null;
  function toast(text, undoId) {
    var t = $('toast'); clearTimeout(toastTimer);
    t.innerHTML = '<span class="toast__text">' + esc(text) + '</span>' + (undoId ? '<button type="button" class="d-btn d-btn--muted d-btn--xs" data-restore="' + esc(undoId) + '">Undo</button>' : '');
    t.hidden = false; toastTimer = setTimeout(function () { t.hidden = true; }, undoId ? 10000 : 5000);
  }
  function reloadState() { return fetch('/api/state').then(function (r) { return r.json(); }).then(applyState); }
  function postJson(url, body) { return fetch(url, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, HDR), body: JSON.stringify(body) }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { j.ok = r.ok && j.ok !== false; return j; }); }); }
  function setArchived(id, on) {
    var c = cardById[id], title = c ? c.title : id, col = c && c.col, colEl = col && $('board').querySelector('[data-col="' + col + '"]'), idx = colEl ? [].indexOf.call(colEl.querySelectorAll('.card'), colEl.querySelector('.card[data-id="' + id + '"]')) : -1;
    return postJson('/api/archive', { cardId: id, archived: on }).then(function (j) {
      if (!j.ok) { toast('Could not ' + (on ? 'archive' : 'restore') + ' the card. ' + (j.error || 'Try again.')); return; }
      return reloadState().then(function () {
        if (on) {
          if (state.sel === id) closeDrawer();
          toast('Archived "' + title + '"', id);
          var after = colEl && $('board').querySelector('[data-col="' + col + '"]'), cards = after ? after.querySelectorAll('.card__open') : [], next = cards[Math.min(Math.max(idx, 0), cards.length - 1)];
          if (state.page === 'board') (next || search).focus({ preventScroll: true });
        } else toast('Restored "' + title + '"');
      });
    }, function () { toast('Could not reach the board server.'); });
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest('[data-archive]'); if (a) { e.stopPropagation(); setArchived(a.getAttribute('data-archive'), true); return; }
    var r = e.target.closest('[data-restore]'); if (r) { setArchived(r.getAttribute('data-restore'), false); if (r.closest('#toast')) $('toast').hidden = true; }
  }, true);
  // Refresh: the server re-reads every file and re-derives live data; the page then takes the new state the same way a live update does, so the open card, typed text, scroll and filters stay.
  // Its progress and result show in the freshness indicator (renderLive), which is also the only place the button lives: it appears when the connection is down or the data is stale.
  var refreshBtn = $('refresh-btn'), flash = null, flashTimer = null;
  function refreshMsg(text, warn) { clearTimeout(flashTimer); flash = { text: text, warn: !!warn }; flashTimer = setTimeout(function () { flash = null; renderLive(); }, 6000); renderLive(); }
  function doRefresh() {
    if (refreshBtn.getAttribute('aria-disabled') === 'true') return; // aria-disabled, not disabled: a disabled button drops keyboard focus
    refreshBtn.setAttribute('aria-disabled', 'true'); refreshMsg('Refreshing…');
    postJson('/api/refresh', {}).then(function (j) { if (!j.ok) throw new Error('refresh refused'); return reloadState(); })
      .then(function () { refreshMsg('Refreshed ' + BoardClock.clock(new Date())); }, function () { refreshMsg('Could not refresh. Is the board server running?', true); })
      .then(function () { refreshBtn.removeAttribute('aria-disabled'); });
  }
  refreshBtn.addEventListener('click', function () { if (!online && reconnectNow) reconnectNow(); else doRefresh(); });

  // ---------- header events ----------
  var sf = $('sfilter'), pop = $('sfilter-pop'), sMain = $('sfilter-main'), sChev = $('sfilter-chev');
  function setPop(open, focusFirst) {
    pop.hidden = !open;
    [sMain, sChev].forEach(function (b) { b.setAttribute('aria-expanded', String(open)); });
    $('sfilter-ico').innerHTML = open ? icons['chevron-up'] : icons['chevron-down'];
    if (open && focusFirst) { var f = pop.querySelector('input:checked') || pop.querySelector('input'); if (f) f.focus(); }
  }
  function closePop(returnFocus) { if (pop.hidden) return false; setPop(false); if (returnFocus) sChev.focus(); return true; }
  [sMain, sChev].forEach(function (b) { b.addEventListener('click', function () { setPop(pop.hidden, true); }); });
  pop.addEventListener('change', function (e) {
    var id = e.target.getAttribute('data-stream'); if (!id) return;
    if (e.target.checked) state.streams[id] = true; else delete state.streams[id];
    renderAll();
  });
  $('sfilter-clear').addEventListener('click', function () { state.streams = {}; renderAll(); var f = pop.querySelector('input'); if (f) f.focus(); });
  // arrow keys move through Clear and the checkboxes; Space toggles (native); Tab or a click outside closes
  pop.addEventListener('keydown', function (e) {
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].indexOf(e.key) === -1) return;
    var items = [].slice.call(pop.querySelectorAll('input[data-stream]'));
    var i = items.indexOf(document.activeElement), n;
    if (e.key === 'Home') n = 0; else if (e.key === 'End') n = items.length - 1;
    else if (e.key === 'ArrowDown') n = i < 0 ? 0 : Math.min(items.length - 1, i + 1); else n = i < 0 ? items.length - 1 : Math.max(0, i - 1);
    e.preventDefault(); items[n].focus();
  });
  pop.addEventListener('focusout', function (e) { if (!pop.hidden && e.relatedTarget && !sf.contains(e.relatedTarget)) closePop(false); });
  document.addEventListener('pointerdown', function (e) { if (!pop.hidden && !sf.contains(e.target)) closePop(false); });

  $('archived').addEventListener('click', function (e) { var o = e.target.closest('[data-open]'); if (o) openCard(o.getAttribute('data-open')); });
  $('board').addEventListener('click', function (e) {
    var tg = e.target.closest('[data-col-toggle]');
    if (tg) { var col = COLS.filter(function (x) { return x.id === tg.getAttribute('data-col-toggle'); })[0]; state.cols[col.id] = !colOpen(col); persist(); renderBoard(); return; }
    var o = e.target.closest('[data-open]'); if (o) openCard(o.getAttribute('data-open'));
  });

  var search = $('search');
  search.addEventListener('input', function () {
    state.q = search.value.trim().toLowerCase();
    renderBoard();
    if (state.page === 'archived') renderArchived();
    if (!drawer.hidden && state.view && state.view.type === 'card') highlight($('drawer-body'));
  });

  // ---------- resize (Dialtone's d-resizable-handle look and its ARIA separator keys; the drag itself is ~30 lines here) ----------
  function target(h) {
    var k = h.getAttribute('data-resize');
    if (k === 'drawer') return { dir: -1, min: DRAWER_MIN, max: drawerMax, def: drawerDefault(), get: function () { return clamp(drawerWidth(), DRAWER_MIN, drawerMax()); }, set: function (w) { state.drawerW = w; applyDrawerWidth(); } };
    var id = k.split(':')[1];
    return { dir: 1, min: COL_MIN, max: function () { return COL_MAX; }, def: COL_DEFAULT, get: function () { return colWidth(id); }, set: function (w) {
      state.colW[id] = w;
      var col = h.closest('.col'); col.style.setProperty('--w', w + 'px');
      h.setAttribute('aria-valuenow', w); h.setAttribute('aria-valuetext', w + ' pixels');
    } };
  }
  document.addEventListener('pointerdown', function (e) {
    var h = e.target.closest('.d-resizable-handle[data-resize]'); if (!h || e.button !== 0) return;
    e.preventDefault();
    var t = target(h), x0 = e.clientX, w0 = t.get();
    h.setPointerCapture(e.pointerId); h.classList.add('d-resizable-handle--active'); document.body.style.userSelect = 'none';
    function move(ev) { t.set(clamp(w0 + t.dir * (ev.clientX - x0), t.min, t.max())); }
    function up() {
      h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up);
      h.classList.remove('d-resizable-handle--active'); document.body.style.userSelect = ''; persist();
    }
    h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
  });
  document.addEventListener('keydown', function (e) {
    var h = e.target.closest && e.target.closest('.d-resizable-handle[data-resize]'); if (!h) return;
    var t = target(h), step = e.ctrlKey || e.metaKey ? 1 : e.shiftKey ? 24 : 8, w = t.get(), n = null;
    if (e.key === 'ArrowRight') n = w + t.dir * step; else if (e.key === 'ArrowLeft') n = w - t.dir * step;
    else if (e.key === 'Home') n = t.min; else if (e.key === 'End') n = t.max(); else if (e.key === 'r' || e.key === 'R') n = t.def;
    if (n === null) return;
    e.preventDefault(); t.set(clamp(n, t.min, t.max())); persist();
  });
  document.addEventListener('dblclick', function (e) {
    var h = e.target.closest('.d-resizable-handle[data-resize]'); if (!h) return;
    var t = target(h); t.set(t.def); persist();
  });
  window.addEventListener('resize', function () { if (!drawer.hidden) applyDrawerWidth(); applyInert(); });
  if (MOBILE.addEventListener) MOBILE.addEventListener('change', applyInert);

  // ---------- keys, header buttons ----------
  var settingsBtn = $('settings-btn'), chatBtn = $('chat-btn');
  settingsBtn.addEventListener('click', function () { if (state.view && state.view.type === 'settings') closeDrawer(); else openView({ type: 'settings' }, settingsBtn); });
  chatBtn.addEventListener('click', function () { if (state.view && state.view.type === 'chat') closeDrawer(); else openView({ type: 'chat' }, chatBtn); });
  document.addEventListener('keydown', function (e) {
    var tag = (e.target.tagName || '').toLowerCase();
    if (e.key === '/' && tag !== 'input' && tag !== 'textarea' && tag !== 'select') { e.preventDefault(); search.focus(); }
    if (e.key === 'Escape') { if (!closeZoom() && !closePop(true)) closeDrawer(); }
  });

  function drawerMainSig(c) { return JSON.stringify([c.col, c.status, c.title, c.drawer, c.decision, prsOf(c), jiraOf(c), agentOf(c), c.respond, c.was, c.pin, c.archived]); }
  // A field with no id (decision answers, option radios) is found again by its fieldset, name and value.
  function fieldRef(el) {
    if (el.id) return { id: el.id };
    if (!el.name) return null;
    var fs = el.closest('fieldset[data-dec]');
    return { name: el.name, dec: fs ? fs.getAttribute('data-dec') : null, value: el.type === 'radio' || el.type === 'checkbox' ? el.value : null };
  }
  function findField(body, r) {
    if (!r) return null;
    if (r.id) return $(r.id);
    return [].filter.call(body.querySelectorAll('[name]'), function (x) {
      var fs = x.closest('fieldset[data-dec]');
      return x.name === r.name && (fs ? fs.getAttribute('data-dec') : null) === r.dec && (r.value === null || x.value === r.value);
    })[0] || null;
  }
  // A state push that changes the open card redraws the drawer. What was typed is saved first and put back, with the focus, caret, scroll and the "Answer again" fold.
  function softRerenderDrawer(c) {
    var body = $('drawer-body'), ae = document.activeElement, inBody = !!ae && body.contains(ae), ref = inBody ? fieldRef(ae) : null, sel = inBody && ae.selectionStart != null ? [ae.selectionStart, ae.selectionEnd] : null, top = body.scrollTop;
    var again = body.querySelector('details.dec-again'), againOpen = !!(again && again.open);
    var id = c.id, notes = $('answer-notes'), cm = $('comment-text'), ch = body.querySelector('input[name="opt"]:checked'), df = $('decision-form');
    if (df && c.decision) setDraft(id, 'dec', readDecisionForm(df).draft);
    if (notes) setDraft(id, 'note', notes.value); if (cm) setDraft(id, 'comment', cm.value); if (ch) setDraft(id, 'opt', ch.value);
    renderDrawer(); body.scrollTop = top;
    var again2 = body.querySelector('details.dec-again'); if (againOpen && again2) again2.open = true;
    var f = findField(body, ref);
    if (f) { f.focus({ preventScroll: true }); if (sel && f.setSelectionRange) try { f.setSelectionRange(sel[0], sel[1]); } catch (e) { /* not a text field */ } }
  }

  // ---------- notices: toasts in the bottom-left corner (never in the page flow, never taking focus) ----------
  // Dismissed notices are remembered by key + message text for this tab session; a changed message shows again. Storage is optional.
  var DISMISS_KEY = 'board.dismissedNotices', dismissedMem = {}, noticeSig = '', noticeOpen = {}, reconnectNow = null;
  function dismissedRead() { var m = {}; try { JSON.parse(sessionStorage.getItem(DISMISS_KEY) || '[]').forEach(function (k) { m[k] = 1; }); } catch (e) { /* no storage */ } Object.keys(dismissedMem).forEach(function (k) { m[k] = 1; }); return m; }
  function dismissedWrite(m) { dismissedMem = m; try { sessionStorage.setItem(DISMISS_KEY, JSON.stringify(Object.keys(m))); } catch (e) { /* no storage: kept in memory only */ } }
  function noticeList() {
    var list = [], scribeW = [], fileW = [];
    warnings.forEach(function (w) { (/^The card writer could not update "/.test(w) ? scribeW : fileW).push(w); });
    if (!online) list.push(loaded
      ? { key: 'conn', kind: 'warning', alert: true, title: 'Lost the connection to the board server', message: 'Showing the last data. Reconnecting…', retry: 'conn' }
      : { key: 'conn', kind: 'error', alert: true, title: 'The board server is not reachable', message: 'Retrying…', retry: 'conn' });
    if (serverError) list.push({ key: 'err', kind: 'error', alert: true, title: 'The board data could not be read', message: loaded ? 'Showing the last good board.' : 'Nothing to show yet.', details: [serverError], retry: 'refresh' });
    if (fileW.length) list.push({ key: 'files', kind: 'warning', title: fileW.length === 1 ? 'A board file could not be read' : fileW.length + ' board files could not be read', message: fileW.length === 1 ? fileW[0] : 'The rest of the board still loads.', details: fileW.length === 1 ? null : fileW, retry: 'refresh' });
    if (scribeW.length) { // the failed write is retried by the card writer itself; Refresh would only re-read its state, so there is no Retry here
      var ids = scribeW.map(function (w) { return (/^The card writer could not update "([^"]*)"/.exec(w) || [])[1] || '?'; });
      list.push({ key: 'scribe', kind: 'warning', title: scribeW.length === 1 ? 'Could not update the text of card ' + ids[0] : 'Could not update the text of ' + scribeW.length + ' cards', message: scribeW.length === 1 ? 'The old text stays.' : 'The old text stays on each: ' + ids.join(', ') + '.', details: scribeW });
    }
    list.forEach(function (n) { n.id = n.key + '|' + n.title + '|' + n.message + '|' + (n.details || []).join('|'); });
    return list;
  }
  function noticeHtml(n) {
    var det = n.details && n.details.length ? '<details class="notice__details" data-key="' + esc(n.key) + '"' + (noticeOpen[n.key] ? ' open' : '') + '><summary>Details</summary>' + n.details.map(function (d) { return '<p>' + esc(d) + '</p>'; }).join('') + '</details>' : '';
    var retry = n.retry ? '<button type="button" class="d-btn d-btn--outlined d-btn--xs" data-notice-act="retry" data-notice="' + esc(n.key) + '">' + ico('refresh') + '<span>&nbsp;' + (n.retry === 'conn' ? 'Retry now' : 'Retry') + '</span></button>' : '';
    return '<div class="d-toast d-toast--' + n.kind + ' notice" role="' + (n.alert ? 'alert' : 'status') + '"' + (n.alert ? '' : ' aria-live="polite"') + ' data-notice-key="' + esc(n.key) + '"><div class="d-toast__dialog">' +
      '<span class="d-notice__icon d-notice__icon--has-title" aria-hidden="true">' + ico(n.key === 'conn' && loaded ? 'wifi-off' : 'alert-circle') + '</span>' +
      '<div class="d-notice__content"><p class="d-notice__title">' + esc(n.title) + '</p><p class="d-notice__message">' + esc(n.message) + '</p>' + det + '</div>' +
      '<div class="d-notice__actions">' + retry + '<button type="button" class="d-btn d-btn--muted d-btn--xs d-btn--icon-only" data-notice-act="dismiss" data-notice="' + esc(n.key) + '" aria-label="Dismiss" title="Dismiss">' + ico('close') + '</button></div></div></div>';
  }
  var wasLost = false;
  function renderNotices() {
    if (!online && loaded) wasLost = true; else if (online && wasLost) { wasLost = false; refreshMsg('Reconnected ' + BoardClock.clock(new Date())); } // a polite note in the header after an outage
    var host = $('notices'), gone = dismissedRead(), list = noticeList();
    if (online) { var kept = {}; Object.keys(gone).forEach(function (k) { if (k.indexOf('conn|') !== 0) kept[k] = 1; }); if (Object.keys(kept).length !== Object.keys(gone).length) { dismissedWrite(kept); gone = kept; } } // a restored connection forgets its dismissal: the next outage shows again
    var show = list.filter(function (n) { return !gone[n.id]; }), sig = JSON.stringify(show.map(function (n) { return n.id + '|' + n.retry; }));
    if (sig === noticeSig) return;
    noticeSig = sig;
    var ae = document.activeElement, fk = ae && host.contains(ae) ? [ae.getAttribute('data-notice'), ae.getAttribute('data-notice-act')] : null;
    host.innerHTML = show.map(noticeHtml).join('');
    if (fk) { var again = host.querySelector('[data-notice="' + fk[0] + '"][data-notice-act="' + fk[1] + '"]') || host.querySelector('[data-notice-act]'); if (again) again.focus({ preventScroll: true }); }
    host.hidden = !show.length;
  }
  $('notices').addEventListener('toggle', function (e) { var d = e.target; if (d && d.matches && d.matches('details[data-key]')) noticeOpen[d.getAttribute('data-key')] = d.open; }, true);
  $('notices').addEventListener('click', function (e) {
    var b = e.target.closest('[data-notice-act]'); if (!b) return;
    var key = b.getAttribute('data-notice'), act = b.getAttribute('data-notice-act');
    if (act === 'retry') { if (key === 'conn') { if (reconnectNow) reconnectNow(); } else doRefresh(); return; }
    var n = noticeList().filter(function (x) { return x.key === key; })[0]; if (!n) return;
    var m = dismissedRead(); m[n.id] = 1; dismissedWrite(m);
    var host = $('notices'), had = host.contains(document.activeElement);
    renderNotices();
    if (had) { var next = host.querySelector('[data-notice-act]'); if (next) next.focus({ preventScroll: true }); }
  });
  // One indicator, one fact: how fresh what you see is. "updated" is live.generatedAt, the last time the server re-derived GitHub, Jira and agent data (every 2 minutes).
  // Live: connected and that data is recent. Stale: a source is failing, or the data is older than STALE_AFTER (two missed 2-minute cycles plus slack for a slow call). Offline: the event stream is down.
  // Refresh / Retry shows only in the last two. A polite screen-reader line says it when the state changes, never on a tick.
  var STALE_AFTER = 5 * 60 * 1000, everFailed = false, freshSaid = '', freshPrev = 'connecting';
  var FRESH_ICON = { connecting: 'refresh', live: 'check-circle-filled', stale: 'alert-circle', offline: 'wifi-off' };
  function renderLive() {
    var el = $('fresh'), s = live.sources || {}, names = { github: 'GitHub', jira: 'Jira', hc: 'agents' };
    var bad = Object.keys(names).filter(function (k) { return s[k] && s[k].ok === false; });
    var gen = live.generatedAt ? Date.parse(live.generatedAt) : NaN, at = isNaN(gen) ? '' : BoardClock.clock(live.generatedAt);
    var late = !isNaN(gen) && Date.now() + clockSkew - gen > STALE_AFTER;
    var st, label, when = '', detail = '';
    if (!online && !loaded && !everFailed) { st = 'connecting'; label = 'Connecting…'; }
    else if (!online) { st = 'offline'; label = 'Offline'; when = at ? ' · showing data from ' + at : ''; detail = 'Lost the connection to the board server. Reconnecting.'; }
    else if (bad.length || late) {
      st = 'stale'; label = 'Stale';
      var since = bad.length && s[bad[0]].staleSince ? BoardClock.clock(s[bad[0]].staleSince) : '';
      when = bad.length ? ' · ' + bad.map(function (k) { return names[k]; }).join(', ') + ' unavailable' + (since ? ' since ' + since : '') : (at ? ' · updated ' + at : '');
      detail = bad.length ? bad.map(function (k) { return names[k] + ': ' + (s[k].error || 'unavailable'); }).join('\n') : 'Live data has not refreshed since ' + at + '.';
    } else { st = 'live'; label = 'Live'; when = at ? ' · updated ' + at : ' · waiting'; detail = 'Connected. GitHub, Jira and agent data last checked' + (at ? ' ' + at : '') + '.'; }
    if (st === 'offline') flash = null; // a lost connection outranks a passing "Refreshed" note
    var showFlash = flash && st !== 'connecting', text = showFlash ? flash.text : label;
    var hadFocus = document.activeElement === refreshBtn, needBtn = st === 'stale' || st === 'offline';
    el.setAttribute('data-state', st); el.classList.toggle('fresh--warn', st === 'stale' || st === 'offline' || (showFlash && flash.warn));
    if (el.getAttribute('data-icon') !== st) { el.setAttribute('data-icon', st); $('fresh-ico').innerHTML = icons[FRESH_ICON[st]]; }
    $('fresh-text').innerHTML = esc(text) + (showFlash ? '' : '<span class="fresh__when">' + esc(when) + '</span>');
    $('fresh-status').title = detail;
    $('refresh-label').innerHTML = '&nbsp;' + (st === 'offline' ? 'Retry' : 'Refresh');
    refreshBtn.hidden = !needBtn;
    if (hadFocus && !needBtn) tabOf(state.page).focus({ preventScroll: true }); // the button just went away: keep focus in the header
    var say = showFlash ? flash.text : st === 'connecting' || (st === 'live' && freshPrev === 'connecting') ? '' : label + '.' + (when ? ' ' + when.replace(/^ · /, '').replace(/^./, function (c) { return c.toUpperCase(); }) + '.' : '');
    var key = st + '|' + (showFlash ? flash.text : '');
    if (key !== freshSaid) { freshSaid = key; $('fresh-say').textContent = say; }
    freshPrev = st;
  }
  setInterval(renderLive, 30000); // the age of the data moves without a push
  document.addEventListener('visibilitychange', function () { if (!document.hidden) renderLive(); });

  function applyState(p) {
    scribe = p.scribe || null; chatReplies = p.chatReplies || {}; live = p.live || live; serverError = p.error || null; warnings = p.warnings || []; if (p.serverTime) clockSkew = Date.parse(p.serverTime) - Date.now() || 0;
    if (p.board) {
      data = p.board;
      // A server started before the Blocked and With chief columns still sends both inside Idle: place them here too (safe to drop once every server is restarted).
      data.cards.forEach(function (c) { if (c.col === 'idle' && c.status === 'With chief') c.col = 'chief'; else if (c.col === 'idle' && c.status === 'Blocked') c.col = 'blocked'; });
      rebuildIndex(); loaded = true; if (!serverError) pruneDrafts();
    }
    var gone = state.pending.filter(function (e) { return (live.inbox || []).some(function (r) { return r.clientId === e.clientId; }); });
    gone.forEach(function (e) { confirmDrafts(e.clientId); (e.files || []).forEach(function (f) { if (f.url && /^blob:/.test(f.url)) URL.revokeObjectURL(f.url); }); });
    state.pending = state.pending.filter(function (e) { return gone.indexOf(e) < 0; });
    renderNotices(); renderLive(); renderFoot();
    var ae = document.activeElement, focusOpen = ae && ae.closest && ae.closest('#board') ? ae.getAttribute('data-open') : null;
    renderAll();
    if (focusOpen && !$('board').inert) { var fb = $('board').querySelector('[data-open="' + focusOpen + '"]'); if (fb) fb.focus({ preventScroll: true }); }
    if (state.view && state.view.type === 'card') {
      var c = cardById[state.view.id];
      if (!c) closeDrawer(); else { markSeen(c); refreshCard(c.id); if (drawerMainSig(c) !== state.mainSig) softRerenderDrawer(c); else renderThread(); }
    } else if (state.view && state.view.type === 'chat') renderChatThread();
  }
  function boot() {
    applyMode(); renderAll(); renderNotices(); renderLive();
    var es = null;
    function connect() {
      if (es) es.close();
      es = new EventSource('/api/events');
      es.addEventListener('state', function (e) { online = true; applyState(JSON.parse(e.data)); });
      es.onerror = function () { online = false; everFailed = true; renderNotices(); renderLive(); };
    }
    reconnectNow = function () { fetch('/api/state').then(function (r) { return r.json(); }).then(function (p) { online = true; applyState(p); connect(); }).catch(function () { online = false; everFailed = true; renderNotices(); renderLive(); connect(); }); };
    fetch('/api/state').then(function (r) { return r.json(); }).then(function (p) { online = true; applyState(p); openFromHash(); }).catch(function () { online = false; everFailed = true; renderNotices(); renderLive(); }).then(connect);
  }
  boot();
})();
