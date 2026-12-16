// The Organize page's one request: the suggested sorting, read only.
export const loadOrganize = () => fetch('/api/organize').then(r => r.json().catch(() => ({ ok: false, error: 'The board sent something unreadable.' })));
