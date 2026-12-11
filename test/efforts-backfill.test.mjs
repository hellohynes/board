import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { applyBackfill, planBackfill, renderApplied, renderReport } from '../lib/effortbackfill.mjs';

// Streams: board, tooltip, lint, ada-config-agent, ask-ada-surface and skills. Cards:
//   a  names tooltip by its column           b  names `other` and shares a PR with a: suggestion only
//   c  nothing                               d  archived
//   e  names lint, but a ticket says tooltip: conflict
//   f  stream field in its card file         g  every PR merged, no stream: likely done
//   ask  a decision card in ada-config-agent whose folder is ask-ada-surface-proposal: moved
//   dec-r2  an older round of a decision effort: folded, never listed
function store(file = ':memory:') {
  const db = openDb(file);
  for (const [id, name] of [['board', 'Board'], ['tooltip', 'Tooltip'], ['lint', 'Lint'], ['ada-config-agent', 'Config agent'], ['ask-ada-surface', 'Ask Ada surface'], ['skills', 'Skills']]) {
    db.prepare("INSERT INTO streams (id, name, status, description) VALUES (?, ?, 'active', ?)").run(id, name, id === 'tooltip' ? 'ticket DLT-4053' : '');
  }
  const t = db.prepare('INSERT INTO tasks (id, stream_id, stage_id, title, ref, source, updated_at, archived_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  t.run('a', 'tooltip', 'building', 'Tooltip card', null, 'scribe', '2026-12-10T10:00:00.000Z', null, '{}');
  t.run('b', null, 'review', 'A PR card', null, 'scribe', '2026-12-10T11:00:00.000Z', null, JSON.stringify({ stream: 'other' }));
  t.run('c', null, 'waiting', 'Nobody knows | where', null, 'card-file', '2026-12-10T12:00:00.000Z', null, '{}');
  t.run('d', null, 'done', 'Old and archived', null, 'scribe', '2026-11-01T12:00:00.000Z', '2026-11-02T00:00:00.000Z', '{}');
  t.run('e', 'lint', 'building', 'Lint card with a tooltip ticket', 'DLT-4053', 'scribe', '2026-12-10T13:00:00.000Z', null, '{}');
  t.run('f', null, 'building', 'Field card', null, 'scribe', '2026-12-10T14:00:00.000Z', null, JSON.stringify({ stream: 'lint' }));
  t.run('g', null, 'review', 'Finished PR card', null, 'card-file', '2026-12-10T15:00:00.000Z', null, '{}');
  t.run('decision:2026-12-03/ask-ada-surface-proposal', 'ada-config-agent', 'waiting', 'Ask Ada surface', null, 'decision', '2026-12-10T16:00:00.000Z', null, JSON.stringify({ stream: 'ada-config-agent' }));
  t.run('decision:2026-12-09/chat-r1', 'board', 'waiting', 'Chat', null, 'decision', '2026-12-09T10:00:00.000Z', null, '{}');
  t.run('decision:2026-12-10/chat-r2', 'board', 'waiting', 'Chat round 2', null, 'decision', '2026-12-10T10:00:00.000Z', null, '{}');
  const pr = db.prepare('INSERT INTO prs (task_id, repo, n, state) VALUES (?, ?, ?, ?)');
  pr.run('a', 'o/r', 5, 'open'); pr.run('b', 'o/r', 5, 'open'); pr.run('g', 'o/r', 9, 'merged');
  return db;
}
const when = new Date('2026-12-11T12:00:00.000Z');

test('the plan stores only cards whose own stream names an effort; a PR, ticket or folder fact is a suggestion and a disagreement is a conflict', () => {
  const db = store();
  const plan = planBackfill(db, { now: when });
  assert.deepEqual(plan.efforts.map(e => [e.id, e.stream_id]), [['ada-config-agent', 'ada-config-agent'], ['ask-ada-surface', 'ask-ada-surface'], ['board', 'board'], ['lint', 'lint'], ['skills', 'skills'], ['tooltip', 'tooltip']]);
  assert.deepEqual(plan.links.map(l => [l.taskId, l.effortId, l.method]).filter(l => !l[0].includes('chat')),
    [['a', 'tooltip', 'stream'], ['decision:2026-12-03/ask-ada-surface-proposal', 'ask-ada-surface', 'moved'], ['f', 'lint', 'stream-field']]);
  assert.equal(plan.links.every(l => l.taskId !== 'b'), true, "a card whose stream is other is never stored, even with a PR");
  assert.equal(plan.links.every(l => l.taskId !== 'e'), true, 'a conflict is never stored');
  assert.deepEqual(plan.groups.suggested.map(r => [r.cardId, r.suggestion.effortId]), [['b', 'tooltip']]);
  assert.deepEqual(plan.groups.done.map(r => [r.cardId, r.finished]), [['g', 'finished: every linked PR is merged']]);
  assert.deepEqual(plan.groups.other.map(r => r.cardId).sort(), ['c', 'e']);
  assert.deepEqual(plan.conflicts.map(r => [r.cardId, r.conflict.stream.effortId, r.conflict.fact.effortId]), [['e', 'lint', 'tooltip']]);
  assert.equal(plan.hidden.archived, 1);
  const text = renderReport(plan);
  assert.match(text, /\| c \| Nobody knows \\\| where \| Waiting on you \|/, 'a pipe in a title cannot break the table');
  assert.match(text, /\| e \| Lint card with a tooltip ticket \| lint \(stream\) \| tooltip \|/);
  db.close();
});

test('an older round and a round id are never an effort or an Unassigned entry', () => {
  const db = store();
  db.prepare("UPDATE tasks SET stream_id = NULL WHERE id LIKE '%chat-r%'").run();
  const plan = planBackfill(db, { now: when });
  const all = [...plan.groups.suggested, ...plan.groups.done, ...plan.groups.other].map(r => r.cardId);
  assert.equal(all.includes('decision:2026-12-09/chat-r1'), false, 'the folded older round is not listed');
  assert.ok(all.includes('decision:2026-12-10/chat-r2'), 'the newest round stands for the effort');
  assert.equal(plan.hidden.folded, 1);
  assert.equal(plan.efforts.some(e => /-(r|round)\d+$/.test(e.id)), false);
  db.close();
});

test('a dry plan writes nothing', () => {
  const db = store();
  planBackfill(db, { now: when });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM efforts').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tasks WHERE effort_id IS NOT NULL').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM effort_aliases').get().n, 0);
  db.close();
});

