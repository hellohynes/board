import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { dbStreams } from '../lib/dbsource.mjs';
import { effortStreamRecord, ingestStreamFiles } from '../lib/streamingest.mjs';
import { gatherContext } from '../lib/scribe.mjs';
import { startBoard } from '../server.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
const file = (over = {}, body = '') => {
  const fm = { name: 'widgets', description: 'Widgets', type: 'stream', project: 'design', date: '2026-12-01', status: 'active', next: 'User: review #1', ...over };
  return `---\n${Object.entries(fm).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n${body || '\n## Where it stands\nBuilding.\n\n## Ticket order\n1. DDT-1 open\n\n## Waiting on\nUser: a decision\n\n## Links\n- PR #1\n\n## Feeds\nNothing yet.\n'}`;
};

// One temp world: a board folder, a streams folder and a store file, none of them the real ones.
function world() {
  const dir = mkdtempSync(join(tmpdir(), 'board-streams-')), streams = join(dir, 'streams');
  mkdirSync(streams); mkdirSync(join(dir, 'sessions'));
  const db = openDb(join(dir, 'board.db'));
  const put = (name, text) => writeFileSync(join(streams, `${name}.md`), text);
  const q = (sql, ...a) => db.prepare(sql).all(...a).map(r => ({ ...r }));
  const ingest = (extra = {}) => ingestStreamFiles(db, { streamsDir: streams, ...extra });
  return { dir, streams, db, put, q, ingest, dbFile: join(dir, 'board.db') };
}
const seedEffort = (db, id, streamId = id) => {
  db.prepare("INSERT OR IGNORE INTO streams (id, name, status, data) VALUES (?, ?, 'active', ?)").run(streamId, id, JSON.stringify({ id: streamId, name: id, group: 'Dialpad' }));
  db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source) VALUES (?, ?, ?, '2026-12-01T00:00:00.000Z', 'backfill')").run(id, streamId, id);
};

test('a stream file becomes an effort record: frontmatter, every section, the hash; the old file name resolves to the canonical effort; a file with no effort makes one', () => {
  const w = world();
  seedEffort(w.db, 'skills');
  w.db.prepare("INSERT INTO effort_aliases (alias, effort_id) VALUES ('skills-and-plugins', 'skills')").run();
  const text = file({ name: 'skills-and-plugins', project: 'all' });
  w.put('skills-and-plugins', text); w.put('brand-new', file({ name: 'brand-new' }));
  const r = w.ingest();
  assert.deepEqual(r.changed, ['brand-new.md', 'skills-and-plugins.md']);

  const rec = effortStreamRecord(w.db, 'skills');
  assert.equal(rec.file, 'skills-and-plugins.md');
  assert.equal(rec.hash, sha(text), 'the hash is the sha256 of the file bytes, the one the memory script prints');
  assert.deepEqual(rec.frontmatter, { name: 'skills-and-plugins', description: 'Widgets', type: 'stream', project: 'all', date: '2026-12-01', status: 'active', next: 'User: review #1' });
  assert.deepEqual(rec.sections.map(s => s.heading), ['Where it stands', 'Ticket order', 'Waiting on', 'Links', 'Feeds']);
  assert.equal(rec.sections[3].text, '- PR #1');
  assert.deepEqual(w.q("SELECT id FROM streams WHERE id LIKE 'skills%'"), [{ id: 'skills' }], 'no second stream under the old name');
  assert.equal(dbStreams(w.db).find(s => s.id === 'skills').next, 'User: review #1');

  assert.deepEqual(r.efforts, ['brand-new']);
  assert.deepEqual(w.q("SELECT id, stream_id, source FROM efforts WHERE id = 'brand-new'"), [{ id: 'brand-new', stream_id: 'brand-new', source: 'stream-file' }]);
  assert.equal(effortStreamRecord(w.db, 'brand-new').file, 'brand-new.md');
  w.db.close();
});

test('a new stream file under an old id is stored as the canonical effort', () => {
  const w = world();
  seedEffort(w.db, 'data-model'); // efforts exist, so a new stream gets its row
  w.put('dialtone-lint-burndown', file({ name: 'dialtone-lint-burndown' }));
  w.ingest();
  assert.deepEqual(w.q("SELECT id FROM efforts WHERE id IN ('lint', 'dialtone-lint-burndown')"), [{ id: 'lint' }]);
  assert.equal(effortStreamRecord(w.db, 'lint').file, 'dialtone-lint-burndown.md');
  w.db.close();
});

