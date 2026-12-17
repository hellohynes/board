// Plain wording and small rules for the Organize page, kept out of the components so they stay in one place.
export const dayText = iso => (iso ? String(iso).slice(0, 10) : 'no cards yet');
export const cardsText = row => `${row.liveCards} live of ${row.totalCards}`;
export const unplacedText = n => `${n} unplaced card${n === 1 ? '' : 's'} name this stream`;

// The note under the page title: what a click saves, and what is still only the draft file's suggestion.
export const SAVED_NOTE = 'Saved when you click, each with an Undo: area, tags, merges, card placement, Keep, Park and Close. Anything marked "suggested" is still the draft file\'s guess.';

// The server slugs a tag the same way (lowercase letters and digits, hyphens between); compare tags in that form.
export const slugTag = t => String(t ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);

// The add_tag and remove_tag operations that turn the saved tags into the wanted ones. Suggested tags are not saved yet, so they count as none.
export function tagOps(effort, wanted) {
  const have = effort.tagsSaved ? effort.tags.map(slugTag) : [];
  const want = [...new Set(wanted.map(slugTag).filter(Boolean))];
  return [
    ...want.filter(t => !have.includes(t)).map(tag => ({ op: 'add_tag', args: { effort: effort.id, tag } })),
    ...have.filter(t => !want.includes(t)).map(tag => ({ op: 'remove_tag', args: { effort: effort.id, tag } })),
  ];
}

// Efforts a card can be put in or an effort merged into: top-level rows that are not archived.
export const targetsOf = areas => areas.flatMap(a => a.efforts).filter(e => e.state !== 'archived').map(e => ({ value: e.id, label: e.title }));
