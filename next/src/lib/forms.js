// Everything that leaves the page: the one send path for answers, comments and chat (upload the files, post the record, show Sending / Sent / Failed with Retry),
// the decision-form reader, and the small text rules the forms share. Ported from app/src/board.js (sendEntry, queue, readDecisionForm, retry handler).
// The payloads are the contract with the board server and stay byte for byte as the current page sends them (DATA-FLOW.md).
import { reactive } from 'vue';
import { COLS } from './columns.js';
import { HDR, live, streamById, thread, ui } from '../store.js';
import { draftOf, drafts, flushDrafts, holdDrafts } from './draftsSync.js';
import { compactDec } from './drafts.js';
import { countOpen, describeSend, formItems, isNoteOnly, readAnswers } from './rounds.js';
import { attList, takeAtt } from './attachments.js';
import { armAdvance } from './drawer.js';

// ---------- drafts: kept in lib/draftsSync.js, so a state push or a soft re-render never loses what was typed ----------
export { draftOf };
const EMPTY_DEC = Object.freeze({ pick: '', picks: Object.freeze([]), text: '', note: '' });
export const peekDec = (id, itemId) => (drafts[id] && drafts[id].dec[itemId]) || EMPTY_DEC; // read without creating a draft (creating one would clear the form's warning line)
export function decDraft(id, itemId) { const d = draftOf(id).dec; return d[itemId] || (d[itemId] = { pick: '', picks: [], text: '', note: '' }); }

// ---------- the decision drawer's own view state (kept for the session, so a state push never folds or unfolds anything) ----------
// note: question notes opened by hand (key card/question). ctx: context sections opened (key card|index|label). send: the line beside Send answers (a warning from the last send, or ''), shared by the form and the sticky footer.
// reopen: answered questions moved back into the form with "Change this answer" (key card/question). hist: History opened (by card).
export const decUi = reactive({ note: {}, ctx: {}, send: {}, reopen: {}, hist: {} });
// The option that asks for more information; picking it opens the question's note.
export const infoPick = (it, pick) => { const o = pick && (it.options || []).find(x => x.id === pick); return !!o && (o.id === 'info' || /need more information/i.test(o.label)); };
// The questions the form shows: the card's open ones (newest first), plus any you reopened or have a draft for. Answered ones live in History.
export function decItems(c) {
  const reopened = {}, drafted = {};
  Object.keys(decUi.reopen).forEach(k => { if (decUi.reopen[k] && k.startsWith(c.id + '/')) reopened[k.slice(c.id.length + 1)] = true; });
  const dr = (drafts[c.id] && drafts[c.id].dec) || {};
  Object.keys(dr).forEach(id => { if (compactDec({ [id]: dr[id] })[id]) drafted[id] = true; });
  return formItems(c.decision, { reopened, drafted });
}
// "n of m answered" over the questions in the form, from the form as it stands now.
export function decCount(c) {
  const dr = {}, items = decItems(c);
  items.forEach(it => { dr[it.id] = peekDec(c.id, it.id); });
  return countOpen(items, dr, c.decision.optionalIds);
}
// Move an answered question back into the form. Its earlier answer stays in History until a new one is sent.
export function reopenQuestion(c, id) { decUi.reopen[c.id + '/' + id] = true; }
// Scroll a question of the form below the pinned head, then focus its first control (the picked option if there is one).
export function jumpToQuestion(id) {
  const fs = document.querySelector(`#decision-form fieldset[data-dec="${CSS.escape(id)}"]`), body = document.getElementById('drawer-body');
  if (!fs || !body) return;
  const head = body.querySelector('.drawer__head');
  body.scrollTop += fs.getBoundingClientRect().top - body.getBoundingClientRect().top - (head ? head.offsetHeight : 0) - 8;
  let f = fs.querySelector('input:checked') || fs.querySelector('input, textarea');
  if (!f) { fs.tabIndex = -1; f = fs; }
  f.focus({ preventScroll: true });
}
// Put it back as it was: the form closes the question and any draft for it is dropped.
export function keepAnswer(c, id) { delete decUi.reopen[c.id + '/' + id]; const d = drafts[c.id] && drafts[c.id].dec; if (d) delete d[id]; delete decUi.note[c.id + '/' + id]; }

// ---------- who gets a send ----------
// The server decides (Ada cards go to the Ada chief) and says so when it cannot tell.
export const routeLabel = c => (c.route ? c.route.label : 'the chief of staff');
export const leadName = c => { if (c.about) return c.about; const s = streamById.value[c.stream]; return s && s.lead ? s.lead.name : ((s || {}).name || c.stream) + ' lead'; };
export const targetLabel = m => m.deliveredTo || (m.kind === 'chat' ? (m.to && m.to.label) || 'the chief of staff' : 'the chief of staff');
export const colTitle = id => { const c = COLS.find(x => x.id === id); return c ? c.title : id; };

// When did the newest comment or answer go out with no reply since? null when nothing is waiting (a failed or still-sending send is not waiting: the thread says so).
export function waitingSince(c) {
  const th = thread(c.id); let newestReply = 0, sent = 0;
  th.forEach(m => { if (m.reply && m.t) newestReply = Math.max(newestReply, m.t); else if (m.kind === 'comment' && m.status === 'sent') sent = Math.max(sent, m.t); });
  if (c.respond) sent = Math.max(sent, Date.parse(c.respond.at) || 0);
  return sent && sent > newestReply ? sent : null;
}