test('before the backfill (no effort rows) a stream file adds no effort row, so every stream is still listed; the record links once the effort exists', () => {
  const w = world();
  w.put('widgets', file());
  w.ingest();
  assert.equal(w.q('SELECT COUNT(*) AS n FROM efforts')[0].n, 0);
  assert.equal(w.q('SELECT effort_id FROM effort_streams')[0].effort_id, null);
  w.db.prepare("INSERT INTO efforts (id, stream_id, title) VALUES ('widgets', 'widgets', 'Widgets')").run();
  w.ingest();
  assert.equal(w.q('SELECT effort_id FROM effort_streams')[0].effort_id, 'widgets', 'the link follows the effort without the file changing');
  w.db.close();
});

test('a changed file is ingested again, an unchanged one is skipped and writes nothing', () => {
  const w = world();
  seedEffort(w.db, 'widgets');
  w.put('widgets', file());
  const t1 = new Date('2026-12-10T10:00:00Z'), t2 = new Date('2026-12-11T10:00:00Z');
  assert.deepEqual(w.ingest({ now: t1 }).changed, ['widgets.md']);
  const again = w.ingest({ now: t2 });
  assert.deepEqual([again.changed, again.unchanged], [[], 1]);
  assert.equal(effortStreamRecord(w.db, 'widgets').ingestedAt, t1.toISOString(), 'the stored copy was not touched');

  const edited = file({ next: 'Joshua: ship it' }, '\n## Where it stands\nDone 2026-12-11: card; merged\n\n## Ticket order\nNone.\n');
  w.put('widgets', edited);
  assert.deepEqual(w.ingest({ now: t2 }).changed, ['widgets.md']);
  const rec = effortStreamRecord(w.db, 'widgets');
  assert.equal(rec.hash, sha(edited)); assert.equal(rec.ingestedAt, t2.toISOString()); assert.equal(rec.frontmatter.next, 'Joshua: ship it');
  const s = dbStreams(w.db).find(x => x.id === 'widgets');
  assert.deepEqual([s.next, s.done], ['Joshua: ship it', ['Done 2026-12-11: card; merged']]);
  w.db.close();
});

test('fields only the database holds survive an ingest: the lead, the group, the effort fields, the stored name', () => {
  const w = world();
  seedEffort(w.db, 'widgets');
  w.db.prepare("UPDATE streams SET name = 'Widgets (named by hand)', grp = 'Personal', lead_terminal = 't9', area = 'Ada: Widgets', tier = 'focus', data = ? WHERE id = 'widgets'")
    .run(JSON.stringify({ id: 'widgets', slug: 'widgets', name: 'Widgets (named by hand)', group: 'Personal', lead: { name: 'Lead', terminal: 't9' }, area: 'Ada: Widgets', tier: 'focus' }));
  w.put('widgets', file({ status: 'blocked', next: 'Waiting on review' }));
  w.ingest();
  const s = dbStreams(w.db).find(x => x.id === 'widgets');
  assert.deepEqual([s.status, s.next], ['blocked', 'Waiting on review'], 'the file gave the state');
  assert.deepEqual([s.name, s.group, s.lead, s.area, s.tier], ['Widgets (named by hand)', 'Personal', { name: 'Lead', terminal: 't9' }, 'Ada: Widgets', 'focus'], 'the database kept its own');
  assert.equal(w.q("SELECT lead_terminal FROM streams WHERE id = 'widgets'")[0].lead_terminal, 't9');
  w.db.close();
});

test('a malformed, unreadable-as-a-stream or deleted file keeps the last ingested record and warns once; no effort is deleted', () => {
  const w = world();
  seedEffort(w.db, 'widgets');
  const good = file();
  w.put('widgets', good); w.ingest();
  const before = effortStreamRecord(w.db, 'widgets');

  const lines = [];
  w.put('widgets', file({ status: 'sleeping' }));
  const bad = w.ingest({ log: t => lines.push(t) });
  assert.match(bad.warnings[0], /widgets\.md: status must be/);
  w.ingest({ log: t => lines.push(t) });
  assert.equal(lines.length, 1, 'the same bad file version is logged once, not on every poll');
  assert.deepEqual(effortStreamRecord(w.db, 'widgets'), before);
  assert.equal(dbStreams(w.db).find(s => s.id === 'widgets').status, 'active');

  unlinkSync(join(w.streams, 'widgets.md'));
  const gone = w.ingest();
  assert.match(gone.warnings.join(' '), /widgets\.md is gone: keeping its last ingested copy/);
  assert.deepEqual(effortStreamRecord(w.db, 'widgets'), before);
  assert.equal(dbStreams(w.db).find(s => s.id === 'widgets').next, 'User: review #1');
  assert.equal(w.q("SELECT COUNT(*) AS n FROM efforts WHERE id = 'widgets'")[0].n, 1);

  w.put('widgets', good); // the file comes back unchanged: nothing to take
  assert.deepEqual(w.ingest().changed, []);
  w.db.close();
});

