// The model adapter: one prompt in, text and usage out. The model gets no tools and writes no files; it only returns text.
//   claude : claude -p --model <m> --effort <e> --tools "" ...        (uses the existing Claude Code login, no key)
//   codex  : codex exec -m <m> -c model_reasoning_effort=<e> -s read-only ...   (uses the existing Codex login; its config and rules are ignored)
//   command: any argv that reads the prompt on stdin and prints the reply (tests use a fake one)
// Credentials are never read here: the CLIs find their own login. Arguments go straight to execFile (no shell).
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from './hc.mjs';

// cfg.system replaces it for another writer (the Now-panel summary) that uses this same path.
const SYSTEM = 'You write short card text for a work board. Output one JSON object and nothing else: no code fence, no comments.';

export function buildCommand(cfg, outFile) {
  if (cfg.provider === 'claude') return { cmd: process.env.CLAUDE_BIN || 'claude', args: ['-p', '--model', cfg.model, '--effort', cfg.effort, '--tools', '', '--setting-sources', '', '--disable-slash-commands', '--strict-mcp-config', '--no-session-persistence', '--system-prompt', cfg.system || SYSTEM, '--output-format', 'json'] };
  if (cfg.provider === 'codex') return { cmd: process.env.CODEX_BIN || 'codex', args: ['exec', '-m', cfg.model, '-c', `model_reasoning_effort="${cfg.effort}"`, '-s', 'read-only', '--skip-git-repo-check', '--ephemeral', '--ignore-rules', '--ignore-user-config', '--json', '-o', outFile, '-'] };
  if (cfg.provider === 'command') return { cmd: cfg.command[0], args: cfg.command.slice(1) };
  throw new Error('unknown provider ' + cfg.provider);
}
function parseClaude(stdout) {
  let d; try { d = JSON.parse(stdout); } catch (e) { throw new Error('claude printed no JSON'); }
  if (d.is_error || d.subtype && /error/.test(d.subtype)) throw new Error(String(d.result || d.subtype || 'claude error').slice(0, 200));
  const u = d.usage || {};
  return { text: String(d.result || ''), inTok: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0), outTok: u.output_tokens || 0, cost: typeof d.total_cost_usd === 'number' ? d.total_cost_usd : null };
}
function parseCodex(stdout, outFile) {
  let msg = null, usage = null, fail = null;
  for (const l of stdout.split('\n')) {
    let e; try { e = JSON.parse(l); } catch (x) { continue; }
    if (e.type === 'item.completed' && e.item && e.item.type === 'agent_message') msg = e.item.text;
    else if (e.type === 'turn.completed') usage = e.usage;
    else if (e.type === 'turn.failed' || e.type === 'error') fail = (e.error && e.error.message) || e.message || 'codex failed';
  }
  if (msg === null && outFile && existsSync(outFile)) msg = readFileSync(outFile, 'utf8');
  if (msg === null) throw new Error(String(fail || 'codex returned no message').slice(0, 200));
  return { text: msg, inTok: usage ? usage.input_tokens || 0 : 0, outTok: usage ? (usage.output_tokens || 0) : 0, cost: null }; // Codex reports tokens, not dollars
}
// -> { text, inTok, outTok, cost (dollars or null), ms }. Throws an Error with a short message on any failure.
export async function callModel(cfg, prompt, { runner = run, cwd } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'board-scribe-')); // an empty folder: the model sees no project files
  const outFile = join(work, 'last.txt'), t0 = Date.now();
  try {
    const { cmd, args } = buildCommand(cfg, outFile);
    const r = await runner(cmd, args, { input: prompt, timeout: (cfg.timeoutSeconds || 90) * 1000, cwd: cwd || work });
    if (!r.ok && cfg.provider !== 'codex') throw new Error(r.error || `${cmd} failed`);
    let out;
    if (cfg.provider === 'claude') out = parseClaude(r.stdout);
    else if (cfg.provider === 'codex') { if (!r.ok && !r.stdout) throw new Error(r.error || 'codex failed'); out = parseCodex(r.stdout, outFile); }
    else out = { text: r.stdout, inTok: 0, outTok: 0, cost: null };
    return { ...out, ms: Date.now() - t0 };
  } finally { try { rmSync(work, { recursive: true, force: true }); } catch (e) { /* temp */ } }
}
