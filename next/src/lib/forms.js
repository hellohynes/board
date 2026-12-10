// Everything that leaves the page: the one send path for answers, comments and chat (upload the files, post the record, show Sending / Sent / Failed with Retry),
// the decision-form reader, and the small text rules the forms share. Ported from app/src/board.js (sendEntry, queue, readDecisionForm, retry handler).
// The payloads are the contract with the board server and stay byte for byte as the current page sends them (DATA-FLOW.md).
import { reactive } from 'vue';
import { COLS } from './columns.js';
import { HDR, countedSends, live, streamById, thread, ui } from '../store.js';
import { draftOf, drafts, flushDrafts, hasDecDraft, holdDrafts } from './draftsSync.js';
import { count } from './progress.js';
import { attList, takeAtt } from './attachments.js';

// ---------- drafts: kept in lib/draftsSync.js, so a state push or a soft re-render never loses what was typed ----------
export { draftOf };
const EMPTY_DEC = Object.freeze({ pick: '', picks: Object.freeze([]), text: '', note: '' });
export const peekDec = (id, itemId) => (drafts[id] && drafts[id].dec[itemId]) || EMPTY_DEC; // read without creating a draft (creating one would clear the form's warning line)
export function decDraft(id, itemId) { const d = draftOf(id).dec; return d[itemId] || (d[itemId] = { pick: '', picks: [], text: '', note: '' }); }

// ---------- the decision drawer's own view state (kept for the session, so a state push never folds or unfolds anything) ----------
// note: question notes opened by hand (key card/question). ctx: context sections opened (key card|index|label). fold: "Answer again" open.
// send: the line beside Send answers (a warning from the last send, or ''), shared by the form and the sticky footer.
export const decUi = reactive({ note: {}, ctx: {}, fold: {}, send: {} });
// The option that asks for more information; picking it opens the question's note.
export const infoPick = (it, pick) => { const o = pick && (it.options || []).find(x => x.id === pick); return !!o && (o.id === 'info' || /need more information/i.test(o.label)); };
// Every question has an answer: the form folds into "Answer again", and the pinned count and the footer go with it while it is closed.
export const decAnswered = c => !!(countedSends(c).length && !(c.decision.open || []).length);
export const formFolded = c => decAnswered(c) && !(decUi.fold[c.id] ?? hasDecDraft(c.id));
// Ids of the questions already answered by a send that counts for this version of the card.
function sentIds(c) { const o = {}; countedSends(c).forEach(s => (s.answers || []).forEach(a => { o[a.id] = true; })); return o; }
// "n of m answered" from the form as it stands now.
export function decCount(c) {
  const dec = c.decision, dr = {};
  dec.items.forEach(it => { dr[it.id] = peekDec(c.id, it.id); });
  return count(dec.items, dr, dec.optionalIds, sentIds(c));
}

// ---------- who gets a send ----------
// The server decides (Ada cards go to the Ada chief) and says so when it cannot tell.
export const routeLabel = c => (c.route ? c.route.label : 'the chief of staff');
export const leadName = c => { const s = streamById.value[c.stream]; return s && s.lead ? s.lead.name : ((s || {}).name || c.stream) + ' lead'; };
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
    if (r.ok && j.ok) { entry.status = 'sent'; entry.deliveredTo = j.delivery && j.delivery.label; if (entry.effort && j.record) entry.cardId = j.record.cardId; } else { entry.status = j.delivery && j.delivery.status === 'held' ? 'held' : 'failed'; entry.error = j.error || ('HTTP ' + r.status); }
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
// Reads the decision drafts into the answers the server expects; the order is the order of the card's questions.
export function readDecision(card) {
  const errors = [], answers = [];
  card.decision.items.forEach(it => {
    const d = peekDec(card.id, it.id), a = { id: it.id };
    if (!it.supported) return;
    const note = it.type === 'text' ? '' : d.note || '';
    if (it.type === 'choice' || it.type === 'toggle') { if (d.pick) { if (it.type === 'choice') a.option = d.pick; else a.value = d.pick === 'true'; } }
    else if (it.type === 'multi') { const picks = it.options.map(o => o.id).filter(id => d.picks.includes(id)); if (picks.length) a.options = picks; }
    else if (it.type === 'text') { if (d.text.trim()) a.text = d.text.trim(); }
    const has = a.option != null || a.value != null || a.options || a.text;
    if (it.type === 'multi' && a.options && (a.options.length < it.min || a.options.length > it.max)) errors.push('Pick ' + (it.min === it.max ? it.min : it.min + ' to ' + it.max) + ' for "' + it.title + '".');
    else if (!has && note.trim()) errors.push('Pick an answer for "' + it.title + '" or clear its note.');
    else if (has) { if (note.trim() && it.type !== 'text') a.note = note.trim(); answers.push(a); }
  });
  return { errors, answers };
}
export function sendDecision(card) {
  const rd = readDecision(card);
  if (rd.errors.length || !rd.answers.length) return rd.errors[0] || 'Answer at least one decision first.';
  flushDrafts();
  draftOf(card.id).dec = {}; // the form empties once it is sent
  Object.keys(decUi.note).forEach(k => { if (k.startsWith(card.id + '/')) delete decUi.note[k]; }); // and its notes fold again
  queue({ clientId: uid(), kind: 'answer', cardId: card.id, option: null, answers: rd.answers, text: '', files: takeAtt('answer:' + card.id), at: new Date().toISOString(), status: 'sending' });
  return null;
}
