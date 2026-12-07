import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { deriveItems, listItems, releaseItems, setItemState, fileItems } from '../lib/items.mjs';
import { classify, deriveTopics, whyFor } from '../lib/topics.mjs';

const AT = '2026-12-03T09:00:00.000Z';

// A board with a stream, a Jira ref, a PR repo, an open decision, an unreplied send and two events.
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-topics-')), streams = join(dir, 'streams'), sessions = join(dir, 'sessions');
  for (const d of ['cards', 'inbox', 'streams', 'sessions/2026-12-02/decisions/dec-a']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({
    version: 1, streams: [{ id: 'callbar', slug: 'callbar', group: 'Dialpad', name: 'Callbar Kit' }, { id: 'other', slug: 'other', group: 'Personal', name: 'Other' }],
    cards: [
      { id: 'cb-1', stream: 'callbar', col: 'waiting', status: 'Awaiting you', title: 'Callbar deploy', ref: 'DT-1234', prs: [{ repo: 'dialpad/dialtone', n: 42, state: 'open' }], updatedAt: '2026-12-01T10:00:00.000Z', drawer: {} },
      { id: 'ot-1', stream: 'other', col: 'idle', status: 'Idle', title: 'Other card', updatedAt: '2026-12-01T10:00:00.000Z', drawer: {} },
    ],
  }));
  writeFileSync(join(dir, 'sessions', '2026-12-02', 'decisions', 'dec-a', 'decisions.json'), JSON.stringify({ title: 'A decision', summary: 'Pick one', decisions: [{ id: 'q1', title: 'Which?', type: 'choice' }] }));
  writeFileSync(join(dir, 'events.jsonl'), [
    { at: '2026-12-02T10:00:00.000Z', card: 'cb-1', kind: 'note', facts: 'The deploy is green' },
    { at: '2026-12-02T11:00:00.000Z', card: 'ot-1', kind: 'note', facts: 'Hynes, can you look at this?' },
  ].map(e => JSON.stringify(e)).join('\n') + '\n');
  writeFileSync(join(dir, 'inbox', 'rec-1.json'), JSON.stringify({ id: 'rec-1', clientId: 'c1', kind: 'comment', cardId: 'cb-1', text: 'Please look', at: '2026-12-02T12:00:00.000Z', status: 'sent' }));
  writeFileSync(join(streams, 'callbar.md'), '---\ntype: stream\nname: callbar\nstatus: active\n---\n');
  writeFileSync(join(streams, 'other.md'), '---\ntype: stream\nname: other\nstatus: active\n---\n');
  return { dir, streams, sessions };
}
const load = () => { const f = fixture(); const db = openDb(':memory:'); importBoard(db, { dir: f.dir, streamsDir: f.streams, sessionsDir: f.sessions }); return { ...f, db }; };

test('topics derive from streams, PR repos and Jira keys, and keep a weight that was set', () => {
  const { db } = load();
  const topics = deriveTopics(db, { now: AT });
  const ids = topics.map(t => t.id).sort();
  assert.ok(ids.includes('stream:callbar'));
  assert.ok(ids.includes('stream:other'));
  assert.ok(ids.includes('repo:dialpad/dialtone'));
  assert.ok(ids.includes('jira:DT'));
  assert.equal(topics.find(t => t.id === 'jira:DT').kind, 'ticket');
  db.prepare("UPDATE topics SET weight = 3 WHERE id = 'stream:callbar'").run();
  deriveTopics(db, { now: AT });
  assert.equal(db.prepare("SELECT weight FROM topics WHERE id = 'stream:callbar'").get().weight, 3, 'an upsert keeps the weight');
  db.close();
});

