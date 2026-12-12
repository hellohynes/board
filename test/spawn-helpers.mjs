// Shared by the spawn tests: a fake claude, a temp world, temp git repos with fake remotes. Nothing here touches the real home folder, ~/.board or the network.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../lib/db.mjs';
import { createSpawner } from '../lib/spawn.mjs';

Object.assign(process.env, { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
export const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
export const wait = ms => new Promise(r => setTimeout(r, ms));
export const until = async (fn, ms = 10000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out'); await wait(30); } };

// A fake claude. It records its argv, working folder, environment and stdin per call (call-<pid>.rec and .stdin in `rec`), then prints realistic
// stream-json lines ending with a result message. Directives come from the task text: FAKE:sleep=<s>, FAKE:exit=<n>, FAKE:deny=<command> (a Bash
// permission denial), FAKE:denyfile=<path> (an Edit denial), FAKE:denysecret (a Bash denial whose command holds a bearer token), FAKE:mcpnotloaded (a result that starts with the line `MCP not loaded`). It honors --session-id and --resume.
export function writeFakeClaude(root) {
  const rec = join(root, 'rec'); mkdirSync(rec, { recursive: true });
  const bin = join(root, 'fake-claude');
  writeFileSync(bin, `#!/bin/sh
D='${rec}'
IN=$(cat)
R="$D/call-$$"
{ for a in "$@"; do printf 'ARG\\t%s\\n' "$a"; done; printf 'PWD\\t%s\\n' "$(pwd)"; env | sort | sed 's/^/ENV\\t/'; } > "$R.rec"
printf '%s' "$IN" > "$R.stdin"
prev=''; SID=''
for a in "$@"; do case "$prev" in --session-id|--resume) SID="$a";; esac; prev="$a"; done
SLEEP=$(printf '%s' "$IN" | sed -n 's/.*FAKE:sleep=\\([0-9][0-9]*\\).*/\\1/p' | head -1)
CODE=$(printf '%s' "$IN" | sed -n 's/.*FAKE:exit=\\([0-9][0-9]*\\).*/\\1/p' | head -1)
DENY=$(printf '%s' "$IN" | sed -n 's/.*FAKE:deny=\\(.*\\)$/\\1/p' | head -1)
DENYF=$(printf '%s' "$IN" | sed -n 's/.*FAKE:denyfile=\\(.*\\)$/\\1/p' | head -1)
MCP='[]'
for a in "$@"; do [ "$a" = '--mcp-config' ] && MCP='[{"name":"agent-board","status":"connected"}]'; done
printf '%s' "$IN" | grep -q 'FAKE:mcpfail' && [ "$MCP" != '[]' ] && MCP='[{"name":"agent-board","status":"failed"}]'
printf '{"type":"system","subtype":"init","cwd":"%s","session_id":"%s","mcp_servers":%s}\\n' "$(pwd)" "$SID" "$MCP"
printf '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"working"}]},"session_id":"%s"}\\n' "$SID"
[ -n "$SLEEP" ] && sleep "$SLEEP"
DEN='[]'
[ -n "$DENY" ] && DEN="[{\\"tool_name\\":\\"Bash\\",\\"tool_use_id\\":\\"toolu_fake\\",\\"tool_input\\":{\\"command\\":\\"$DENY\\"}}]"
[ -n "$DENYF" ] && DEN="[{\\"tool_name\\":\\"Edit\\",\\"tool_use_id\\":\\"toolu_fake\\",\\"tool_input\\":{\\"file_path\\":\\"$DENYF\\"}}]"
printf '%s' "$IN" | grep -q 'FAKE:denysecret' && DEN='[{"tool_name":"Bash","tool_use_id":"toolu_fake","tool_input":{"command":"curl -H \\"Authorization: Bearer abcdefghijklmnop1234567890\\" https://x"}}]'
RES="FAKE DONE $SID"
printf '%s' "$IN" | grep -q 'FAKE:mcpnotloaded' && RES='MCP not loaded\\nThe agent-board tools never appeared.'
printf '{"type":"result","subtype":"success","is_error":false,"result":"%s","session_id":"%s","permission_denials":%s,"num_turns":1,"terminal_reason":"completed"}\\n' "$RES" "$SID" "$DEN"
exit \${CODE:-0}
`);
  chmodSync(bin, 0o755);
  const calls = () => readdirSync(rec).filter(f => f.endsWith('.rec')).sort().map(f => {
    const lines = readFileSync(join(rec, f), 'utf8').split('\n'), env = {}, argv = [];
    let pwd = null;
    for (const l of lines) { const [k, ...v] = l.split('\t'); const val = v.join('\t'); if (k === 'ARG') argv.push(val); else if (k === 'PWD') pwd = val; else if (k === 'ENV') { const i = val.indexOf('='); env[val.slice(0, i)] = val.slice(i + 1); } }
    return { argv, pwd, env, stdin: readFileSync(join(rec, f.replace(/\.rec$/, '.stdin')), 'utf8') };
  });
  return { bin, calls };
}

const roots = [];
export const cleanup = () => { for (const r of roots) rmSync(r, { recursive: true, force: true }); };
const SAVED = {};
export const restoreEnv = () => { for (const [k, v] of Object.entries(SAVED)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };

// A world: temp board folder, database, sessions, streams, home, worktree root, herdr root. BOARD_* and CLAUDE_BIN point at temp paths.
export function world({ extra = {} } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'board-spawn-'))); roots.push(root);
  const w = { root, dir: join(root, 'board'), sessions: join(root, 'sessions'), streams: join(root, 'streams'), home: join(root, 'home'), wt: join(root, 'worktrees'), herdr: join(root, 'home', '.herdr', 'worktrees'), repos: join(root, 'repos') };
  for (const d of [w.dir, w.sessions, w.streams, join(w.dir, 'inbox'), w.home, w.wt, w.repos]) mkdirSync(d, { recursive: true });
  w.fake = writeFakeClaude(join(root, 'fake'));
  for (const [k, v] of Object.entries({ BOARD_DIR: w.dir, BOARD_DB: join(w.dir, 'board.db'), BOARD_SESSIONS: w.sessions, BOARD_STREAMS: w.streams, BOARD_WORKTREES: w.wt, CLAUDE_BIN: w.fake.bin, ...extra })) { if (!(k in SAVED)) SAVED[k] = process.env[k]; process.env[k] = v; }
  w.db = openDb(join(w.dir, 'board.db'));
  w.db.prepare("INSERT INTO streams (id, name, status) VALUES ('other', 'Other', 'active')").run();
  w.effort = (id = 'eff1') => w.db.prepare("INSERT OR IGNORE INTO efforts (id, stream_id, title, created_at, source) VALUES (?, NULL, ?, '2026-12-11T10:00:00.000Z', 'agent')").run(id, id);
  w.hold = (role, address) => w.db.prepare("INSERT INTO agents (role, address, name, registered_at, last_seen_at, status) VALUES (?, ?, 'test', '2026-12-11T10:00:00.000Z', '2026-12-11T10:00:00.000Z', 'active')").run(role, address);
  w.spawner = (o = {}) => createSpawner({ getDb: () => w.db, dir: w.dir, sessions: w.sessions, home: w.home, herdrRoot: w.herdr, pollMs: 40, killAfterMs: 300, ...o });
  // A repo (default branch main) with an origin remote that is only a URL: nothing is fetched.
  w.repo = (name, remote) => { const p = join(w.repos, name); mkdirSync(p, { recursive: true }); git(p, 'init', '-q', '-b', 'main'); writeFileSync(join(p, 'f.txt'), 'x'); git(p, 'add', 'f.txt'); git(p, 'commit', '-q', '-m', 'init'); if (remote) git(p, 'remote', 'add', 'origin', remote); return p; };
  // A worktree of `repo` under the worktree root, the way the board makes them: <root>/<repo>/<branch>.
  w.worktree = (repo, branch) => { const p = join(w.wt, repo.split('/').pop(), branch); mkdirSync(join(w.wt, repo.split('/').pop()), { recursive: true }); git(repo, 'worktree', 'add', '-q', p, '-b', branch, 'main'); return realpathSync(p); };
  w.link = (target, name) => { const p = join(w.wt, name); symlinkSync(target, p); return p; };
  return w;
}
export const settle = async (spawner, db, id, ms = 10000) => until(async () => { await spawner.tick(); const r = db.prepare('SELECT * FROM agent_runs WHERE id = ?').get(id); return r && r.status !== 'running' ? r : null; }, ms);
