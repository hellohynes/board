// Pull an archived (or done) effort or item back. A search result offers it; the toast carries one Undo (lib/model.js runWithUndo).
import { runWithUndo } from './model.js';
import { toast } from './drawer.js';

// Is this search hit off the board? An archived or closed effort, an archived or done item. (A merged item opens its survivor instead.)
export const isArchivedHit = h => ['archived', 'done'].includes(h.state);
export async function restoreHit(h) {
  const r = h.type === 'effort'
    ? await runWithUndo('restore_effort', { effort: h.id }, `${h.title} restored.`)
    : await runWithUndo('restore_item', { item: h.id }, `"${h.title}" restored.`);
  if (!r.ok) toast(r.error || 'That did not work.');
  return r.ok;
}
