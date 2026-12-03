// The theme as reactive state for the Settings view. lib/theme.js (the mechanism) is plain JS with a change listener; this wraps it once.
import { reactive } from 'vue';
import { onChange, resolved, state } from '../theme.js';

export const themeNow = reactive({ mode: 'system', color: 'dp', shown: 'light' });
const sync = () => { const s = state(); themeNow.mode = s.mode; themeNow.color = s.color; themeNow.shown = resolved(); };
sync();
onChange(sync);
