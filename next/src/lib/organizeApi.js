// The Organize page's requests. Reading is one call; every change is an operation as a person (POST /api/op or /api/batch), so it is logged and the
// toast carries one Undo. The server decides what is allowed and answers { ok: false, error } when it refuses.
import { runBatch, runWithUndo } from './model.js';
import { toast } from './drawer.js';
import { tagOps } from './organize.js';

export const loadOrganize = () => fetch('/api/organize').then(r => r.json().catch(() => ({ ok: false, error: 'The board sent something unreadable.' })));

// Runs one change; a refusal is told in a toast. -> true when it was saved.
async function save(promise) {
  let r;
  try { r = await promise; } catch { toast('Could not reach the board server.'); return false; }
  if (!r.ok) { toast(r.error || 'That did not work.'); return false; }
  return true;
}

export const setArea = (e, area, areaName) => save(runWithUndo('set_organize_area', { effort: e.id, area }, `${e.title} is now in ${areaName}.`));
export const saveTags = (e, wanted) => {
  const ops = tagOps(e, wanted);
  return ops.length ? save(runBatch(ops, `Tags saved on ${e.title}.`)) : Promise.resolve(true);
};
export const mergeInto = (e, target) => save(runWithUndo('merge_efforts', { effort: e.id, into: target.value, reason: `Merged into "${target.label}" (${target.value}) from the Organize page.`, no_milestones: true }, `${e.title} merged into ${target.label}.`));
export const placeCard = (card, target) => save(runWithUndo('move_item', { item: card.id, to: target.value }, `"${card.title}" is now in ${target.label}.`));
export const keepEffort = (e, days) => save(runWithUndo('keep_effort', { effort: e.id }, `${e.title} kept. It will not show as quiet for ${days} days.`));
export const parkEffort = e => save(runWithUndo('park_effort', { effort: e.id }, `${e.title} parked.`));
export const closeEffort = (e, reason) => save(runWithUndo('close_effort', { effort: e.id, reason }, `${e.title} closed.`));
