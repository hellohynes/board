import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FIX, NOW, fixtureState } from './briefing-helpers.mjs';
import { validateBriefing } from '../lib/briefing/shape.mjs';
import { openDb } from '../lib/db.mjs';
import { ingestEnvelope } from '../lib/briefing/store.mjs';

const BIN = fileURLToPath(new URL('../bin/briefing-build.mjs', import.meta.url));
const run = args => new Promise(ok => execFile(process.execPath, [BIN, ...args], { timeout: 20000 }, (err, stdout, stderr) => ok({ code: err ? err.code : 0, stdout, stderr })));

test('the build script reads /api/state with one GET and writes briefing.json, topic-map.json and sources.md into --out, and nothing else', async () => {
  const seen = [];
  const srv = createServer((req, res) => { seen.push(`${req.method} ${req.url}`); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(fixtureState())); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const out = mkdtempSync(join(tmpdir(), 'brief-cli-out-')), holdDir = mkdtempSync(join(tmpdir(), 'brief-cli-hold-'));
  writeFileSync(join(holdDir, 'holding.json'), readFileSync(join(FIX, 'holding.json')));
  try {
    const r = await run(['--state', `http://127.0.0.1:${srv.address().port}`, '--inputs', join(FIX, 'inputs'), '--out', out, '--holding', join(holdDir, 'holding.json'), '--now', NOW.toISOString()]);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(seen, ['GET /api/state'], 'one read, no writes');
    assert.deepEqual(readdirSync(out).sort(), ['briefing.json', 'sources.md', 'topic-map.json']);
    const b = JSON.parse(readFileSync(join(out, 'briefing.json'), 'utf8'));
    assert.deepEqual(validateBriefing(b), []);
    assert.deepEqual(b, JSON.parse(readFileSync(join(FIX, 'briefing.json'), 'utf8')), 'the same briefing the fixture holds');
    assert.deepEqual(JSON.parse(readFileSync(join(out, 'topic-map.json'), 'utf8')).topics.map(t => t.id), ['ada-config-agent', 'notification-kit', 'dialtone-resizable', 'ada-react19']);
    const md = readFileSync(join(out, 'sources.md'), 'utf8');
    assert.match(md, /\| Source \| Org \| Status \| Fetched at \| What was fetched \| Errors \|/);
    assert.match(md, /\| calendar \| Ada \| not_connected \|/);
    assert.deepEqual(readdirSync(holdDir), ['holding.json'], 'the holding file is only read');
  } finally { await new Promise(ok => srv.close(ok)); }
});

test('with no board to read it writes nothing and says why', async () => {
  const out = mkdtempSync(join(tmpdir(), 'brief-cli-out-'));
  const r = await run(['--state', 'http://127.0.0.1:1', '--inputs', join(FIX, 'inputs'), '--out', join(out, 'x')]);
  assert.equal(r.code, 2); assert.match(r.stderr, /cannot read http:\/\/127\.0\.0\.1:1\/api\/state/);
  assert.equal(existsSync(join(out, 'x')), false);
});

test('with --db the build script reads the inputs from the store and gives the same briefing as from the files', async () => {
  const srv = createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(fixtureState())); });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const out = mkdtempSync(join(tmpdir(), 'brief-cli-out-')), dbFile = join(mkdtempSync(join(tmpdir(), 'brief-cli-db-')), 'board.db');
  const db = openDb(dbFile); for (const f of readdirSync(join(FIX, 'inputs'))) ingestEnvelope(db, JSON.parse(readFileSync(join(FIX, 'inputs', f), 'utf8'))); db.close();
  try {
    const r = await run(['--state', `http://127.0.0.1:${srv.address().port}`, '--db', dbFile, '--out', out, '--holding', join(FIX, 'holding.json'), '--now', NOW.toISOString()]);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(join(out, 'briefing.json'), 'utf8')), JSON.parse(readFileSync(join(FIX, 'briefing.json'), 'utf8')));
  } finally { await new Promise(ok => srv.close(ok)); }
});
