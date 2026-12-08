import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../lib/db.mjs';
import { EFFORT_ID_ALIASES, canonicalId, canonicalizeStore } from '../lib/canonical.mjs';

test('one map: every alias points at its canonical id', () => {
  assert.equal(canonicalId('skills-and-plugins'), 'skills');
  assert.equal(canonicalId('prototype-data-model'), 'data-model');
  assert.equal(canonicalId('dialtone-lint-burndown'), 'lint');
  assert.equal(canonicalId('callbarkit-and-ui-kits'), 'callbarkit');
  assert.equal(canonicalId('other'), 'other');
  assert.deepEqual(Object.keys(EFFORT_ID_ALIASES).sort(), ['callbarkit-and-ui-kits', 'dialtone-lint-burndown', 'prototype-data-model', 'skills-and-plugins']);
});

test('canonicalize rewrites streams, tasks, events and items, and a second run changes nothing', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO streams (id, name) VALUES ('skills-and-plugins', 'Skills and plugins')").run();
  db.prepare("INSERT INTO streams (id, name) VALUES ('other', 'Other')").run();
  db.prepare("INSERT INTO tasks (id, stream_id, title, data) VALUES ('t1', 'skills-and-plugins', 'T', ?)").run(JSON.stringify({ id: 't1', stream: 'skills-and-plugins' }));
  db.prepare("INSERT INTO events (at, kind, task_id, stream_id, refs, facts) VALUES ('2026-12-01T00:00:00Z', 'note', 't1', 'skills-and-plugins', ?, 'f')").run(JSON.stringify({ stream: 'skills-and-plugins' }));
  db.prepare("INSERT INTO items (source, source_id, stream_id, title, payload) VALUES ('card', 't1', 'skills-and-plugins', 'I', ?)").run(JSON.stringify({ streamId: 'skills-and-plugins' }));

  const first = canonicalizeStore(db);
  assert.deepEqual(db.prepare('SELECT id FROM streams ORDER BY id').all().map(r => r.id), ['other', 'skills']);
  assert.equal(db.prepare("SELECT stream_id FROM tasks WHERE id = 't1'").get().stream_id, 'skills');
  assert.equal(JSON.parse(db.prepare("SELECT data FROM tasks WHERE id = 't1'").get().data).stream, 'skills');
  assert.equal(db.prepare("SELECT stream_id FROM events WHERE task_id = 't1'").get().stream_id, 'skills');
  assert.equal(JSON.parse(db.prepare("SELECT refs FROM events WHERE task_id = 't1'").get().refs).stream, 'skills');
  assert.equal(db.prepare("SELECT stream_id FROM items WHERE source_id = 't1'").get().stream_id, 'skills');
  assert.equal(JSON.parse(db.prepare("SELECT payload FROM items WHERE source_id = 't1'").get().payload).streamId, 'skills');
  assert.ok(first.streams >= 1);

  const second = canonicalizeStore(db);
  assert.deepEqual(second, { streams: 0, tasks: 0, events: 0, items: 0, efforts: 0 });
  db.close();
});

test('an alias stream merges into an existing canonical stream', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO streams (id, name) VALUES ('prototype-data-model', 'Prototype data model')").run();
  db.prepare("INSERT INTO streams (id, name) VALUES ('data-model', 'Data model')").run();
  db.prepare("INSERT INTO tasks (id, stream_id, title) VALUES ('t1', 'prototype-data-model', 'T')").run();
  canonicalizeStore(db);
  assert.deepEqual(db.prepare('SELECT id, name FROM streams ORDER BY id').all().map(r => [r.id, r.name]), [['data-model', 'Data model']]);
  assert.equal(db.prepare("SELECT stream_id FROM tasks WHERE id = 't1'").get().stream_id, 'data-model');
  db.close();
});
