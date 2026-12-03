import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateEvent, makeEvent, appendEvent, readEvents } from '../lib/events.mjs';

const ok = (over = {}) => makeEvent('studio-round', 'done', 'PR merged; only the Jira comment is left.', { jira: 'DDT-2613', pr: 'dialpad/design#454', terminal: 't168', stream: 'studio-platform-and-templates' }, new Date('2026-11-16T12:00:00Z'));

test('a good event validates; bad card ids, kinds, refs, empty or long or multi-line facts do not', () => {
  assert.deepEqual(validateEvent(ok()), []);
  const bad = [{ card: 'Has Caps' }, { card: '' }, { kind: 'rumor' }, { facts: '' }, { facts: 'x'.repeat(601) }, { facts: 'two\nlines' }, { refs: { pr: 'design#454' } }, { refs: { jira: 'ddt-1' } }, { refs: { terminal: 'terminal-1' } }, { refs: { other: 'x' } }, { at: 'yesterday' }];
  for (const b of bad) assert.ok(validateEvent({ ...ok(), ...b }).length, JSON.stringify(b));
});
test('an event that carries a credential is refused', () => {
  assert.match(validateEvent({ ...ok(), facts: 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789 leaked' })[0], /credential/);
});
test('appendEvent writes one line per event, fixes a missing final newline, and writes nothing when invalid', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'board-ev-')), 'events.jsonl');
  assert.ok(appendEvent(f, ok()).event); assert.ok(appendEvent(f, { ...ok(), facts: 'second' }).event);
  writeFileSync(f, readFileSync(f, 'utf8').trimEnd()); // someone saved it without the final newline
  assert.ok(appendEvent(f, { ...ok(), facts: 'third' }).event);
  const lines = readFileSync(f, 'utf8').split('\n').filter(Boolean); assert.equal(lines.length, 3); lines.forEach(l => JSON.parse(l));
  assert.match(appendEvent(f, { ...ok(), kind: 'x' }).error, /kind/); assert.equal(readFileSync(f, 'utf8').split('\n').filter(Boolean).length, 3);
});
test('readEvents skips bad lines, reports them, keeps the rest', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'board-ev-')), 'events.jsonl');
  writeFileSync(f, [JSON.stringify(ok()), '{ nope', JSON.stringify({ ...ok(), kind: 'zzz' }), '', JSON.stringify({ ...ok(), facts: 'later' })].join('\n') + '\n');
  const r = readEvents(f); assert.equal(r.events.length, 2); assert.equal(r.errors.length, 2); assert.match(r.errors[0], /line 2 is not valid JSON/);
  assert.deepEqual(readEvents(join(tmpdir(), 'no-such-events.jsonl')), { events: [], errors: [] });
});