test('classify scores matches by count and weight, best first, and the why line names the topic', () => {
  const topics = [
    { id: 'stream:callbar', name: 'Callbar Kit', kind: 'stream', weight: 1 },
    { id: 'repo:dialpad/dialtone', name: 'dialpad/dialtone', kind: 'repo', weight: 2 },
    { id: 'jira:DT', name: 'DT', kind: 'ticket', weight: 1 },
  ];
  const item = { title: 'Callbar fix', snippet: 'DT-1234 in dialpad/dialtone', task: { ref: 'DT-1234', repos: ['dialpad/dialtone'] } };
  const matches = classify(item, topics);
  assert.deepEqual(matches.map(m => m.topicId), ['repo:dialpad/dialtone', 'stream:callbar', 'jira:DT']);
  assert.equal(matches[0].score, 4, 'two words matched at weight 2');
  assert.equal(matches[1].score, 1);
  assert.equal(whyFor(topics[0]), 'Callbar Kit: a stream you work in');
  assert.equal(whyFor(topics[1]), 'dialpad/dialtone: a repo on your board');
  assert.equal(whyFor(topics[2]), 'Has a Jira key you track');
  assert.equal(whyFor(null), 'No topic match');
  assert.deepEqual(classify({ title: 'nothing in common' }, topics), []);
});

test('an item gets one primary topic, its why line and a priority; a card item is now, an unmatched row is brief', () => {
  const { db } = load();
  deriveItems(db, { now: new Date(AT) });
  const rows = listItems(db, { limit: 200 });
  const dec = rows.find(r => r.source === 'card' && String(r.taskId).startsWith('decision:'));
  assert.ok(dec, 'the open decision is an item');
  assert.equal(dec.priority, 'now');
  assert.ok(dec.topicId, 'it is filed under a topic');
  assert.match(dec.why, /: /);
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM item_topics WHERE item_id = ?').get(dec.id).n >= 1, 'the match is linked, not only stored as the primary');
  assert.equal(dec.score, db.prepare('SELECT score FROM item_topics WHERE item_id = ? AND topic_id = ?').get(dec.id, dec.topicId).score, 'the item carries its best topic score for the page cutoff');
  assert.equal(rows.filter(r => r.source === 'event').length, 0, 'events are the log, not items');
  // A row with nothing to match is a briefing item with no topic.
  db.prepare("INSERT INTO items (source, source_id, title, snippet, at, state, queued_at) VALUES ('note', 'n1', 'A quiet note', '', ?, 'new', ?)").run(AT, AT);
  fileItems(db, new Date(AT));
  const brief = listItems(db, { limit: 200 }).find(r => r.source === 'note');
  assert.equal(brief.priority, 'brief');
  assert.equal(brief.topicId, null);
  assert.equal(brief.why, 'No topic match');
  db.close();
});

test('release takes one item or the whole queue, and a park survives a re-derivation', () => {
  const { db } = load();
  deriveItems(db, { now: new Date(AT) });
  const queued = db.prepare("SELECT id FROM items WHERE state = 'new' ORDER BY rank").all().map(r => r.id);
  assert.ok(queued.length >= 1);
  assert.equal(releaseItems(db, [queued[0]]).released, 1);
  assert.equal(db.prepare('SELECT state FROM items WHERE id = ?').get(queued[0]).state, 'seen');
  if (queued[1]) assert.equal(db.prepare('SELECT state FROM items WHERE id = ?').get(queued[1]).state, 'new');
  assert.equal(releaseItems(db).released, queued.length - 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM items WHERE state = 'new'").get().n, 0);

  deriveItems(db, { now: new Date(AT) });
  const dec = db.prepare("SELECT id FROM items WHERE source = 'card' AND task_id LIKE 'decision:%'").get().id;
  assert.equal(setItemState(db, dec, 'parked').item.state, 'parked');
  deriveItems(db, { now: new Date(AT) });
  assert.equal(db.prepare('SELECT state FROM items WHERE id = ?').get(dec).state, 'parked', 'a derivation never unparks');
  assert.equal(setItemState(db, dec, 'new').item.state, 'new', 'unpark puts it back in the queue');
  assert.match(setItemState(db, dec, 'bogus').error, /unknown item state/);
  db.close();
});