test('apply stores the own-stream links, fills the empty stream column, moves the named card, and a second apply changes nothing', () => {
  const db = store();
  const first = applyBackfill(db, planBackfill(db, { now: when }), { now: when });
  assert.deepEqual(first, { efforts: 6, tracker: 10, aliases: 0, linked: 5, byMethod: { stream: 3, 'stream-field': 1, moved: 1 } });
  const linked = db.prepare('SELECT id, effort_id, stream_id FROM tasks WHERE effort_id IS NOT NULL ORDER BY id').all().map(r => [r.id, r.effort_id, r.stream_id]);
  assert.deepEqual(linked, [
    ['a', 'tooltip', 'tooltip'], ['decision:2026-12-03/ask-ada-surface-proposal', 'ask-ada-surface', 'ask-ada-surface'], ['decision:2026-12-09/chat-r1', 'board', 'board'],
    ['decision:2026-12-10/chat-r2', 'board', 'board'], ['f', 'lint', 'lint']], 'the column is now the source: f had none, the moved card left ada-config-agent');
  assert.equal(db.prepare("SELECT effort_id FROM tasks WHERE id IN ('b', 'c', 'e', 'g') AND effort_id IS NOT NULL").all().length, 0, 'suggestions and conflicts store nothing');
  const subs = db.prepare("SELECT id, status, stream_id FROM efforts WHERE parent_id = 'board-rebuild' ORDER BY id").all();
  assert.equal(subs.length, 9);
  assert.deepEqual(subs.map(s => s.status).slice(0, 3), ['done', 'active', 'planned']);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM events WHERE source = 'efforts-backfill'").get().n, 3, 'one event per bulk change');

  const snap = () => JSON.stringify([db.prepare('SELECT * FROM efforts ORDER BY id').all(), db.prepare('SELECT id, effort_id, stream_id FROM tasks ORDER BY id').all(), db.prepare('SELECT COUNT(*) n FROM events').get()]);
  const before = snap();
  const again = applyBackfill(db, planBackfill(db, { now: new Date('2026-12-12T12:00:00.000Z') }), { now: new Date('2026-12-12T12:00:00.000Z') });
  assert.deepEqual(again, { efforts: 0, tracker: 0, aliases: 0, linked: 0, byMethod: { stream: 0, 'stream-field': 0, moved: 0 } });
  assert.equal(snap(), before, 'a second run changes nothing, not even the events');
  db.close();
});

