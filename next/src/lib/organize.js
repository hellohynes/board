// Plain wording for the Organize page, kept out of the component so the rules stay in one place.
export const dayText = iso => (iso ? String(iso).slice(0, 10) : 'no cards yet');
export const cardsText = row => `${row.liveCards} live of ${row.totalCards}`;
export const unplacedText = n => `${n} unplaced card${n === 1 ? '' : 's'} name this stream`;
