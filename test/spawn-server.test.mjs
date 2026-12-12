import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startBoard } from '../server.mjs';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { world, until, cleanup, restoreEnv } from './spawn-helpers.mjs';

after(() => { cleanup(); restoreEnv(); });

const rpc = (port, message) => new Promise((ok, no) => {
  const req = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } },
    res => { let body = ''; res.setEncoding('utf8'); res.on('data', c => { body += c; }); res.on('end', () => { const line = body.split('\n').filter(l => l.startsWith('data: ')).pop(); ok(JSON.parse(line ? line.slice(6) : body)); }); });
  req.on('error', no); req.end(JSON.stringify(message));
});
const request = (port, path, { method = 'POST', headers = {}, body = '' } = {}) => new Promise((ok, no) => {
  const req = http.request({ host: '127.0.0.1', port, path, method, headers }, res => { let b = ''; res.setEncoding('utf8'); res.on('data', c => { b += c; }); res.on('end', () => ok({ status: res.statusCode, body: b })); });
  req.on('error', no); req.end(body);
});

// A real board on port 0 in temp folders, with the fake claude and a fast poll. A fake hc says tlead is a live terminal.
async function withBoard(fn) {
  const w = world();
  writeFileSync(join(w.dir, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 'other', slug: 'other', group: 'Personal', name: 'Other' }], cards: [] }));
  writeFileSync(join(w.streams, 'other.md'), '---\ntype: stream\nname: other\nstatus: active\n---\n');
  const hc = join(w.root, 'hc'); writeFileSync(hc, `#!/bin/sh\ncase "$1" in ls) echo '{"terminals":[{"address":"tlead","state":"live"}]}';; get) echo '{"state":"live"}';; esac\n`); chmodSync(hc, 0o755);
  process.env.HC_BIN = hc;
  w.db.close();
  const seed = openDb(join(w.dir, 'board.db')); importBoard(seed, { dir: w.dir, streamsDir: w.streams, sessionsDir: w.sessions }); seed.close();
  const board = await startBoard({ port: 0, dir: w.dir, sessions: w.sessions, streamsDir: w.streams, store: 'sqlite', db: join(w.dir, 'board.db'), chief: 'tchief', adaChief: 'tada', noDerive: true, noBuild: true, noScribe: true,
    spawn: { home: w.home, herdrRoot: w.herdr, pollMs: 60, killAfterMs: 300 } });
  const call = (name, args) => rpc(board.port, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }).then(r => r.result);
  const text = r => r.content[0].text;
  const hook = (session, active = false) => request(board.port, '/api/hooks/stop', { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session_id: session, hook_event_name: 'Stop', stop_hook_active: active }) });
  const base = `http://127.0.0.1:${board.port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: H, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json()) }));
  const reader = openDb(join(w.dir, 'board.db'));
  try { await fn({ w, board, call, text, hook, post, base, reader }); } finally { reader.close(); await board.close(); delete process.env.HC_BIN; }
}

test('over MCP: a lead spawns a worker, the board watches it by itself, and the result arrives in the lead\'s inbox; the Stop hook finds a running worker by session id', async () => {
  await withBoard(async ({ w, call, text, hook, reader }) => {
    const repo = w.repo('proj', 'https://github.com/dialpad/proj.git'), wt = w.worktree(repo, 'feat-a');
    const started = await call('start_effort', { effort: 'Sidebar', role: 'lead', address: 'tlead', worktree: wt });
    assert.equal(started.isError, undefined, text(started));
    const spawnArgs = { effort: 'sidebar', profile: 'worker', task: 'FAKE:sleep=2', worktree: wt, role: 'lead:sidebar', address: 'tlead' };
    const refused = await call('spawn_agent', { ...spawnArgs, address: 'tother' });
    assert.equal(refused.isError, true); assert.match(text(refused), /not held by tother/);
    const ok = await call('spawn_agent', spawnArgs); assert.equal(ok.isError, undefined, text(ok));
    const id = /run (r-[0-9a-f]{8})/.exec(text(ok))[1], session = /session ([0-9a-f-]{36})/.exec(text(ok))[1];
    // running: a message is stored, and the worker's Stop hook (no terminal, only a session id) gets it
    const sent = await call('send_message', { to: `run:${id}`, text: 'keep it small', from: 'lead:sidebar', effort: 'sidebar' });
    assert.match(text(sent), /still working/);
    const h = await hook(session);
    assert.equal(h.status, 200); assert.match(JSON.parse(h.body).reason, /BOARD MESSAGE from=lead:sidebar effort=sidebar: keep it small/);
    assert.equal((await hook(session, true)).body, '', 'the continued turn ended: confirmed');
    assert.equal((await hook(session)).body, '', 'handed over once');
    // finished by the board's own watcher: no tick is called here
    await until(() => reader.prepare('SELECT status FROM agent_runs WHERE id = ?').get(id).status === 'finished');
    const inbox = await call('check_inbox', { role: 'lead:sidebar' });
    assert.match(text(inbox), new RegExp(`from run:${id}`)); assert.match(text(inbox), new RegExp(`finished: FAKE DONE ${session}`));
    assert.equal(reader.prepare("SELECT area FROM efforts WHERE id = 'sidebar'").get().area, 'dialpad');
  });
});

test('the run settings API: defaults, saving, plain refusals, and the board\'s Origin gate', async () => {
  await withBoard(async ({ w, board, post, base }) => {
    const get = () => fetch(base + '/api/spawn/settings').then(r => r.json());
    const s0 = (await get()).settings;
    assert.deepEqual([s0.maxRuns, s0.runMinutes, s0.claudeBinSource, s0.worktreeRootSource, s0.allowedFolders], [4, 90, 'env', 'env', []]);
    assert.equal(s0.worktreeRoot, w.wt, 'BOARD_WORKTREES overrides the setting');
    const saved = await post('/api/spawn/settings', { max_runs: 2, run_minutes: 30, allowed_folders: [`${w.repos}`, `${w.repos}`], path: '/opt/x/bin:/usr/bin' });
    assert.equal(saved.status, 200); assert.deepEqual([saved.settings.maxRuns, saved.settings.runMinutes, saved.settings.allowedFolders, saved.settings.path], [2, 30, [w.repos], '/opt/x/bin:/usr/bin']);
    assert.deepEqual((await get()).settings.allowedFolders, [w.repos]);
    for (const [body, re] of [[{ allowed_folders: [w.home] }, /home folder or a folder above it/], [{ allowed_folders: [w.root] }, /home folder or a folder above it/], [{ worktree_root: w.root }, /home folder or a folder above it/],
      [{ allowed_folders: ['relative/dir'] }, /not a full path/], [{ max_runs: 0 }, /whole number from 1 to 20/], [{ run_minutes: 'x' }, /whole number/], [{ path: 'bin:/usr/bin' }, /full path/], [{ claude_bin: 'bin/claude' }, /full path/], [{ bogus: 1 }, /unknown setting/]]) {
      const r = await post('/api/spawn/settings', body); assert.equal(r.status, 400, JSON.stringify(body)); assert.match(r.error, re);
    }
    assert.deepEqual((await get()).settings.allowedFolders, [w.repos], 'a refused save changes nothing');
    const reset = await post('/api/spawn/settings', { path: '', allowed_folders: [] }); assert.deepEqual([reset.settings.allowedFolders, reset.settings.path.startsWith(w.home)], [[], true]);
    const noGate = await request(board.port, '/api/spawn/settings', { headers: { 'content-type': 'application/json' }, body: '{"max_runs":9}' });
    assert.equal(noGate.status, 403); assert.equal((await get()).settings.maxRuns, 2);
  });
});