test('apply never overwrites a link a person set, and never touches a tracker status that moved on', () => {
  const db = store();
  applyBackfill(db, planBackfill(db, { now: when }), { now: when });
  db.prepare("UPDATE tasks SET effort_id = 'lint' WHERE id = 'a'").run();
  db.prepare("UPDATE tasks SET effort_id = 'board' WHERE id = 'decision:2026-12-03/ask-ada-surface-proposal'").run();
  db.prepare("UPDATE efforts SET status = 'done' WHERE id = 'board-rebuild-2'").run();
  applyBackfill(db, planBackfill(db, { now: when }), { now: when });
  assert.equal(db.prepare("SELECT effort_id FROM tasks WHERE id = 'a'").get().effort_id, 'lint');
  assert.equal(db.prepare("SELECT effort_id FROM tasks WHERE id = 'decision:2026-12-03/ask-ada-surface-proposal'").get().effort_id, 'board', 'a person moved it back: the rule does not undo that');
  assert.equal(db.prepare("SELECT status FROM efforts WHERE id = 'board-rebuild-2'").get().status, 'done');
  db.close();
});

test('an alias pair: either id resolves to one effort, the alias is stored, and the canonical id may differ from the stream id', () => {
  const db = store();
  db.prepare("INSERT INTO streams (id, name, status) VALUES ('skills-and-plugins', 'Skills and plugins', 'active')").run();
  db.prepare("INSERT INTO tasks (id, stream_id, stage_id, title, source, updated_at, data) VALUES ('s1', 'skills-and-plugins', 'building', 'Skills card', 'scribe', '2026-12-10T10:00:00.000Z', '{}'), ('s2', NULL, 'building', 'Skills card 2', 'scribe', '2026-12-10T10:00:00.000Z', ?)")
    .run(JSON.stringify({ stream: 'skills' }));
  // canonical = skills-and-plugins: both streams exist, so the one effort is the canonical stream's, and skills is the alias
  const plan = planBackfill(db, { now: when, aliases: [['skills', 'skills-and-plugins']] });
  assert.equal(plan.efforts.some(e => e.id === 'skills'), false, 'the alias is not an effort');
  assert.deepEqual(plan.links.filter(l => ['s1', 's2'].includes(l.taskId)).map(l => [l.taskId, l.effortId]), [['s1', 'skills-and-plugins'], ['s2', 'skills-and-plugins']]);
  applyBackfill(db, plan, { now: when });
  assert.deepEqual(db.prepare('SELECT alias, effort_id FROM effort_aliases').all().map(r => [r.alias, r.effort_id]), [['skills', 'skills-and-plugins']]);
  // a later plan with no flags still reads the stored alias, and a conflicting alias is refused
  assert.deepEqual(planBackfill(db, { now: when }).links, []);
  assert.throws(() => planBackfill(db, { aliases: [['skills', 'lint']] }), /already an alias of "skills-and-plugins"/);
  assert.throws(() => planBackfill(db, { aliases: [['lint', 'skills-and-plugins']] }), /is an effort id/);
  assert.throws(() => planBackfill(db, { aliases: [['x', 'nowhere']] }), /not an effort/);
  db.close();
});

test('the alias runs the other way when only the old stream exists: the effort gets the canonical id and keeps the stream', () => {
  const db = store();
  const plan = planBackfill(db, { now: when, aliases: [['skills', 'skills-and-plugins']] });
  assert.deepEqual(plan.efforts.find(e => e.stream_id === 'skills'), { id: 'skills-and-plugins', stream_id: 'skills', title: 'Skills', status: null, created_at: when.toISOString(), source: 'backfill', parent_id: null });
  db.close();
});