// ---------- the send path ----------
export const uid = () => ((window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'c-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

export async function sendEntry(entry) {
  entry.status = 'sending'; entry.error = '';
  try {
    if (!entry.saved) for (const f of entry.files) {
      if (f.uploadId) continue;
      const r = await fetch('/api/upload?name=' + encodeURIComponent(f.name) + '&type=' + encodeURIComponent(f.type || ''), { method: 'PUT', headers: Object.assign({ 'content-type': 'application/octet-stream' }, HDR), body: f.file });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'could not upload ' + f.name);
      f.uploadId = j.id;
    }
    const body = { clientId: entry.clientId, text: entry.text, uploads: entry.files.map(f => f.uploadId).filter(Boolean) };
    if (entry.kind === 'chat') { body.to = entry.to.id; if (entry.effort) body.effort = true; } else body.cardId = entry.cardId; // effort: New effort, the server also opens a card for it
    if (entry.kind === 'answer') { body.optionId = entry.option ? entry.option.id : null; if (entry.answers) body.answers = entry.answers; }
    const r = await fetch('/api/' + entry.kind, { method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, HDR), body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (j.saved) entry.saved = true; if (j.second) entry.second = true;
    if (r.ok && j.ok) { entry.status = 'sent'; entry.deliveredTo = j.delivery && j.delivery.label; if (entry.effort && j.record) entry.cardId = j.record.cardId; if (entry.kind === 'answer') armAdvance(entry.cardId); } else { entry.status = j.delivery && j.delivery.status === 'held' ? 'held' : 'failed'; entry.error = j.error || ('HTTP ' + r.status); }
  } catch (e) { entry.status = 'failed'; entry.error = (e && e.message) || 'network error'; }
}
// The entry joins the pending list (until the server's record shows up in live.inbox) and is sent. Mutations go through the reactive copy so the page follows them.
export function queue(entry) {
  holdDrafts(entry);
  ui.pending.push(entry);
  return sendEntry(ui.pending[ui.pending.length - 1]);
}
export function retry(cid) {
  let entry = ui.pending.find(p => p.clientId === cid);
  if (!entry) {
    const r = (live.value.inbox || []).find(x => x.clientId === cid); if (!r) return;
    ui.pending.push({ clientId: cid, kind: r.kind, effort: r.kind === 'chat' && !!r.cardId, cardId: r.cardId, option: r.option, answers: r.answers, text: r.text, to: r.to, files: [], at: r.at, saved: true });
    entry = ui.pending[ui.pending.length - 1];
  }
  return sendEntry(entry);
}

// ---------- the three card forms: each returns { warn } text to show, or null when it sent ----------
export function sendComment(card, text) {
  const t = text.trim(), key = 'comment:' + card.id;
  if (!t && !attList(key).length) return 'Write a comment first.';
  flushDrafts(); // what is stored is what is sent, so the stored copy can stand in until the server confirms
  draftOf(card.id).comment = '';
  queue({ clientId: uid(), kind: 'comment', cardId: card.id, text: t, files: takeAtt(key), at: new Date().toISOString(), status: 'sending' });
  return null;
}
export function sendOption(card) {
  const dr = draftOf(card.id);
  if (!dr.opt) return 'Pick an option first.';
  const opt = card.drawer.options.find(o => o.id === dr.opt);
  const note = (dr.note || '').trim();
  flushDrafts();
  dr.opt = ''; dr.note = '';
  queue({ clientId: uid(), kind: 'answer', cardId: card.id, option: { id: opt.id, label: opt.label }, text: note, files: takeAtt('answer:' + card.id), at: new Date().toISOString(), status: 'sending' });
  return null;
}
// Reads the decision drafts into the answers the server expects; the order is the order of the form.
export const readDecision = card => readAnswers(decItems(card), id => peekDec(card.id, id));
// What the next send holds, in words: { empty, text }.
export const decSummary = card => describeSend(readDecision(card), card.decision.open || [], card.decision.optionalIds);
export function sendDecision(card) {
  const rd = readDecision(card);
  if (!rd.answers.length) return 'Nothing to send yet. Answer a question or write a note first.';
  flushDrafts();
  // What was sent leaves the form; a half-finished pick stays, and so do the picks under a note sent on its own.
  const dec = draftOf(card.id).dec;
  rd.answers.forEach(a => { if (!isNoteOnly(a)) delete dec[a.id]; else if (dec[a.id]) dec[a.id].note = ''; });
  Object.keys(decUi.note).forEach(k => { if (k.startsWith(card.id + '/') && !dec[k.slice(card.id.length + 1)]) delete decUi.note[k]; }); // sent notes fold again
  rd.answers.forEach(a => { if (!isNoteOnly(a)) delete decUi.reopen[card.id + '/' + a.id]; }); // a reopened question that was answered goes back to History
  queue({ clientId: uid(), kind: 'answer', cardId: card.id, option: null, answers: rd.answers, text: '', files: takeAtt('answer:' + card.id), at: new Date().toISOString(), status: 'sending' });
  return null;
}
