// The PR sweep runs inside the server: once shortly after start, then on a timer, and a failure never stops the server.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startBoard } from '../server.mjs';

const until = async (fn, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise(r => setTimeout(r, 20)); } return false; };

test('the server runs the injected PR sweep after start and survives a failing one', async () => {
  const root = mkdtempSync(join(tmpdir(), 'board-sweep-')), dir = join(root, 'b');
  mkdirSync(dir); mkdirSync(join(root, 's')); mkdirSync(join(root, 'st'));
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-11T00:00:00.000Z', streams: [], cards: [] }));
  let calls = 0; const seen = [];
  const sweep = async args => { calls += 1; seen.push(Object.keys(args).sort().join(',')); if (calls === 1) throw new Error('gh is down'); return { items: [], created: 0 }; };
  const board = await startBoard({ port: 0, dir, sessions: join(root, 's'), streamsDir: join(root, 'st'), noDerive: true, noBuild: true, noScribe: true, sweep, sweepFirstMs: 10 });
  try {
    assert.ok(await until(() => calls >= 1), 'the sweep ran shortly after start');
    assert.match(seen[0], /dir,.*streamsDir/, 'it is given the board folder and the streams folder');
    const res = await fetch(`http://127.0.0.1:${board.port}/api/state`);
    assert.equal(res.status, 200, 'the server still answers after a failing sweep');
  } finally { await board.close(); }
});
