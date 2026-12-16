import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { runAll } from '../lib/briefing/fetch/index.mjs';
import { openDb } from '../lib/db.mjs';
import { readInputs, readConnectorRuns } from '../lib/briefing/store.mjs';

const NOW = Date.parse('2026-12-09T15:00:00Z');
const dir = () => mkdtempSync(join(tmpdir(), 'briefing-fetch-'));
const fake = (source, status = 'connected') => async ({ now }) => ({ source, orgs: [], status, fetchedAt: new Date(now()).toISOString(), fetched: { summary: 's', counts: { n: 1 } }, errors: [], data: status === 'connected' ? { x: 1 } : {} });

test('runAll writes one envelope file per source, atomically, with no temp files left', async () => {
  const out = dir();
  const r = await runAll({ out, deps: { now: () => NOW, fetchGithub: fake('github'), fetchLinear: fake('linear', 'not_connected'), fetchJira: fake('jira'), linearKey: null } });
  assert.deepEqual(readdirSync(out).sort(), ['github.json', 'jira.json', 'linear.json']);
  assert.equal(JSON.parse(readFileSync(join(out, 'linear.json'), 'utf8')).status, 'not_connected');
  assert.equal(r.github.status, 'connected'); assert.equal(r.linear.status, 'not_connected');
  assert.equal(statSync(join(out, 'github.json')).mode & 0o777, 0o600);
});

test('only limits the sources; an unknown source is reported, not thrown', async () => {
  const out = dir();
  const r = await runAll({ out, only: 'github,nope', deps: { now: () => NOW, fetchGithub: fake('github') } });
  assert.deepEqual(readdirSync(out), ['github.json']);
  assert.match(r.nope.errors[0], /unknown source/);
});

test('a crashing fetcher becomes an error envelope and the others still run', async () => {
  const out = dir();
  const r = await runAll({ out, only: ['github', 'jira'], deps: { now: () => NOW, fetchGithub: async () => { throw new Error('boom'); }, fetchJira: fake('jira') } });
  const gh = JSON.parse(readFileSync(join(out, 'github.json'), 'utf8'));
  assert.equal(gh.status, 'error'); assert.match(gh.errors[0], /boom/); assert.deepEqual(gh.data, {});
  assert.equal(r.jira.status, 'connected');
});

test('the CLI exits 0 with no key and no network when only linear is asked for and the key is missing', () => {
  const out = dir();
  // A bogus PATH has no `security`, so linearKey() answers null: not_connected, exit 0.
  const p = spawnSync(process.execPath, [new URL('../bin/briefing-fetch.mjs', import.meta.url).pathname, '--out', out, '--only', 'linear'], { env: { ...process.env, PATH: '/nonexistent' }, encoding: 'utf8' });
  assert.equal(p.status, 0, p.stderr);
  assert.equal(JSON.parse(readFileSync(join(out, 'linear.json'), 'utf8')).status, 'not_connected');
  assert.match(p.stdout, /linear: not_connected/);
});

test('with a store, runAll ingests each envelope and writes no file; a store rejecting one is reported without stopping the rest', async () => {
  const db = openDb(':memory:'), out = dir();
  const r = await runAll({ db, only: ['github', 'jira'], deps: { now: () => NOW, fetchGithub: fake('github'), fetchJira: fake('jira') } });
  assert.equal(r.github.file, null); assert.equal(r.github.ingested.rows, 0);
  assert.equal(readInputs(db).github.status, 'connected'); assert.deepEqual(readInputs(db).github.data, { x: 1 });
  assert.equal(readInputs(db).linear.status, 'not_connected', 'a source that was not fetched stays unset');
  const bad = await runAll({ db, out, only: ['github', 'jira'], deps: { now: () => NOW + 1000, fetchGithub: async () => ({ source: 'github', status: 'bogus', data: {} }), fetchJira: fake('jira') } });
  assert.equal(bad.github.status, 'error'); assert.match(bad.github.errors.join(' '), /not stored: status must be/);
  assert.equal(bad.jira.ingested.rows, 0);
  assert.deepEqual(readdirSync(out).sort(), ['github.json', 'jira.json'], 'with both, the file is written as well');
  assert.equal(readInputs(db).github.fetchedAt, new Date(NOW).toISOString(), 'the rejected envelope left the stored one alone');
});

test('the CLI stores into --db and needs --out or --db', () => {
  const db = join(dir(), 'board.db');
  const p = spawnSync(process.execPath, [new URL('../bin/briefing-fetch.mjs', import.meta.url).pathname, '--db', db, '--only', 'linear'], { env: { ...process.env, PATH: '/nonexistent' }, encoding: 'utf8' });
  assert.equal(p.status, 0, p.stderr); assert.match(p.stdout, /linear: not_connected/);
  const d = openDb(db); try { assert.equal(readInputs(d).linear.status, 'not_connected'); assert.match(readInputs(d).linear.fetchedAt, /^20/, 'stored, not the "no input" stub'); } finally { d.close(); }
});

test('the CLI needs --out or --db', () => {
  const p = spawnSync(process.execPath, [new URL('../bin/briefing-fetch.mjs', import.meta.url).pathname], { encoding: 'utf8' });
  assert.equal(p.status, 2);
});

test('a failed fetch keeps the last good snapshot and records the failure from its first attempt, with no token in it; the next good fetch clears it', async () => {
  const db = openDb(':memory:');
  await runAll({ db, only: ['github'], deps: { now: () => NOW, fetchGithub: fake('github') } });
  const crash = async () => { throw new Error('bad credentials ghp_abcdefghijklmnop1234567890'); };
  for (const at of [1, 2, 3]) await runAll({ db, only: ['github'], deps: { now: () => NOW + at * 60e3, fetchGithub: crash } });
  assert.equal(readInputs(db).github.status, 'connected'); assert.deepEqual(readInputs(db).github.data, { x: 1 }, 'the rows stay');
  const run = readConnectorRuns(db).github;
  assert.equal(run.staleSince, new Date(NOW + 60e3).toISOString(), 'stale since the first failed attempt, not the last');
  assert.doesNotMatch(run.error, /ghp_/); assert.match(run.error, /redacted/);
  await runAll({ db, only: ['github'], deps: { now: () => NOW + 10 * 60e3, fetchGithub: fake('github') } });
  assert.equal(readConnectorRuns(db).github.staleSince, null);
});
