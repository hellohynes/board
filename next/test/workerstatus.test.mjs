import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { createSSRApp, h } from 'vue';
import { renderToString } from 'vue/server-renderer';
import { workerStrip } from '../src/lib/workerstatus.js';

// The real component, compiled by the page's own Vite config and rendered on the server: no browser, no window.
const vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'silent', optimizeDeps: { noDiscovery: true, include: [] } });
after(() => vite.close());
const { default: WorkerStrip } = await vite.ssrLoadModule('/src/components/drawer/WorkerStrip.vue');
const html = (entry, now) => renderToString(createSSRApp({ render: () => h(WorkerStrip, { entry, now }) }));

const NOW = Date.parse('2026-12-17T12:30:00.000Z');
const min = m => new Date(NOW - m * 60000).toISOString();
// What the server sends for one card (lib/workerstatus.mjs workerStatusByCard): a working agent, a stale one, a finished one, and the card's newest event.
const entry = {
  agents: [
    { name: 'strip-worker', state: 'working', since: min(12), lastSeenAt: min(1), note: 'writing the page tests' },
    { name: 'old-worker', state: 'working', since: min(90), lastSeenAt: min(14), note: 'running the build' },
    { name: 'done-worker', state: 'done', since: min(300), lastSeenAt: min(300), note: null },
  ],
  lastEvent: { kind: 'note', facts: 'Merged main into the branch', at: min(3) },
};

test('a working agent shows its name, a text state, how long and its note; a quiet one shows as stale; a finished one never does', () => {
  const s = workerStrip(entry, NOW);
  const [w, old, done] = s.rows;
  assert.deepEqual([w.name, w.state, w.label, w.since, w.quiet, w.note], ['strip-worker', 'working', 'Working', '12 min', '', 'writing the page tests']);
  assert.deepEqual([old.state, old.label, old.stale, old.since, old.quiet], ['stale', 'Stale', true, '', 'no update for 14 min']);
  assert.deepEqual([done.state, done.stale, done.quiet], ['done', false, '']);
  assert.deepEqual(s.lastEvent, { kind: 'note', line: 'Merged main into the branch', at: min(3) });
});

test('the strip component renders the rows and the newest event, with the state as text', async () => {
  const out = await html(entry, NOW);
  assert.match(out, /data-worker="strip-worker"[^>]*>[\s\S]*?strip-worker[\s\S]*?Working[\s\S]*?since 12 min[\s\S]*?writing the page tests/);
  assert.match(out, /data-worker="old-worker"[^>]*>[\s\S]*?Stale[\s\S]*?no update for 14 min/);
  assert.match(out, /worker-strip__row--stale/);
  assert.match(out, /data-worker-event[^>]*>[\s\S]*?note[\s\S]*?Merged main into the branch/);
});

test('a card with no linked agent draws nothing: no empty box', async () => {
  assert.equal(workerStrip(undefined, NOW), null);
  assert.equal(workerStrip({ agents: [], lastEvent: { kind: 'note', facts: 'x', at: min(1) } }, NOW), null);
  for (const e of [undefined, { agents: [], lastEvent: null }]) assert.doesNotMatch(await html(e, NOW), /worker-strip/);
});
