// Which briefing sections the Now panel shows, and in what order. The builder still builds all seven (their modules and tests stay, so a
// section can come back); this only cuts what GET /api/briefing sends. BOARD_BRIEFING_SECTIONS (comma list, or "all") overrides it.
export const SECTION_IDS = ['needs_you', 'schedule', 'people', 'milestones', 'pushing', 'holding', 'last_two_weeks'];
export const DISPLAY_SECTIONS = ['schedule', 'needs_you', 'people'];

// -> an ordered list of section ids, or null for "all of them, as built".
export function parseSections(value) {
  if (value == null || String(value).trim() === '') return DISPLAY_SECTIONS;
  if (String(value).trim().toLowerCase() === 'all') return null;
  const ids = String(value).split(',').map(s => s.trim()).filter(s => SECTION_IDS.includes(s));
  return ids.length ? [...new Set(ids)] : DISPLAY_SECTIONS;
}

export function displayBriefing(briefing, ids = DISPLAY_SECTIONS) {
  if (!ids) return briefing;
  const by = new Map((briefing.sections || []).map(s => [s.id, s]));
  return { ...briefing, sections: ids.map(id => by.get(id)).filter(Boolean) };
}
