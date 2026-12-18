import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const run = (env, script, args = [], cwd = undefined) => spawnSync(process.execPath, [join(ROOT, 'bin', script), ...args], { cwd, env: { ...process.env, BOARD_SESSIONS: join(tmpdir(), 'no-sessions'), ...env }, encoding: 'utf8', timeout: 20000 });

test('with no store in the board folder, the writing scripts and the stdio MCP refuse (exit 3, the path in the message) and write nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-noStore-'));
  const calls = [['event.mjs', ['c1', 'note', 'a fact']], ['reply.mjs', ['c1', 'a reply']], ['ask.mjs', ['c1', '--questions', '-']], ['scribe.mjs', ['once']], ['mcp.mjs', []]];
  for (const [script, args] of calls) {
    const r = run({ BOARD_DIR: dir }, script, args, dir);
    assert.equal(r.status, 3, `${script}: ${r.stderr}`);
    assert.ok(r.stderr.includes(join(dir, 'board.db')) && /BOARD_STORE=files/.test(r.stderr), `${script}: ${r.stderr}`);
  }
  assert.deepEqual(readdirSync(dir), [], 'no events.jsonl, replies.json, cards/ or decision files appeared');
});

test('BOARD_STORE=files is the one escape hatch: the same call then writes the file copy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-files-'));
  const r = run({ BOARD_DIR: dir, BOARD_STORE: 'files' }, 'event.mjs', ['c1', 'note', 'a fact'], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(readFileSync(join(dir, 'events.jsonl'), 'utf8'), /a fact/);
});

test('with a store, the script finds the board folder from BOARD_DIR and works from any working folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-store-')), elsewhere = mkdtempSync(join(tmpdir(), 'board-cwd-'));
  const db = openDb(join(dir, 'board.db'));
  db.prepare("INSERT INTO tasks (id, stage_id, title) VALUES ('t1', 'waiting', 'A card')").run(); db.close();
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [], cards: [] }));
  const r = run({ BOARD_DIR: dir }, 'event.mjs', ['t1', 'note', 'from another folder'], elsewhere);
  assert.equal(r.status, 0, r.stderr);
  const check = openDb(join(dir, 'board.db'));
  assert.deepEqual(check.prepare('SELECT task_id, facts FROM events').all().map(x => ({ ...x })), [{ task_id: 't1', facts: 'from another folder' }]);
  check.close();
  assert.deepEqual(readdirSync(elsewhere), [], 'nothing was written in the working folder');
});
