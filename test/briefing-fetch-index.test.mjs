import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { runAll } from '../lib/briefing/fetch/index.mjs';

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

test('the CLI needs --out', () => {
  const p = spawnSync(process.execPath, [new URL('../bin/briefing-fetch.mjs', import.meta.url).pathname], { encoding: 'utf8' });
  assert.equal(p.status, 2);
});
