// The Now panel's review-thread item, as rows and as a small state machine.
// Pure: no Vue, no DOM, no store, so the page and its tests share one rule.
//
// Each thread starts pending. Edit opens its reply for changing (and never posts). Skip leaves it.
// Approve is the only action that returns text to post: exactly once, with the reply as it stands
// (the drafted one, or the edited one).

// A review comment as a person reads it: the bot's hidden marker (<!-- ... -->) and markdown bold are dropped,
// whitespace is collapsed. The stored text is never changed; this is only for showing it.
export function cleanThreadText(text) {
  return String(text || '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();
}

export function threadsFromPayload(payload = {}) {
  const legacy = payload.thread != null || payload.suggested != null || payload.author != null;
  const list = Array.isArray(payload.threads) && payload.threads.length
    ? payload.threads
    : legacy ? [{ author: payload.author, text: payload.thread, suggested: payload.suggested }] : [];
  return list
    .filter(Boolean)
    .map(t => ({ author: t.author || null, text: cleanThreadText(t.text), suggested: t.suggested || '' }));
}

export function initialThreadStates(threads = []) {
  return threads.map(t => ({ status: 'pending', text: t.suggested || '', drafted: t.suggested || '' }));
}

// One action on thread i: returns the next states plus the text to post (null for edit, skip and a
// second approve). `error` says why nothing was posted.
export function threadAction(states = [], i = 0, action = '') {
  const next = states.map(s => ({ ...s }));
  const row = next[i];
  if (!row) return { states: next, post: null };
  if (action === 'skip') { row.status = 'skipped'; return { states: next, post: null }; }
  if (action === 'edit') { row.status = 'editing'; return { states: next, post: null }; }
  if (action === 'approve') {
    if (row.status === 'approved' || row.status === 'skipped') return { states: next, post: null };
    const text = String(row.text || '').trim();
    if (!text) return { states: next, post: null, error: 'Write a reply first.' };
    row.status = 'approved';
    return { states: next, post: text };
  }
  return { states: next, post: null };
}
