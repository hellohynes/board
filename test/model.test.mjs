import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCommand, callModel } from '../lib/model.mjs';

const base = { effort: 'low', timeoutSeconds: 30 };
test('claude runs with no tools, no settings, no session, JSON output; codex read-only with its config ignored', () => {
  const c = buildCommand({ ...base, provider: 'claude', model: 'claude-haiku-5-5' });
  assert.equal(c.cmd, 'claude'); for (const f of ['-p', '--no-session-persistence', '--strict-mcp-config', '--disable-slash-commands']) assert.ok(c.args.includes(f), f);
  assert.equal(c.args[c.args.indexOf('--tools') + 1], ''); assert.equal(c.args[c.args.indexOf('--model') + 1], 'claude-haiku-5-5'); assert.equal(c.args[c.args.indexOf('--effort') + 1], 'low');
  const x = buildCommand({ ...base, provider: 'codex', model: 'gpt-6-luna' }, '/tmp/out.txt');
  assert.deepEqual(x.args.slice(0, 3), ['exec', '-m', 'gpt-6-luna']); assert.ok(x.args.includes('model_reasoning_effort="low"')); assert.equal(x.args[x.args.indexOf('-s') + 1], 'read-only');
  for (const f of ['--ephemeral', '--ignore-user-config', '--ignore-rules', '--json']) assert.ok(x.args.includes(f), f);
  assert.equal(x.args.at(-1), '-', 'the prompt goes on stdin');
  assert.throws(() => buildCommand({ provider: 'nope' }));
});
const fake = out => async (cmd, args, opts) => ({ ok: true, stdout: typeof out === 'function' ? out(cmd, args, opts) : out, stderr: '', error: null });
test('claude: reply text, tokens (input incl. cache) and dollars come from the JSON result; an error result throws', async () => {
  const r = await callModel({ ...base, provider: 'claude', model: 'm' }, 'P', { runner: fake(JSON.stringify({ result: '{"title":"x"}', is_error: false, total_cost_usd: 0.0004, usage: { input_tokens: 2, cache_creation_input_tokens: 700, cache_read_input_tokens: 80, output_tokens: 30 } })) });
  assert.equal(r.text, '{"title":"x"}'); assert.equal(r.inTok, 782); assert.equal(r.outTok, 30); assert.equal(r.cost, 0.0004);
  await assert.rejects(callModel({ ...base, provider: 'claude', model: 'm' }, 'P', { runner: fake(JSON.stringify({ is_error: true, result: 'Credit balance is too low' })) }), /Credit balance/);
});
test('codex: the last agent message and the turn usage are read from the JSON lines; no message is an error; no dollars are claimed', async () => {
  const lines = [{ type: 'thread.started' }, { type: 'item.completed', item: { type: 'error', message: 'noise' } }, { type: 'item.completed', item: { type: 'agent_message', text: '{"need":"y"}' } }, { type: 'turn.completed', usage: { input_tokens: 19000, output_tokens: 12 } }].map(l => JSON.stringify(l)).join('\n');
  const r = await callModel({ ...base, provider: 'codex', model: 'gpt-6-luna' }, 'P', { runner: fake(lines) });
  assert.deepEqual([r.text, r.inTok, r.outTok, r.cost], ['{"need":"y"}', 19000, 12, null]);
  await assert.rejects(callModel({ ...base, provider: 'codex', model: 'm' }, 'P', { runner: fake(JSON.stringify({ type: 'turn.failed', error: { message: 'model not found' } })) }), /model not found/);
});
test('the prompt is sent on stdin, never as an argument; the model runs in an empty temp folder', async () => {
  let seen;
  await callModel({ ...base, provider: 'command', command: ['echo-model'] }, 'SECRET-LOOKING PROMPT', { runner: async (cmd, args, opts) => { seen = { cmd, args, opts }; return { ok: true, stdout: '{}', stderr: '' }; } });
  assert.equal(seen.opts.input, 'SECRET-LOOKING PROMPT'); assert.ok(!seen.args.join(' ').includes('SECRET')); assert.match(seen.opts.cwd, /board-scribe-/);
});
