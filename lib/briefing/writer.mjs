// The summary writer: decides WHEN the Now panel's headline and summary are written, and runs the model path the card scribe uses (lib/model.mjs).
// One run per input hash: a hash that has a stored note is never written again, a hash that is already running or queued is not started
// twice, and a failed hash is not retried by a poll. A change of facts waits `debounceMs` (60 s) so a burst of board events is one run.
// The panel is never blank: while nothing is written, or when a run fails, it shows the template headline (lib/briefing/headline.mjs).
import { noteFor, latestNote, putNote, anyNote } from './notes.mjs';
import { promptFor, parseAnswer, validateAnswer, NoteRejected, SYSTEM } from './summary.mjs';

const HOUR = 3600e3;
const SHOWN_FOR = 12 * HOUR; // an older note is not shown: the panel falls back to the template

export function createSummaryWriter({
  db, getInput, config, callModel, killSwitch = () => false, cardExists = () => true, cardTitle = () => '', now = () => Date.now(),
  debounceMs = 60e3, maxWaitMs = 180e3, retryFailedMs = 15 * 60e3, maxPerHour = 12, log = () => {}, onChange = () => {},
  setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let timer = null, queued = null, firstAt = 0, running = null, again = false, failed = null, calls = [], stopped = false;

  const stored = hash => !!(noteFor(db, 'summary', hash) && noteFor(db, 'headline', hash));
  const clear = () => { if (timer) { clearTimer(timer); timer = null; } queued = null; firstAt = 0; };

  async function attempt(input, feedback) {
    const cfg = { ...config(), system: SYSTEM };
    const m = await callModel(cfg, promptFor(input, feedback));
    return { model: cfg.model, ...validateAnswer(parseAnswer(m.text), input, { cardExists }) };
  }

  async function run() {
    timer = null;
    if (stopped) return;
    const input = getInput();
    queued = null; firstAt = 0;
    if (!input || stored(input.hash) || running) { if (running) again = true; return; }
    if (killSwitch()) { log('summary: scribe.off present: not calling any model'); return; }
    const t = now();
    calls = calls.filter(c => t - c < HOUR);
    if (calls.length >= maxPerHour) { failed = { hash: input.hash, at: t, reason: 'the hourly limit for written summaries was reached' }; onChange(); return; }
    running = { hash: input.hash };
    onChange(); // the page learns that a run started: `writing`
    try {
      let result = null, reason = '';
      for (let n = 1; n <= 2 && !result; n++) {
        calls.push(now());
        try { result = await attempt(input, reason); } catch (e) {
          reason = e instanceof NoteRejected ? e.reason : String(e && e.message || e).slice(0, 200);
          log(`summary: attempt ${n} failed: ${reason}`);
          if (!(e instanceof NoteRejected)) break; // the model could not be reached: asking again at once will not help
        }
      }
      if (!result) { failed = { hash: input.hash, at: now(), reason }; return; }
      const at = new Date(now());
      const cites = [...new Set(result.summary.flatMap(s => s.cites))];
      putNote(db, { kind: 'headline', inputHash: input.hash, body: result.headlines, cites: [], model: result.model, now: at });
      putNote(db, { kind: 'summary', inputHash: input.hash, body: result.summary, cites, model: result.model, now: at });
      failed = null;
      log(`summary: written for ${input.hash} (${result.headlines.length} headlines${result.dropped ? `, ${result.dropped} cites dropped` : ''})`);
    } finally {
      running = null;
      onChange();
      if (again) { again = false; request('again'); }
    }
  }

  // Called when the panel opens and when the board changes while it is open. Cheap: it reads the facts and compares a hash.
  function request(reason = 'open', { force = false } = {}) {
    if (stopped) return { action: 'stopped' };
    if (force) failed = null; // the retry button: one more run for a hash that failed
    const input = getInput();
    if (!input) return { action: 'none' };
    const h = input.hash;
    if (stored(h)) { if (queued && queued !== h) clear(); return { action: 'stored' }; }
    if (running) { if (running.hash === h) return { action: 'running' }; again = true; return { action: 'running-other' }; }
    if (failed && failed.hash === h && now() - failed.at < retryFailedMs) return { action: 'failed' };
    if (queued === h && timer) return { action: 'queued' };
    const t = now();
    if (!firstAt) firstAt = t;
    // nothing was ever written: do not make the first open wait a minute
    const wait = anyNote(db) ? Math.max(0, Math.min(debounceMs, firstAt + maxWaitMs - t)) : 0;
    if (timer) clearTimer(timer);
    queued = h;
    timer = setTimer(() => { run().catch(e => log('summary: run failed:', e.message)); }, wait);
    if (timer && timer.unref) timer.unref();
    onChange();
    return { action: 'queued', wait, reason };
  }

  // What GET /api/briefing sends. `written` is the newest stored note (shown while a newer one is written), `current` says it matches the facts now.
  function view(currentHash) {
    const writing = running ? [{ kind: 'summary', state: 'running' }] : queued ? [{ kind: 'summary', state: 'queued' }] : [];
    let written = null;
    const s = latestNote(db, 'summary');
    if (s && now() - Date.parse(s.createdAt) < SHOWN_FOR) {
      const h = noteFor(db, 'headline', s.inputHash);
      if (h && h.body.length) {
        const pick = h.body[(parseInt(s.inputHash.slice(0, 4), 16) || 0) % h.body.length];
        written = {
          hash: s.inputHash, current: s.inputHash === currentHash, createdAt: s.createdAt, model: s.model,
          headline: pick.map(x => x.t).join(''), summary: s.body, cards: Object.fromEntries(s.cites.map(id => [id, cardTitle(id)])),
        };
      }
    }
    const shownFailure = failed && failed.hash === currentHash ? { hash: failed.hash, at: new Date(failed.at).toISOString(), reason: failed.reason } : null; // new facts: the old failure is not shown
    return { written, writing, failed: shownFailure };
  }

  return { request, view, stop() { stopped = true; clear(); }, state: () => ({ queued, running: running && running.hash, failed }) };
}
