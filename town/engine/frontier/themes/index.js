// The theme seam: which town theme the page shows. `#theme=<id>` on the page wins, then the one remembered in this
// browser, then the default. A board setting comes later. Denver is the only theme for now.
import { DENVER } from './denver.js';

export const THEMES = { denver: DENVER };
export const DEFAULT_THEME = 'denver';
export const THEME_KEY = 'town.theme';

// hash: the page's location.hash; stored: the id remembered in this browser (or null). Returns the theme, the id asked for
// when it is unknown (the page says so and falls back), and whether to remember it.
export function pickTheme(hash, stored = null) {
  const asked = new URLSearchParams(String(hash || '').replace(/^#/, '')).get('theme');
  const id = asked ?? stored ?? DEFAULT_THEME, known = Object.hasOwn(THEMES, id);
  return { theme: THEMES[known ? id : DEFAULT_THEME], unknown: known ? null : id, remember: asked !== null && known };
}