test('apply prints what it did and what is left, including every conflict', () => {
  const db = store();
  const done = applyBackfill(db, planBackfill(db, { now: when }), { now: when });
  const text = renderApplied(done, planBackfill(db, { now: when }), { backup: '/x/board-1.db' });
  assert.match(text, /backup: \/x\/board-1\.db/);
  assert.match(text, /efforts created: 6/);
  assert.match(text, /cards linked: 5 \(stream 3, stream-field 1, moved 1\)/);
  assert.match(text, /left in Unassigned: 4 \(suggested 1, likely done 1, everything else 2\)/);
  assert.match(text, /conflicts \(two facts disagree\): 1\n  e: stream says lint; ticket DLT-4053 is named by this effort -> tooltip/);
  db.close();
});

const run = (args, env = {}) => spawnSync('node', ['bin/efforts-backfill.mjs', ...args], { encoding: 'utf8', env: { ...process.env, ...env } });

test('the command is a dry run by default: it reads the store, writes the report and leaves the store alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'backfill-')), file = join(dir, 'board.db'), out = join(dir, 'report.md');
  store(file).close();
  execFileSync('node', ['bin/efforts-backfill.mjs', '--db', file, '--out', out, '--alias', 'skills-and-plugins=skills'], { stdio: 'pipe' });
  assert.match(readFileSync(out, 'utf8'), /Unassigned: everything else/);
  assert.match(readFileSync(out, 'utf8'), /skills-and-plugins -> skills/);
  const db = openDb(file);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM efforts').get().n, 0);
  db.close();
});

test('--apply takes an online backup first, prints its path, then writes; a second run backs up again and changes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'backfill-')), file = join(dir, 'board.db');
  store(file).close();
  const r = run(['--apply', '--db', file, '--alias', 'skills-and-plugins=skills']);
  assert.equal(r.status, 0, r.stderr);
  const m = /^backup: (.+)$/m.exec(r.stdout);
  assert.ok(m, 'the path is printed');
  assert.match(m[1], /\/backups\/board-\d{8}T\d{9}Z\.db$/);
  assert.ok(m[1].startsWith(dir), 'by default the backup folder sits next to the store');
  const back = openDb(m[1]);
  assert.equal(back.prepare('SELECT COUNT(*) n FROM efforts').get().n, 0, 'the backup is the store as it was before the write');
  assert.equal(back.prepare('SELECT COUNT(*) n FROM tasks').get().n, 10);
  back.close();
  const after = openDb(file);
  assert.equal(after.prepare("SELECT effort_id FROM tasks WHERE id = 'a'").get().effort_id, 'tooltip');
  assert.equal(after.prepare('SELECT COUNT(*) n FROM effort_aliases').get().n, 1);
  const sum = JSON.stringify(after.prepare('SELECT id, effort_id FROM tasks ORDER BY id').all());
  after.close();
  assert.match(r.stdout, /cards linked: 5/);
  const again = run(['--apply', '--db', file, '--alias', 'skills-and-plugins=skills']);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /cards linked: 0/);
  const final = openDb(file);
  assert.equal(JSON.stringify(final.prepare('SELECT id, effort_id FROM tasks ORDER BY id').all()), sum);
  final.close();
});

test('--apply stops before any write when the backup cannot be made', () => {
  const dir = mkdtempSync(join(tmpdir(), 'backfill-')), file = join(dir, 'board.db'), blocker = join(dir, 'backups');
  store(file).close();
  writeFileSync(blocker, 'a file where the backup folder should be');
  const r = run(['--apply', '--db', file]);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /backup failed, nothing was written/);
  assert.doesNotMatch(r.stdout, /efforts created/);
  const db = openDb(file);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM efforts').get().n, 0, 'the store is untouched');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tasks WHERE effort_id IS NOT NULL').get().n, 0);
  db.close();
});

test('--alias with a bad pair is refused in the dry run and writes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'backfill-')), file = join(dir, 'board.db');
  store(file).close();
  const r = run(['--db', file, '--out', join(dir, 'r.md'), '--alias', 'zzz=nowhere']);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /not an effort/);
  assert.equal(existsSync(join(dir, 'r.md')), false);
  assert.deepEqual(readdirSync(dir).sort(), ['board.db', 'board.db-shm', 'board.db-wal'].filter(n => existsSync(join(dir, n))).sort());
});
