// The plain line under an archived card's title. The user's own archive says nothing extra; an agent's says who and why.
export function archivedNote(archived) {
  if (!archived || !archived.by || archived.by === 'user') return '';
  return `Archived by ${archived.by}${archived.reason ? `: ${archived.reason}` : ''}`;
}
