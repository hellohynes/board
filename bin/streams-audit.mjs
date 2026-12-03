#!/usr/bin/env node
// Audit: does every active or blocked stream file carry the fields the Streams view needs?
// Fails (exit 1) when a Dialpad stream (name not starting with "ada-") is missing Next, Now or Queue, has a next over 140 characters,
// has a Queue with no items and no reason line, or was updated over 14 days ago. Ada streams are listed but never enforced.
// BOARD_STREAMS overrides the folder (default ~/notes/memory/streams). Read-only.
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadStreamFiles, NEXT_MAX } from '../lib/streams.mjs';

const dir = resolve(process.env.BOARD_STREAMS || join(homedir(), 'notes', 'memory', 'streams'));
const STALE_FAIL = 14;
const { streams, errors } = loadStreamFiles(dir);

function check(s) {
  const problems = [];
  if (s.missing.length) problems.push('missing ' + s.missing.join(', '));
  if (s.nextTooLong) problems.push(`next is ${s.next.length} chars (max ${NEXT_MAX})`);
  if (s.migrated && !s.queue.length && !s.queueNote) problems.push('empty Queue');
  if (s.staleDays === null) problems.push('no date');
  else if (s.staleDays > STALE_FAIL) problems.push(`updated ${s.staleDays} days ago`);
  return problems;
}
const line = (s, problems) => `${problems.length ? 'FAIL' : 'ok  '}  ${s.name}${problems.length ? ': ' + problems.join('; ') : ''}${!problems.length && s.staleDays !== null ? ` (updated ${s.staleDays}d ago)` : ''}`;

const live = streams.filter(s => s.status === 'active' || s.status === 'blocked');
const rows = live.map(s => ({ s, problems: check(s) }));
const dialpad = rows.filter(r => !r.s.name.startsWith('ada-')), ada = rows.filter(r => r.s.name.startsWith('ada-'));

console.log(`Streams in ${dir}`);
for (const e of errors) console.log(`warning: ${e}`);
console.log('\nDialpad (enforced)');
for (const r of dialpad) console.log(line(r.s, r.problems));
console.log('\nAda (not enforced)');
for (const r of ada) console.log(line(r.s, r.problems));
const passing = dialpad.filter(r => !r.problems.length).length;
console.log(`\n${passing} of ${dialpad.length} Dialpad streams pass`);
process.exit(passing === dialpad.length ? 0 : 1);
