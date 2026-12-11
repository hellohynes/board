import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseFrontmatter, parseStreamFile, loadStreamFiles, mergeStreams } from '../lib/streams.mjs';

const file = (over = {}, body = '\n## Where it stands\n\n- First line here.\n- second\n\n## Ticket order\n\n1. DDT-1 - Done, first.\n') => {
  const m = { name: 'callout', description: 'Shared things.', type: 'stream', project: 'design', date: '2026-11-16', status: 'active', next: '"Do the \\"thing\\": now"', ...over };
  return '---\n' + Object.entries(m).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join('\n') + '\n---\n' + body;
};

test('frontmatter: plain, double-quoted (with escapes) and single-quoted values', () => {
  const r = parseFrontmatter("---\na: plain text: with colon\nb: \"say \\\"hi\\\"\"\nc: 'it''s'\n---\nbody");
  assert.deepEqual(r.meta, { a: 'plain text: with colon', b: 'say "hi"', c: "it's" }); assert.equal(r.body, 'body');
  assert.equal(parseFrontmatter('no frontmatter'), null);
  assert.match(parseFrontmatter('---\nnot a pair\n---\n').error, /cannot read frontmatter/);
});

test('a stream file gives name, status, next and the first lines of two sections', () => {
  const { stream } = parseStreamFile(file(), 'callout.md');
  assert.deepEqual({ ...stream }, { name: 'callout', description: 'Shared things.', project: 'design', date: '2026-11-16', status: 'active', next: 'Do the "thing": now', stand: '- First line here.', done: [], tickets: '1. DDT-1 - Done, first.',
    now: [], queue: [], queueNote: '', waiting: [], migrated: false, missing: ['Now', 'Queue'], nextTooLong: false });
  assert.equal(parseStreamFile(file({ type: 'note' })).skip, 'not a stream');
  assert.match(parseStreamFile(file({ status: 'sleeping' }), 'x.md').error, /status must be/);
  assert.match(parseStreamFile(file({ name: null }), 'x.md').error, /no name/);
  assert.equal(parseStreamFile(file({}, 'no sections')).stream.stand, '');
});

test('loading a folder: bad files are reported, good ones kept, staleness counted in days', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-streams-'));
  writeFileSync(join(dir, 'a.md'), file({ name: 'a', date: '2026-11-03' })); writeFileSync(join(dir, 'b.md'), file({ name: 'b', status: 'paused' })); writeFileSync(join(dir, 'bad.md'), '---\n???\n---\n'); writeFileSync(join(dir, 'notes.txt'), 'x');
  const r = loadStreamFiles(dir, Date.parse('2026-11-16T12:00:00Z'));
  assert.deepEqual(r.streams.map(s => [s.name, s.status, s.staleDays]), [['a', 'active', 13], ['b', 'paused', 0]]); assert.equal(r.errors.length, 1);
  assert.equal(loadStreamFiles(join(dir, 'nope')).errors.length, 1);
});

test('merge: board.json keeps the lead for a matching stream (id, slug or unique prefix); unmatched files have no lead; board-only streams stay', () => {
  const files = [{ name: 'callout', status: 'active' }, { name: 'dialtone-lint-burndown', status: 'active' }, { name: 'studio-platform-and-templates', status: 'active' }, { name: 'beacon-live-data', status: 'paused', project: 'design' }, { name: 'ryte', status: 'paused', project: 'ryte' }];
  const board = [{ id: 'callout', group: 'Dialpad', name: 'Callout', lead: { name: 'L', terminal: 't1' } }, { id: 'lint', slug: 'dialtone-lint-burndown', group: 'Dialpad', name: 'Lint', lead: { name: 'L2' } }, { id: 'studio', group: 'Dialpad', name: 'Studio' }, { id: 'old', group: 'Dialpad', name: 'Old' }];
  const m = Object.fromEntries(mergeStreams(board, files).map(s => [s.id, s]));
  assert.equal(m.callout.lead.terminal, 't1'); assert.equal(m.lint.slug, 'dialtone-lint-burndown'); assert.equal(m.lint.name, 'Lint'); assert.equal(m.studio.slug, 'studio-platform-and-templates');
  assert.equal(m['beacon-live-data'].lead, undefined); assert.equal(m['beacon-live-data'].name, 'Beacon live data'); assert.equal(m.ryte.group, 'Personal');
  assert.equal(m.old.noFile, true); assert.equal(Object.keys(m).length, 6);
});

const MIGRATED = `
## where it stands

- Stand.

## NOW

- t1pt (lead-data-model): building Round 5-2
- t1pu: reviewing

## Queue

- DDT-2666 | Round 5-2 texts half | feature | Francis review
- no ticket | Clean up fixtures | chore | nothing
- Waiting for the user to pick the next effort

## Waiting on

- User: merge #1733 after Francis re-reviews.
- Francis: review.

## Ticket order

1. DDT-1 - first.
`;

