// The two answers the board adds to every choice and multi-select at display time (never stored in the agent's decisions file).
// A pick of NONE or OTHER is held in the draft like an option id, so it is never preselected and survives a reload. The server turns it into the answer text (lib/decisions.mjs escapeText).
export const ESC = Object.freeze({ none: '__none', other: '__other' });
export const ESC_LABEL = Object.freeze({ none: "None of these / I don't get this", other: 'Other' });
export const isEscape = v => v === ESC.none || v === ESC.other;
export const escapeOf = v => (v === ESC.none ? 'none' : v === ESC.other ? 'other' : null);
// Choices and multi-selects offer them; toggles and text questions already have a complete answer space.
export const offersEscape = it => !!it && it.supported !== false && (it.type === 'choice' || it.type === 'multi');
