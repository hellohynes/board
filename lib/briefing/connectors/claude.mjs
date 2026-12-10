// The only place that starts the `claude` CLI. A connector run is a headless, read-only model call from a neutral folder: no
// built-in tools (--tools ""), no session file, only the allow-listed connector tools, everything else refused (dontAsk).
// The prompt goes in on stdin so it never shows in a process list and cannot be swallowed by a variadic flag.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { scrubber } from '../fetch/common.mjs';

export const expandHome = p => (typeof p === 'string' ? p.replace(/^~(?=\/|$)/, homedir()) : p);

// The binary: BOARD_CLAUDE_BIN, else `claude` on PATH, else the usual install folder (a launchd job has a short PATH).
export function claudeBin(env = process.env) {
  if (env.BOARD_CLAUDE_BIN) return env.BOARD_CLAUDE_BIN;
  const local = join(homedir(), '.local', 'bin', 'claude');
  return existsSync(local) ? local : 'claude';
}

const MAX_OUT = 8 * 1024 * 1024;
// Runs a process with a hard timeout (SIGTERM, then SIGKILL after killGraceMs). Never rejects: -> { code, stdout, stderr, timedOut }.
export function exec(bin, args, { input = '', env = process.env, cwd = tmpdir(), timeoutMs, killGraceMs = 3000, spawnImpl = spawn }) {
  return new Promise(resolve => {
    let out = '', err = '', timedOut = false, settled = false;
    const done = r => { if (!settled) { settled = true; clearTimeout(t1); clearTimeout(t2); resolve(r); } };
    let child, t2 = null;
    try { child = spawnImpl(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { return resolve({ code: null, stdout: '', stderr: e.message, timedOut: false }); }
    const t1 = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGTERM'); } catch (e) { /* already gone */ }
      t2 = setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) { /* already gone */ } done({ code: null, stdout: out, stderr: err, timedOut }); }, killGraceMs);
    }, timeoutMs);
    child.stdout.on('data', d => { if (out.length < MAX_OUT) out += d; });
    child.stderr.on('data', d => { if (err.length < 64 * 1024) err += d; });
    child.on('error', e => done({ code: null, stdout: out, stderr: e.message, timedOut }));
    child.on('close', code => done({ code, stdout: out, stderr: err, timedOut }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

// The environment for one login: the Ada login is a different config folder, the default one must not inherit a stray override.
export function loginEnv(configDir, base = process.env) {
  const env = { ...base };
  if (configDir) env.CLAUDE_CONFIG_DIR = expandHome(configDir); else delete env.CLAUDE_CONFIG_DIR;
  return env;
}

// -> { text, turns, tokens, durationMs }; throws with a scrubbed reason when the run fails, times out or answers with an error.
export async function runClaude({ prompt, model, allow, deny, timeoutMs, configDir = null, maxBudgetUsd = 2, cwd = tmpdir(), killGraceMs, spawnImpl, bin = claudeBin(), env = process.env }) {
  const args = ['-p', '--output-format', 'json', '--model', model, '--permission-mode', 'dontAsk', '--tools', '', '--no-session-persistence', '--disable-slash-commands',
    '--max-budget-usd', String(maxBudgetUsd), '--allowedTools', allow.join(','), '--disallowedTools', deny.join(',')];
  const t0 = Date.now();
  const r = await exec(bin, args, { input: prompt, env: loginEnv(configDir, env), cwd, timeoutMs, killGraceMs, spawnImpl });
  const clean = scrubber();
  if (r.timedOut) throw new Error(`timed out after ${Math.round(timeoutMs / 1000)} s`);
  let j;
  try { j = JSON.parse(r.stdout); } catch (e) { throw new Error(`claude exited ${r.code} without a JSON result: ${clean(r.stderr || r.stdout)}`); }
  if (j.is_error || (j.subtype && String(j.subtype).startsWith('error'))) throw new Error(`claude reported ${j.subtype || 'an error'}: ${clean(j.result || r.stderr)}`);
  const u = j.usage || {};
  return { text: String(j.result ?? ''), turns: j.num_turns ?? null, tokens: (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0), durationMs: Date.now() - t0 };
}

// `claude mcp list` for one login -> { 'claude.ai Slack': true, 'claude.ai Linear': false, ... } (true only for "Connected").
// Throws when the command fails or lists nothing, so a broken check is a failed run, never a "not connected" verdict.
export async function mcpStatus({ configDir = null, timeoutMs = 90e3, cwd = tmpdir(), spawnImpl, bin = claudeBin(), env = process.env } = {}) {
  const r = await exec(bin, ['mcp', 'list'], { env: loginEnv(configDir, env), cwd, timeoutMs, spawnImpl });
  if (r.timedOut) throw new Error('claude mcp list timed out');
  const out = {};
  for (const line of r.stdout.split('\n')) {
    const m = /^(.+?): \S+ - (.*)$/.exec(line.trim());
    if (m) out[m[1]] = /Connected/.test(m[2]) && !/Needs authentication|Failed/i.test(m[2]);
  }
  if (r.code !== 0 || !Object.keys(out).length) throw new Error(`claude mcp list gave no server list (exit ${r.code})`);
  return out;
}
