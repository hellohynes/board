// View state: which Streams rows are expanded (kept in sessionStorage like 4177, so a reload in this tab keeps them) and which Streams groups are open (memory only).
import { reactive, watch } from 'vue';

const KEY = 'board.sOpen';
// storage can be blocked; the page works without it
const load = () => { try { return JSON.parse(window.sessionStorage.getItem(KEY)) || []; } catch { return []; } };

export const sOpen = reactive(Object.fromEntries(load().map(id => [id, true])));
watch(sOpen, () => {
  try { window.sessionStorage.setItem(KEY, JSON.stringify(Object.keys(sOpen).filter(k => sOpen[k]))); } catch { /* storage unavailable */ }
}, { deep: true });
export const sGroups = reactive({ paused: false, done: false });
