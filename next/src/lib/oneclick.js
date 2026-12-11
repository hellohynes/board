// One-click plan cards: "Here is a plan, should I go ahead?". The decision file holds ONE open choice question flagged oneClick; the drawer shows its options as
// buttons (the first option is the agent's recommendation, so it comes first and is primary) plus "Change it…", and a click sends at once through the normal send path.
// Pure on purpose: the component and the tests use the same functions. A card with several open questions is never one-click, whatever the flag says.

export const CHANGE_LABEL = 'Change it…';
export const UNDO_MS = 8000; // how long the "Sent" line (with Change this answer) stays after a click

// The one-click view of the form's items, or null when the card is an ordinary form.
// -> { item, buttons: [{ id, label, primary }] }
export function oneClickOf(items) {
  if (!Array.isArray(items) || items.length !== 1) return null;
  const it = items[0];
  if (!it || it.oneClick !== true || it.type !== 'choice' || !it.supported || !Array.isArray(it.options) || it.options.length < 2) return null;
  return { item: it, buttons: it.options.map((o, i) => ({ id: o.id, label: o.label, primary: i === 0 })) };
}

// The answer a button click sends: byte for byte what picking that option in the form and pressing Send answers sends ({ id, option }).
export function oneClickAnswer(item, optionId) {
  return item && (item.options || []).some(o => o.id === optionId) ? { id: item.id, option: optionId } : null;
}

// "Change it…": the note is the answer, sent as the board's own "Other" ({ id, escape: 'other', text }), so the agent receives `Other: <note>`. An empty note sends nothing.
export function changeAnswer(item, note) {
  const text = String(note == null ? '' : note).trim();
  return item && text ? { id: item.id, escape: 'other', text } : null;
}
