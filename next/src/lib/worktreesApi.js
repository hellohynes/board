// The Worktrees list's requests: the cached scan, a fresh scan, and Remove (one item per request, by the id the scan gave).
import { postJson } from '../store.js';

const get = url => fetch(url).then(r => r.json().catch(() => ({}))).then(j => ({ ...j, ok: j.ok !== false }));
export const loadWorktrees = () => get('/api/worktrees');
export const scanWorktrees = () => postJson('/api/worktrees/scan', {});
export const removeWorktreeItem = id => postJson('/api/worktrees/remove', { id });
