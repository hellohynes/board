import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DONE_ARCHIVE_OPTIONS, doneArchiveOf, saveRuleSettings } from '../src/lib/rulesettings.js';

test('the Done auto-archive control offers the five choices the server accepts and defaults to 24 hours', () => {
  assert.deepEqual(DONE_ARCHIVE_OPTIONS.map(o => o.label), ['Never', 'Immediately', 'After 1 hour', 'After 24 hours', 'After 7 days']);
  assert.equal(doneArchiveOf({}), '24h');
  assert.equal(doneArchiveOf({ doneArchive: '7d' }), '7d');
  assert.equal(doneArchiveOf({ doneArchive: 'whenever' }), '24h', 'a value the page does not know is not shown as a choice');
});

test('choosing a value writes doneArchive to /api/rules/settings with the board header, and a refusal comes back as text', async () => {
  const calls = [];
  const ok = async (url, init) => { calls.push([url, init]); return { ok: true, json: async () => ({ ok: true, settings: { doneArchive: '1h' } }) }; };
  assert.deepEqual(await saveRuleSettings({ doneArchive: '1h' }, { 'x-board-request': '1' }, ok), { settings: { doneArchive: '1h' } });
  assert.equal(calls[0][0], '/api/rules/settings');
  assert.equal(calls[0][1].method, 'POST');
  assert.equal(calls[0][1].headers['x-board-request'], '1');
  assert.deepEqual(JSON.parse(calls[0][1].body), { doneArchive: '1h' });
  const refused = async () => ({ ok: false, json: async () => ({ ok: false, error: 'doneArchive must be one of never' }) });
  assert.deepEqual(await saveRuleSettings({ doneArchive: 'x' }, {}, refused), { error: 'doneArchive must be one of never' });
  const down = async () => { throw new Error('offline'); };
  assert.equal((await saveRuleSettings({ doneArchive: 'x' }, {}, down)).error, 'The board server is not reachable.');
});
