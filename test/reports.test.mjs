import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { callTool, TOOLS } from '../lib/mcp.mjs';
import { readFolder } from '../lib/decisions.mjs';

const roots = [];
after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });
function world() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'board-reports-'))); roots.push(root);
  const dir = join(root, 'board'), sessions = join(root, 'sessions');
  for (const d of [dir, sessions, join(dir, 'inbox')]) mkdirSync(d, { recursive: true });
  const db = openDb(join(dir, 'board.db'));
  db.prepare("INSERT INTO efforts (id, stream_id, title, created_at, source) VALUES ('rebuild', NULL, 'Board rebuild', '2026-12-11T10:00:00.000Z', 'agent')").run();
  return { root, dir, sessions, db };
}
const tool = async (w, name, args) => { const r = await callTool({ db: w.db, store: true, dir: w.dir, sessions: w.sessions }, name, args); return { error: !!r.isError, text: r.content[0].text }; };
const cardId = res => /(decision:\d{4}-\d{2}-\d{2}\/[\w-]+)/.exec(res.text)[1];
const folderOf = (w, id) => { const [, date, folder] = /^decision:([\d-]+)\/(.+)$/.exec(id); return { date, folder, file: join(w.sessions, date, 'decisions', folder, 'decisions.json') }; };
const BODY = '## What I checked\n\nThe Stop hook confirms delivery only after the next turn. Gap three is closed.\n\n- spawn: done\n- inbox: partial';

test('post_update carries a report: title, verdict and body markdown become one card on the effort, with the body on the card', async () => {
  const w = world();
  const r = await tool(w, 'post_update', { effort: 'rebuild', title: 'Step 5 verification', verdict: 'partial', body: BODY });
  assert.equal(r.error, false, r.text);
  const id = cardId(r);
  const row = w.db.prepare('SELECT effort_id, title FROM tasks WHERE id = ?').get(id);
  assert.equal(row.effort_id, 'rebuild'); assert.match(row.title, /Step 5 verification/);
  const { file } = folderOf(w, id), doc = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(doc.blocks.find(b => b.type === 'markdown').text, BODY, 'the body is stored untouched');
  assert.match(doc.summary, /^\*\*[^\n]*Step 5 verification/); assert.match(doc.summary, /partial/i);
});

test('a verdict of pass is a record on the effort with no card; partial and fail make a question that shows as Needs you', async () => {
  const w = world();
  const cardsBefore = w.db.prepare('SELECT COUNT(*) n FROM tasks').get().n;
  const pass = await tool(w, 'post_update', { effort: 'rebuild', title: 'Check pass', verdict: 'pass', body: BODY });
  assert.equal(pass.error, false, pass.text);
  assert.equal(w.db.prepare('SELECT COUNT(*) n FROM tasks').get().n, cardsBefore, 'a pass makes no card');
  assert.equal(w.db.prepare("SELECT COUNT(*) n FROM reports WHERE verdict = 'pass'").get().n, 1, 'it is still searchable');
  assert.equal(w.db.prepare("SELECT COUNT(*) n FROM events WHERE stream_id = 'rebuild' AND facts LIKE 'Report (pass)%'").get().n, 1, 'and it is one event on the effort');
  const open = async verdict => {
    const id = cardId(await tool(w, 'post_update', { effort: 'rebuild', title: `Check ${verdict}`, verdict, body: BODY }));
    const { date, folder } = folderOf(w, id);
    assert.equal(w.db.prepare('SELECT item_kind k FROM tasks WHERE id = ?').get(id).k, 'question');
    return readFolder(w.sessions, date, folder, {}).card.decision.open;
  };
  assert.deepEqual(await open('partial'), ['next']);
  assert.deepEqual(await open('fail'), ['next']);
});

test('search_history finds a report by words in its body, not only its title, and says which effort and verdict it has', async () => {
  const w = world();
  await tool(w, 'post_update', { effort: 'rebuild', title: 'Step 5 verification', verdict: 'fail', body: 'The wrangler flange is cracked in the second harness.' });
  const found = await tool(w, 'search_history', { query: 'flange' });
  assert.match(found.text, /reports \(1\)/); assert.match(found.text, /fail/); assert.match(found.text, /rebuild/); assert.match(found.text, /Step 5 verification/);
  assert.match((await tool(w, 'search_history', { query: 'zebra' })).text, /reports \(0\)/);
});

test('the same report posted twice is one report; a different body is another', async () => {
  const w = world();
  const idOf = res => /(report:[\w-]+\/\w+)/.exec(res.text)[1];
  const a = await tool(w, 'post_update', { effort: 'rebuild', title: 'T', verdict: 'pass', body: BODY });
  const b = await tool(w, 'post_update', { effort: 'rebuild', title: 'T', verdict: 'pass', body: BODY });
  assert.equal(idOf(a), idOf(b)); assert.match(b.text, /already/);
  const c = await tool(w, 'post_update', { effort: 'rebuild', title: 'T', verdict: 'pass', body: BODY + '\n- more' });
  assert.notEqual(idOf(c), idOf(a));
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM reports').get().n, 2);
});

test('a report needs an existing effort, a title, a verdict from the list and a body; a credential-like body is refused and nothing is written', async () => {
  const w = world();
  const bad = async (args, re) => { const r = await tool(w, 'post_update', args); assert.equal(r.error, true, JSON.stringify(args)); assert.match(r.text, re); };
  await bad({ effort: 'nope', title: 'T', verdict: 'pass', body: 'b' }, /effort/);
  await bad({ title: 'T', verdict: 'pass', body: 'b' }, /effort/);
  await bad({ effort: 'rebuild', verdict: 'pass', body: 'b' }, /title/);
  await bad({ effort: 'rebuild', title: 'T', body: 'b' }, /verdict/);
  await bad({ effort: 'rebuild', title: 'T', verdict: 'great', body: 'b' }, /verdict/);
  await bad({ effort: 'rebuild', title: 'T', verdict: 'pass' }, /body/);
  await bad({ effort: 'rebuild', title: 'T', verdict: 'pass', body: 'x'.repeat(200001) }, /body is over/);
  await bad({ effort: 'rebuild', title: 'T', verdict: 'pass', body: 'key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG' }, /credential|token/);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM decision_docs').get().n, 0);
  assert.equal(w.db.prepare('SELECT COUNT(*) AS n FROM reports').get().n, 0);
});

test('without report fields post_update is the same ledger fact as before and still needs card, kind and facts; board_event takes a report too', async () => {
  const w = world();
  w.db.prepare("INSERT INTO tasks (id, stage_id, title, status, owner, updated_at) VALUES ('t1', 'building', 't1', 'Building', 'agent', '2026-12-11T10:00:00.000Z')").run();
  assert.equal((await tool(w, 'post_update', { card: 't1', kind: 'note', facts: 'a fact' })).error, false);
  const missing = await tool(w, 'post_update', { card: 't1', kind: 'note' }); assert.equal(missing.error, true); assert.match(missing.text, /facts/);
  assert.equal((await tool(w, 'board_event', { effort: 'rebuild', title: 'Old name', verdict: 'pass', body: 'b' })).error, false);
  const schema = TOOLS.find(t => t.name === 'post_update').inputSchema;
  assert.ok(['title', 'verdict', 'body', 'effort'].every(k => k in schema.shape), 'the report fields are on post_update itself; there is no separate tool');
  assert.equal(TOOLS.some(t => /report/.test(t.name)), false);
});
