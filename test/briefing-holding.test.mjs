import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseReturnsWhen, routeInput, readHolding, addHolding, markDone, holdingStatus, whenLabel } from '../lib/briefing/holding.mjs';
import { buildTopicMap } from '../lib/briefing/topicmap.mjs';
import { fixtureState, NOW } from './briefing-helpers.mjs';

const map = buildTopicMap(fixtureState(), { now: NOW });
// NOW is Wednesday 2026-12-09 in New York.

test('"when I meet <person>" becomes a meeting trigger, widened to a known full name', () => {
  assert.deepEqual(parseReturnsWhen('ask about the layout when I meet Ana', map, NOW), { type: 'meeting', person: 'Ana' });
  assert.deepEqual(parseReturnsWhen('raise pricing when I meet Ana', map, NOW, { people: ['Ana Lee', 'Raj Rao'] }), { type: 'meeting', person: 'Ana Lee' });
  assert.deepEqual(parseReturnsWhen('when I talk to Raj Rao, bring up the doc', map, NOW), { type: 'meeting', person: 'Raj Rao' });
});

test('a day or a date becomes a date trigger in the user time zone', () => {
  const d = text => parseReturnsWhen(text, map, NOW);
  assert.deepEqual(d('check the notes on Friday'), { type: 'date', date: '2026-12-11' });
  assert.deepEqual(d('on Wednesday do it'), { type: 'date', date: '2026-12-09' }, 'on <today> is today');
  assert.deepEqual(d('next Wednesday do it'), { type: 'date', date: '2026-12-16' }, 'next <today> is a week out');
  assert.deepEqual(d('tomorrow call back'), { type: 'date', date: '2026-12-10' });
  assert.deepEqual(d('look again 2026-12-20'), { type: 'date', date: '2026-12-20' });
  assert.deepEqual(d('revisit on Dec 12'), { type: 'date', date: '2026-12-12' });
  assert.deepEqual(d('revisit on Jan 5'), { type: 'date', date: '2027-01-05' }, 'a date already past means next year');
  assert.deepEqual(d('Friday would be nice'), { type: 'none' }, 'a bare weekday with no "on" or "next" is not a date');
});

test('"after <effort> <event>" becomes an effort trigger only when both the effort and the event are known', () => {
  assert.deepEqual(parseReturnsWhen('rethink sorting after config agent decisions are answered', map, NOW), { type: 'effort', effortId: 'ada-config-agent', event: 'decisions answered' });
  assert.deepEqual(parseReturnsWhen('ship notes after the notification kit is merged', map, NOW), { type: 'effort', effortId: 'notification-kit', event: 'merged' });
  assert.deepEqual(parseReturnsWhen('after lunch things are quiet', map, NOW), { type: 'none' });
  assert.deepEqual(parseReturnsWhen('after the config agent has a good day', map, NOW), { type: 'none' }, 'an event it cannot check is not guessed');
  assert.deepEqual(parseReturnsWhen('just a thought', map, NOW), { type: 'none' });
});

test('a note goes to Holding when it says when or reads as a reminder, to the effort when it only names one, else to Holding', () => {
  assert.equal(routeInput('the config agent grouping should default to topic', map, NOW).target, 'effort');
  assert.equal(routeInput('the config agent grouping should default to topic', map, NOW).topic.id, 'ada-config-agent');
  assert.equal(routeInput('ask Ana about config agent when I meet Ana', map, NOW).target, 'holding');
  assert.equal(routeInput('remind me about the config agent layout', map, NOW).target, 'holding');
  assert.equal(routeInput('review the config agent plan on Friday', map, NOW).target, 'holding');
  const loose = routeInput('buy a new keyboard', map, NOW);
  assert.equal(loose.target, 'holding'); assert.deepEqual(loose.returnsWhen, { type: 'none' });
});

test('the store: a missing file is empty, writes are atomic and leave no temp file, done is kept, a broken file is reported and never overwritten', () => {
  const dir = mkdtempSync(join(tmpdir(), 'brief-hold-')), file = join(dir, 'sub', 'holding.json');
  assert.deepEqual(readHolding(file), { items: [], error: null });
  const a = addHolding(file, { text: 'ask Ana', returnsWhen: { type: 'meeting', person: 'Ana Lee' } }, NOW);
  const b = addHolding(file, { text: 'second', returnsWhen: { type: 'none' } }, NOW);
  assert.equal(a.item.id, `h_${NOW.getTime()}`); assert.equal(b.item.id, `h_${NOW.getTime()}_2`, 'two notes in one millisecond stay distinct');
  assert.equal(a.item.status, 'holding'); assert.equal(a.item.doneAt, null); assert.equal(a.item.createdAt, NOW.toISOString());
  assert.deepEqual(readdirSync(join(dir, 'sub')), ['holding.json']);
  const done = markDone(file, a.item.id, NOW);
  assert.equal(done.item.status, 'done'); assert.equal(done.item.doneAt, NOW.toISOString());
  assert.deepEqual(readHolding(file).items.map(x => x.status), ['done', 'holding']);
  assert.equal(markDone(file, 'h_nope', NOW).notFound, true);
  writeFileSync(file, '{ not json');
  assert.match(readHolding(file).error, /cannot be read/);
  assert.ok(addHolding(file, { text: 'x' }, NOW).error, 'a broken file is not overwritten');
  assert.equal(readFileSync(file, 'utf8'), '{ not json');
});

test('an item is due when the date arrived, a meeting with that person is coming, or the effort event happened', () => {
  const at = (rw, extra = {}) => holdingStatus({ id: 'h', text: 't', status: 'holding', createdAt: '2026-12-01T00:00:00Z', returnsWhen: rw }, { now: NOW, ...extra });
  assert.equal(at({ type: 'date', date: '2026-12-09' }).status, 'due');
  assert.equal(at({ type: 'date', date: '2026-12-08' }).status, 'due');
  assert.equal(at({ type: 'date', date: '2026-12-10' }).status, 'holding');
  assert.equal(at({ type: 'meeting', person: 'Ana' }, { meetings: [{ attendees: ['Ana Lee'] }] }).status, 'due');
  assert.equal(at({ type: 'meeting', person: 'Ana Lee' }, { meetings: [{ attendees: ['Raj Rao'] }] }).status, 'holding');
  assert.equal(at({ type: 'effort', effortId: 'e', event: 'merged' }, { effortEvent: () => true }).status, 'due');
  assert.equal(at({ type: 'none' }).status, 'holding');
  assert.equal(holdingStatus({ status: 'done', returnsWhen: { type: 'none' } }, { now: NOW }).status, 'done');
  assert.equal(whenLabel({ type: 'effort', effortId: 'ada-config-agent', event: 'decisions answered' }, map), 'after config agent decisions answered');
});
