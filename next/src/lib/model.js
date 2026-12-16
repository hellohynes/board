// The board model on the page: efforts with their state, tags and related links (the server sends them as `model`), and one call that runs an
// operation through POST /api/op as a person. The server decides what is allowed; a refusal, a choice or a confirm comes back as { ok: false, code, error }.
import { computed } from 'vue';
import { postJson, reloadState, server, ui, activeCards } from '../store.js';
import { toast } from './drawer.js';

export const modelEfforts = computed(() => (server.value.model && server.value.model.efforts) || []);
export const effortById = computed(() => Object.fromEntries(modelEfforts.value.map(e => [e.id, e])));
export const allTags = computed(() => (server.value.model && server.value.model.tags) || []);
export const effortOfCard = c => (c && c.effortId ? effortById.value[c.effortId] || null : null);

// Efforts a card can move to: not archived or done, and not the one it is on.
export const moveTargets = (card, q = '') => matchText(modelEfforts.value.filter(e => ['open', 'parked'].includes(e.state) && e.id !== card.effortId), q, e => [e.title, e.id, ...e.tags]);
// Efforts that can be named as related or merged into. Related also lists archived and done ones, so new work can point back at the old.
export const relatedTargets = (effort, q = '') => matchText(modelEfforts.value.filter(e => e.id !== effort.id), q, e => [e.title, e.id, ...e.tags]);
export const mergeTargets = (effort, q = '') => matchText(modelEfforts.value.filter(e => e.id !== effort.id && ['open', 'parked', 'done'].includes(e.state)), q, e => [e.title, e.id, ...e.tags]);
// Other cards an item can be merged into: by title, id or short code.
export const mergeCardTargets = (card, q = '') => matchText(activeCards.value.filter(c => c.id !== card.id), q, c => [c.title, c.id, c.code, c.ref]).slice(0, 30);

function matchText(list, q, fields) {
  const ts = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter(x => { const hay = fields(x).filter(Boolean).join(' ').toLowerCase(); return ts.every(t => hay.includes(t)); });
}

// Runs an operation as a person. On success the state is read again and open History lists refresh.
export async function runOp(op, args) {
  const r = await postJson('/api/op', { op, args });
  if (r.ok) { ui.opsRev += 1; await reloadState(); }
  return r;
}
export async function fetchOps({ item = null, effort = null } = {}) {
  const q = new URLSearchParams(); if (item) q.set('item', item); if (effort) q.set('effort', effort);
  const j = await fetch('/api/ops?' + q).then(r => r.json()).catch(() => ({ ops: [] }));
  return j.ops || [];
}

// One-click verbs: run the operation at once, then a toast with one Undo that reverses exactly that operation (or, for a batch, all of them).
// -> the answer, so a caller can show a refusal or a confirm.
export async function undoOp({ seq = null, batch = null }) {
  const r = await runOp('undo', batch ? { batch } : { seq });
  toast(r.ok ? 'Undone.' : r.error || 'That could not be undone.');
  return r;
}
export async function runWithUndo(op, args, text) {
  const r = await runOp(op, args);
  if (r.ok) toast(text, r.seq ? { label: 'Undo', run: () => undoOp({ seq: r.seq }) } : null);
  return r;
}
// The Archive button's action for an effort: at once, with confirm (an effort with open items is archived too), one Undo. The Delete key runs this same function.
export async function archiveEffort(effort) {
  const r = await runWithUndo('archive_effort', { effort: effort.id, confirm: true }, `${effort.title} archived.`);
  if (!r.ok) toast(r.error || 'That did not work.');
  return r;
}
// Several operations as a person: one transaction, one toast, one Undo for the whole batch. A refusal changes nothing and says which operation failed.
export async function runBatch(ops, text, confirm = false) {
  const r = await postJson('/api/batch', { ops, ...(confirm ? { confirm: true } : {}) });
  if (r.ok) { ui.opsRev += 1; await reloadState(); toast(text, { label: 'Undo', run: () => undoOp({ batch: r.batch }) }); }
  return r;
}