test('a migrated file: Now, Queue (pipe lines and the reason line), Waiting on; headings are case-insensitive and stop at the next heading', () => {
  const s = parseStreamFile(file({ next: 'User: merge #1733.' }, MIGRATED)).stream;
  assert.deepEqual(s.now, ['t1pt (lead-data-model): building Round 5-2', 't1pu: reviewing']);
  assert.deepEqual(s.queue, [{ key: 'DDT-2666', title: 'Round 5-2 texts half', kind: 'feature', needs: 'Francis review' }, { key: '', title: 'Clean up fixtures', kind: 'chore', needs: 'nothing' }]);
  assert.equal(s.queueNote, 'Waiting for the user to pick the next effort');
  assert.deepEqual(s.waiting, ['User: merge #1733 after Francis re-reviews.', 'Francis: review.']);
  assert.equal(s.migrated, true); assert.deepEqual(s.missing, []); assert.equal(s.nextTooLong, false);
  assert.equal(s.tickets, '1. DDT-1 - first.', 'a section after Waiting on is still found');
});

test('an unmigrated file keeps today\'s fields and reports what it lacks; an empty next counts as missing; a next over 140 characters is flagged', () => {
  const s = parseStreamFile(file({ next: 'x'.repeat(141) })).stream;
  assert.equal(s.migrated, false); assert.deepEqual(s.missing, ['Now', 'Queue']); assert.equal(s.nextTooLong, true); assert.equal(s.stand, '- First line here.');
  assert.equal(parseStreamFile(file({ next: 'x'.repeat(140) })).stream.nextTooLong, false);
  const partial = parseStreamFile(file({ next: null }, '\n## Now\n\nNothing running (checked 2026-12-01).\n')).stream;
  assert.deepEqual(partial.missing, ['Next', 'Queue']); assert.equal(partial.migrated, false); assert.deepEqual(partial.now, ['Nothing running (checked 2026-12-01).']);
});

test('a queue that is a single reason line has no items; mergeStreams passes the new fields through', () => {
  const f = parseStreamFile(file({}, '\n## Now\n\n- Nothing running.\n\n## Queue\n\n- Stream complete\n')).stream;
  assert.deepEqual(f.queue, []); assert.equal(f.queueNote, 'Stream complete'); assert.equal(f.migrated, true);
  const m = mergeStreams([], [{ ...f, name: 'callout' }])[0];
  for (const k of ['now', 'queue', 'queueNote', 'waiting', 'migrated', 'missing', 'nextTooLong']) assert.deepEqual(m[k], f[k], k);
});

test('streams-audit: exit 1 when a Dialpad stream fails, Ada streams are listed but not enforced, exit 0 when every Dialpad stream passes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-audit-')), today = new Date().toISOString().slice(0, 10), old = new Date(Date.now() - 20 * 864e5).toISOString().slice(0, 10);
  const good = n => file({ name: n, date: today, next: 'User: merge it.' }, MIGRATED);
  writeFileSync(join(dir, 'good.md'), good('good')); writeFileSync(join(dir, 'ada-old.md'), file({ name: 'ada-old', date: old }));
  writeFileSync(join(dir, 'paused-old.md'), file({ name: 'paused-old', status: 'paused', date: old }));
  const run = () => spawnSync(process.execPath, [new URL('../bin/streams-audit.mjs', import.meta.url).pathname], { env: { ...process.env, BOARD_STREAMS: dir }, encoding: 'utf8' });
  let r = run();
  assert.equal(r.status, 0, r.stdout); assert.match(r.stdout, /1 of 1 Dialpad streams pass/); assert.match(r.stdout, /Ada \(not enforced\)\nFAIL  ada-old: missing Now, Queue/); assert.doesNotMatch(r.stdout, /paused-old/);
  writeFileSync(join(dir, 'stale.md'), good('stale').replace(`date: ${today}`, `date: ${old}`)); writeFileSync(join(dir, 'empty.md'), good('empty').replace(/- DDT-2666[\s\S]*?next effort\n/, ''));
  writeFileSync(join(dir, 'long.md'), good('long').replace('User: merge it.', 'x'.repeat(141)));
  r = run();
  assert.equal(r.status, 1); assert.match(r.stdout, /1 of 4 Dialpad streams pass/);
  assert.match(r.stdout, /FAIL  stale: updated (19|20) days ago/); assert.match(r.stdout, /FAIL  empty: empty Queue/); assert.match(r.stdout, /FAIL  long: next is 141 chars/);
});
