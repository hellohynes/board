// The board model on the page: efforts with their state, tags and related links (the server sends them as `model`), and one call that runs an
// operation through POST /api/op as a person. The server decides what is allowed; a refusal, a choice or a confirm comes back as { ok: false, code, error }.
import { computed } from 'vue';
import { postJson, reloadState, server, ui, activeCards } from '../store.js';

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