test('the server and the scribe context read the stored stream after its file is deleted; a changed file reaches the page without a restart', async () => {
  const w = world();
  seedEffort(w.db, 'widgets');
  w.put('widgets', file({ next: 'User: first' }));
  w.ingest(); w.db.close();
  const board = await startBoard({ port: 0, dir: w.dir, streamsDir: w.streams, sessions: join(w.dir, 'sessions'), store: 'sqlite', db: w.dbFile, noBuild: true, noDerive: true, noScribe: true });
  const base = `http://127.0.0.1:${board.port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const widgets = async () => (await fetch(base + '/api/state').then(r => r.json())).board.streams.find(s => s.id === 'widgets');
  try {
    assert.equal((await widgets()).next, 'User: first');
    writeFileSync(join(w.streams, 'widgets.md'), file({ next: 'User: second' }));
    await fetch(base + '/api/refresh', { method: 'POST', headers: H, body: '{}' });
    assert.equal((await widgets()).next, 'User: second', 'the edited file was ingested and the page payload follows');

    unlinkSync(join(w.streams, 'widgets.md'));
    await fetch(base + '/api/refresh', { method: 'POST', headers: H, body: '{}' });
    assert.equal((await widgets()).next, 'User: second', 'the file is gone and the payload still has the stored copy');
    const api = await fetch(base + '/api/efforts').then(r => r.json());
    assert.ok(JSON.stringify(api).includes('"widgets"'), 'the efforts payload still lists the effort');
  } finally { await board.close(); }
  const db = openDb(w.dbFile);
  try {
    const ctx = gatherContext({ dir: w.dir, streamsDir: join(w.dir, 'no-such-folder'), db });
    assert.equal(ctx.streams.find(s => s.id === 'widgets').next, 'User: second', 'the scribe reads the store, not the folder');
  } finally { db.close(); }
});

// The real memory script, pointed at a temp memory folder (MEMORY_DIR), keeps working as an input: its sha is the stored hash, and a file it writes is ingested.
const REMEMBER = join(homedir(), 'notes', 'memory', 'bin', 'remember');
test('the memory script still writes stream files as before: its sha is the stored hash and its update is ingested', { skip: !existsSync(REMEMBER) && 'the memory script is not on this machine' }, () => {
  const w = world();
  const memory = join(w.dir, 'memory'), streams = join(memory, 'streams'); mkdirSync(streams, { recursive: true });
  const original = file();
  writeFileSync(join(streams, 'widgets.md'), original);
  const rem = (args, input) => spawnSync('python3', [REMEMBER, ...args], { env: { ...process.env, MEMORY_DIR: memory }, encoding: 'utf8', input });
  seedEffort(w.db, 'widgets');
  ingestStreamFiles(w.db, { streamsDir: streams });
  const before = rem(['sha', 'streams/widgets.md']);
  assert.equal(before.stdout.trim(), effortStreamRecord(w.db, 'widgets').hash);

  // the script stamps today's date on a stream update, so the file is not byte-for-byte what was sent
  const updated = original.replace('User: review #1', 'Joshua: merge #2');
  const out = rem(['update', 'streams/widgets.md', before.stdout.trim()], updated);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(rem(['update', 'streams/widgets.md', before.stdout.trim()], original).status, 3, 'a stale sha is still a conflict');
  assert.deepEqual(ingestStreamFiles(w.db, { streamsDir: streams }).changed, ['widgets.md']);
  assert.equal(dbStreams(w.db).find(s => s.id === 'widgets').next, 'Joshua: merge #2');
  assert.match(readFileSync(join(streams, 'widgets.md'), 'utf8'), /^next: Joshua: merge #2$/m);
  w.db.close();
});
