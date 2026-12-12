// Board-started agents (step 5b): headless `claude -p` workers the board launches, watches and wakes. See SPEC.md "Spawn and wake".
//  - spawn_agent: a profile and a task, never a command. The task goes to the process on stdin from a file in the run folder; the command is built here.
//  - The process runs detached through a tiny wrapper that writes its exit code to a file, so a board restart loses nothing: start() reconciles.
//  - The environment is explicit (PATH, HOME, USER, TMPDIR, LANG, and CLAUDE_CONFIG_DIR for the Ada login only): nothing is inherited from the board.
//  - A run that ends is recorded, its final result goes to the spawner's inbox, and a permission it lacked becomes a card for the user.
//  - A finished run is woken by `claude -p --resume <its session>` with the message on stdin. The board only ever resumes sessions in agent_runs.
// Nothing here removes a worktree, edits a Claude settings file, or types into a terminal.
import { spawn as nodeSpawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { holderOf, validAddress, validRole } from './agents.mjs';
import { effortEvent, markRead, messageRows, RUN_ID, resolveEffort, sendMessage } from './contract.mjs';
import { frame, NOT_FROM_USER } from './inboxhook.mjs';
import { secretIn } from './guard.mjs';
import { git } from './gitq.mjs';
import { checkRunFolder, isHomeOrAncestor, realOf } from './folders.mjs';
import { loginDir, resolveLogin } from './login.mjs';
import { readSpawnSettings } from './spawnsettings.mjs';
import { blockKey, denialsOf, exactWhat, REPEAT_AT, ruleFor } from './runperms.mjs';
import { raiseRunCard } from './runcards.mjs';
import { postReport } from './reports.mjs';
import { mcpNotLoaded } from './reportinbox.mjs';
import { procIdentity, sameProcess } from './procid.mjs';
import { streamReachedTask } from './stuckstart.mjs';

export const PROFILES = {
  worker: ['--model', 'claude-sonnet-5-5'],
  'worker-light': ['--model', 'claude-haiku-5-5', '--effort', 'low'],
  'worker-review': ['--model', 'claude-opus-5-5', '--effort', 'high'],
};
const OUTPUT = ['--output-format', 'stream-json', '--verbose'];
export const startArgs = (profile, session) => [...PROFILES[profile], '-p', ...OUTPUT, '--session-id', session];
export const resumeArgs = (profile, session) => [...PROFILES[profile], '-p', '--resume', session, ...OUTPUT];
// "$@" is the command; < task.txt is the task on stdin. The exit code lands in <run folder>/exit (moved into place, so a half-written file is never read).
const WRAPPER = 'd="$1"; shift; "$@" < "$d/task.txt" > "$d/out.jsonl" 2> "$d/err.log"; echo $? > "$d/exit.tmp" && mv "$d/exit.tmp" "$d/exit"';
const MAX_TASK = 20000;
// What the worker is told before its task: who it is on the board and how to reach the agent that started it. The task follows the line of dashes unchanged.
export const PREAMBLE_END = '---';
export const preamble = ({ id, session, spawnedBy, effort, mcp = false }) => [
  `You are board run ${id} (Claude session ${session}), started by ${spawnedBy} on the effort "${effort}". ${mcp ? "The board's MCP server (agent-board) is connected." : "The board's MCP tools are not connected in this run, so you cannot message other agents yourself."}`,
  ...(mcp ? [
    `- Messages for you arrive at the end of a turn, or read them with check_inbox (run="${id}").`,
    `- To tell ${spawnedBy} something, call send_message with to="${spawnedBy}", from="run:${id}", effort="${effort}". Your final reply is sent to it for you when you end, so use send_message only for a question or a note on the way.`,
  ] : [
    `- Your final reply is sent to ${spawnedBy} for you when you end.`,
  ]),
  `- Do not use hc to message another agent.`,
  PREAMBLE_END,
].join('\n');
// The board's MCP for a run: a config file in the run folder (the login's own MCP servers still load) and the two messaging tools pre-approved on the command line, so a worker can reach its spawner without a settings edit.
export const MCP_TOOLS = 'mcp__agent-board__check_inbox,mcp__agent-board__send_message';
export const mcpArgs = runDir => ['--mcp-config', join(runDir, 'mcp.json'), '--allowedTools', MCP_TOOLS];
// The init line of a run's stream names each MCP server and whether it connected. -> the status of agent-board, or null when it is not in the line.
export function mcpStatus(runDir) {
  const { text } = (() => { try { const fd = openSync(join(runDir, 'out.jsonl'), 'r'); try { const buf = Buffer.alloc(512 * 1024), n = readSync(fd, buf, 0, buf.length, 0); return { text: buf.toString('utf8', 0, n) }; } finally { closeSync(fd); } } catch { return { text: '' }; } })();
  for (const line of text.split('\n')) {
    if (!line.includes('"mcp_servers"')) continue;
    try { const j = JSON.parse(line); if (j.type === 'system' && j.subtype === 'init') return (j.mcp_servers || []).find(m => m.name === 'agent-board')?.status || null; } catch { /* a cut or non-JSON line */ }
  }
  return null;
}

const oneLine = (s, n = 200) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const err = error => ({ ok: false, error });
// The run's process, by pid AND recorded identity (start time and command line): a pid that now belongs to something else is neither alive nor signalled.
const state = run => (run.pid ? sameProcess(run.pid, { start: run.pid_start, command: run.pid_command }) : 'gone');
const alive = run => { const s = state(run); return s === 'same' || s === 'unverified'; };
// Signals the run's process group only when the process is verifiably the one the board started.
const killGroup = (run, sig) => {
  if (state(run) !== 'same') return false;
  try { process.kill(-run.pid, sig); return true; } catch { try { process.kill(run.pid, sig); return true; } catch { return false; } }
};
const tail = (file, bytes) => {
  try {
    const size = statSync(file).size, fd = openSync(file, 'r');
    try { const len = Math.min(size, bytes), buf = Buffer.alloc(len); readSync(fd, buf, 0, len, size - len); return { text: buf.toString('utf8'), cut: size > bytes }; } finally { closeSync(fd); }
  } catch { return { text: '', cut: false }; }
};
// The final `result` message of a run's stream-json output (the last line with type "result"). -> { found, text, isError, subtype, denials }.
export function readResult(runDir) {
  const { text, cut } = tail(join(runDir, 'out.jsonl'), 1024 * 1024);
  const lines = text.split('\n'); if (cut) lines.shift();
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].includes('"type":"result"')) continue;
    try {
      const o = JSON.parse(lines[i]);
      if (o && o.type === 'result') return { found: true, text: typeof o.result === 'string' ? o.result : '', isError: !!o.is_error, subtype: o.subtype || null, denials: denialsOf(o) };
    } catch { /* a cut line: keep looking */ }
  }
  return { found: false, text: '', isError: false, subtype: null, denials: [] };
}
export const errTail = (runDir, n = 600) => { const t = tail(join(runDir, 'err.log'), 4096).text.trim(); return t.length > n ? '…' + t.slice(-n) : t; };

// Deletes the registration of a worktree this call half-made: the folder <common dir>/worktrees/<name> whose `gitdir` file names <path>/.git. Only that one entry; other worktrees, even ones whose folder is missing, are left alone.
async function dropWorktreeEntry(repo, path) {
  const common = await git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']); if (!common.ok || !common.out) return;
  const root = join(common.out, 'worktrees');
  let names = []; try { names = readdirSync(root); } catch { return; }
  for (const n of names) {
    try { if (readFileSync(join(root, n, 'gitdir'), 'utf8').trim() === join(path, '.git')) rmSync(join(root, n), { recursive: true, force: true }); } catch { /* not ours or already gone */ }
  }
}

export function createSpawner({
  getDb, dir, sessions, home = homedir(), herdrRoot = join(home, '.herdr', 'worktrees'), env = process.env,
  mcpUrl = () => null, worktreeTimeoutMs = 5 * 60 * 1000, now = () => new Date(), pollMs = 3000, killAfterMs = 10000, onChange = () => {}, log = () => {},
}) {
  const db = () => getDb() || null;
  const settings = () => readSpawnSettings(db(), { env, home });
  const runsDir = () => join(dir, 'runs');
  const row = id => db().prepare('SELECT * FROM agent_runs WHERE id = ?').get(String(id));
  const runningCount = () => Number(db().prepare("SELECT COUNT(*) AS n FROM agent_runs WHERE status = 'running'").get().n);
  const runOut = r => ({ id: r.id, effort: r.effort_id, profile: r.profile, status: r.status, cwd: r.cwd, session: r.session_id, pid: r.pid, exitCode: r.exit_code, spawnedBy: r.spawned_by, login: r.login, parentRun: r.parent_run, startedAt: r.started_at, endedAt: r.ended_at, runDir: r.run_dir, note: r.note, summary: r.summary });

  // ---- who may ask: an ACTIVE agents row must match role and address; chief:* may act on any effort, a lead only on its own.
  function checkCaller({ role, address }, { effortId = null, run = null }) {
    const r = String(role || '').trim().toLowerCase();
    if (!validRole(r)) return err('role must be chief:dialpad, chief:ada or lead:<effort>: the role you hold, registered with start_effort');
    if (!validAddress(address)) return err('address must be the address you registered with start_effort (a terminal address such as t19b, or any short name)');
    const h = holderOf(db(), r);
    if (!h || h.address !== address) return err(`${r} is not held by ${address} right now. Call start_effort with your role and address first`);
    if (r.startsWith('lead:')) {
      const own = resolveEffort(db(), r.slice(5));
      if (run ? r !== run.spawned_by : own !== effortId) return err(run ? `only the agent that started run ${run.id} (${run.spawned_by}) or a chief may stop it` : `${r} may only start agents for its own effort, not ${effortId}`);
    }
    return { ok: true, role: r };
  }

  // ---- the decision cards the run machinery raises
  const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  function raiseLoginCard({ effort, where, why, ticket }) {
    const reason = why.why === 'no-remote' ? `${why.message}, so the board cannot tell which login to use` : why.message;
    const key = createHash('sha1').update(`${effort}|${where}|${why.why}|${ticket || ''}`).digest('hex').slice(0, 8);
    const other = why.repo ? (why.repo === 'ada' ? 'dialpad' : 'ada') : null;
    const options = why.why === 'mismatch'
      ? [{ id: why.repo, label: `Use the repo's login (${why.repo})`, detail: `Run in ${where} as ${why.repo}.` }, { id: other, label: `Use the other login (${other})`, detail: `Run as ${other}, as the ticket says.` }, { id: 'cancel', label: 'Cancel', detail: 'Do not start this agent.' }]
      : [{ id: 'dialpad', label: 'Use the Dialpad login', detail: 'Run with ~/.claude.' }, { id: 'ada', label: 'Use the Ada login', detail: 'Run with ~/.claude-ada.' }, { id: 'cancel', label: 'Cancel', detail: 'Do not start this agent.' }];
    const made = raiseRunCard(db(), { effort, folder: `login-${slug(effort)}-${key}`, title: 'Which login should this agent use?', sessions, dir, now: now(),
      summary: `**The board did not start an agent: it cannot pick a login without guessing.**\n- **What disagreed:** ${reason}.\n- **Folder:** ${where}.\n- **Options:** use the repo's login, use the other one, or cancel.\n- **After you answer:** the agent that asked calls spawn_agent again with this card as decision.`,
      decisions: [{ id: 'login', title: 'Login', question: `Which login should the agent in ${where} use?`, type: 'choice', status: 'open', options }] });
    return made;
  }
  // The user's answer on a login card of this effort: 'dialpad' | 'ada' | 'cancel' | null while still open.
  function loginAnswer(cardId, effortId) {
    const t = db().prepare('SELECT effort_id FROM tasks WHERE id = ?').get(String(cardId));
    if (!t || t.effort_id !== effortId || !/^decision:[\d-]+\/login-/.test(String(cardId))) return { error: `${String(cardId).slice(0, 100)} is not a login decision on ${effortId}` };
    const d = db().prepare("SELECT answer FROM decisions WHERE task_id = ? AND question_id = 'login'").get(String(cardId));
    if (!d || !d.answer) return { open: true };
    let a; try { a = JSON.parse(d.answer); } catch { a = null; }
    return a && ['dialpad', 'ada', 'cancel'].includes(a.option) ? { answer: a.option } : { open: true };
  }

  // ---- the process
  function envFor(login) {
    // The default login sets no CLAUDE_CONFIG_DIR: Claude Code keys its Keychain entry on that variable, so an explicit ~/.claude reads a different, stale entry ("OAuth session expired") than the one a plain claude uses.
    const e = { PATH: settings().path, HOME: home, USER: env.USER || userInfo().username, TMPDIR: env.TMPDIR || '/tmp', LANG: env.LANG || 'en_US.UTF-8' };
    if (login === 'ada') e.CLAUDE_CONFIG_DIR = loginDir(login, home);
    return e;
  }
  // A run is an agent on the board: role run:<id> at address run:<id> (what board_agents lists and check_inbox run=<id> reads), gone when the run ends.
  const registerRunAgent = ({ id, effortId, profile, session, at }) => db().prepare("INSERT INTO agents (role, address, name, session, effort, registered_at, last_seen_at, status, note) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 'board-started run')")
    .run(`run:${id}`, `run:${id}`, `${profile} ${effortId}`, session, effortId, at, at);
  const closeRunAgent = id => db().prepare("UPDATE agents SET status = 'gone' WHERE role = ? AND status = 'active'").run(`run:${id}`);
  // Writes the run folder and the row, then starts the process. -> { ok, run } or { ok: false, error } (the row is then marked failed).
  function launch({ id, effortId, profile, cwd, session, login, spawnedBy, ticket = null, parentRun = null, taskText, summary, args }) {
    if (runningCount() >= settings().maxRuns) return err(`${runningCount()} runs are already running (the limit is ${settings().maxRuns}, a board setting)`); // checked again here, with no await before the insert
    const runDir = join(runsDir(), id); mkdirSync(runDir, { recursive: true, mode: 0o700 });
    writeFileSync(join(runDir, 'task.txt'), taskText, { mode: 0o600 });
    const url = mcpUrl();
    if (url) { writeFileSync(join(runDir, 'mcp.json'), JSON.stringify({ mcpServers: { 'agent-board': { type: 'http', url } } }, null, 2) + '\n', { mode: 0o600 }); args = [...args, ...mcpArgs(runDir)]; }
    const at = now().toISOString();
    writeFileSync(join(runDir, 'meta.json'), JSON.stringify({ id, effort: effortId, profile, session, cwd, login, spawnedBy, parentRun, startedAt: at, command: [settings().claudeBin, ...args] }, null, 2) + '\n');
    db().prepare(`INSERT INTO agent_runs (id, effort_id, profile, summary, task_file, cwd, session_id, status, spawned_by, login, ticket, parent_run, started_at, run_dir)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?)`).run(id, effortId, profile, oneLine(summary, 200), join(runDir, 'task.txt'), cwd, session, spawnedBy, login, ticket, parentRun, at, runDir);
    registerRunAgent({ id, effortId, profile, session, at });
    const fail = message => {
      closeRunAgent(id);
      db().prepare("UPDATE agent_runs SET status = 'failed', ended_at = ?, note = ? WHERE id = ? AND status = 'running'").run(now().toISOString(), oneLine(message, 300), id);
      return err(`the process could not be started: ${oneLine(message, 200)}`);
    };
    let child;
    try {
      child = nodeSpawn('/bin/sh', ['-c', WRAPPER, 'sh', runDir, settings().claudeBin, ...args], { cwd, env: envFor(login), detached: true, stdio: 'ignore' });
    } catch (e) { return fail(e.message); }
    child.on('error', e => { log('run', id, 'could not start:', e.message); closeRunAgent(id); db().prepare("UPDATE agent_runs SET status = 'failed', ended_at = ?, note = ? WHERE id = ? AND status = 'running'").run(now().toISOString(), oneLine(e.message, 300), id); onChange(); });
    child.unref();
    if (!child.pid) return fail('no process id');
    const ident = procIdentity(child.pid) || {};
    db().prepare('UPDATE agent_runs SET pid = ?, pid_start = ?, pid_command = ? WHERE id = ?').run(child.pid, ident.start || null, ident.command || null, id);
    return { ok: true, run: row(id) };
  }
  const newId = () => 'r-' + randomUUID().replace(/-/g, '').slice(0, 8);

  // ---- spawn_agent
  async function spawn(a = {}) {
    if (!db()) return err('the board store is not available');
    const effortId = resolveEffort(db(), oneLine(a.effort, 120));
    if (!effortId) return err(`no effort ${oneLine(a.effort, 60) || '(none)'}: start_effort creates one`);
    const who = checkCaller(a, { effortId }); if (!who.ok) return who;
    const profile = String(a.profile || '');
    if (!PROFILES[profile]) return err(profile === 'stream-lead' ? 'stream-lead is not spawnable: leads and chiefs stay interactive' : 'profile must be worker, worker-light or worker-review');
    const task = typeof a.task === 'string' ? a.task.trim() : '';
    if (!task) return err('task is required: the text the worker starts with');
    if (task.length > MAX_TASK) return err(`task is ${task.length} characters; at most ${MAX_TASK}. Put the detail in a file in the repo and name it`);
    const secret = secretIn(task); if (secret) return err(`the task contains ${secret}`);
    const cfg = settings();
    if (runningCount() >= cfg.maxRuns) return err(`${runningCount()} runs are already running (the limit is ${cfg.maxRuns}, a board setting). Wait for one to end or stop one with stop_agent`);
    if (a.worktree && (a.repo || a.branch)) return err('give repo and branch, or worktree, not both');
    if (!a.worktree && !(a.repo && a.branch)) return err('give repo and branch (the board creates the worktree) or an existing worktree');

    // 1. The folder the process will run in, and the repo to ask the login of.
    let cwd = null, repoDir = null, make = null;
    for (const k of ['worktree', 'repo']) if (a[k] && !isAbsolute(String(a[k]))) return err(`${k} must be a full path, not ${oneLine(a[k], 80)}`);
    if (a.worktree) {
      const chk = await checkRunFolder(a.worktree, { settings: cfg, home, herdrRoot }); if (!chk.ok) return err(chk.error);
      cwd = repoDir = chk.path;
    } else {
      const repo = realOf(String(a.repo));
      if (!repo) return err(`${oneLine(a.repo, 120)} does not exist`);
      if (isHomeOrAncestor(repo, home)) return err(`${repo} is your home folder or a folder above it: an unattended agent never runs there`);
      const top = await git(repo, ['rev-parse', '--show-toplevel']);
      if (!top.ok || realOf(top.out) !== repo) return err(`${repo} is not the top folder of a git repo`);
      const branch = String(a.branch).trim();
      if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/.test(branch) || branch.includes('..') || !(await git(null, ['check-ref-format', '--branch', branch])).ok) return err(`${oneLine(branch, 80)} is not a usable branch name`);
      let base = a.base ? String(a.base).trim() : null;
      if (base && (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/.test(base) || base.includes('..'))) return err(`${oneLine(base, 80)} is not a usable base ref`);
      if (!base) {
        const head = await git(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']);
        base = head.ok && head.out ? head.out : null;
        for (const c of base ? [] : ['main', 'master']) if ((await git(repo, ['rev-parse', '--verify', '-q', c])).ok) { base = c; break; }
        if (!base) base = 'HEAD';
      }
      repoDir = repo; make = { repo, branch, base, path: join(cfg.worktreeRoot, basename(repo), branch.replace(/\//g, '-')) };
      if (isHomeOrAncestor(cfg.worktreeRoot, home)) return err(`the worktree folder ${cfg.worktreeRoot} is your home folder or a folder above it. Pick another in the board settings`);
      if (existsSync(make.path)) return err(`${make.path} already exists: pass it as worktree, or pick another branch`);
    }

    // 2. The login: the repo's remote org, cross-checked with the ticket. Never guessed.
    let login = null;
    const found = await resolveLogin(repoDir, a.ticket);
    if (found.ok) login = found.login;
    else if (a.decision) {
      const d = loginAnswer(a.decision, effortId);
      if (d.error) return err(d.error);
      if (d.open) return err(`decision ${a.decision} is still open: the user has not answered it`);
      if (d.answer === 'cancel') return err('the user cancelled this agent on the login decision');
      login = d.answer;
    } else {
      const made = raiseLoginCard({ effort: effortId, where: repoDir, why: found, ticket: a.ticket });
      if (!made.ok) return err(`${found.message}; and the decision for the user could not be raised: ${made.error}`);
      onChange();
      return err(`not started: ${found.message}. A decision for the user is on the board (${made.id}${made.existing ? ', already open' : ''}). Once it is answered, call spawn_agent again with decision=${made.id}`);
    }

    // 3. Create the worktree (never removed by the board), then check it like any other folder.
    if (make) {
      mkdirSync(join(cfg.worktreeRoot, basename(make.repo)), { recursive: true });
      // A big repo can take minutes. If the add fails or is cut off, git can leave the branch it made, a half-made folder and a worktree entry; undo only what this call made.
      const branchExisted = (await git(make.repo, ['rev-parse', '--verify', '-q', `refs/heads/${make.branch}`])).ok;
      const added = await git(make.repo, ['worktree', 'add', make.path, '-b', make.branch, make.base], { timeout: worktreeTimeoutMs });
      if (!added.ok) {
        try { if (existsSync(make.path)) rmSync(make.path, { recursive: true, force: true }); } catch (e) { log('worktree', make.path, 'partial folder not removed:', e.message); }
        await dropWorktreeEntry(make.repo, make.path);
        if (!branchExisted) await git(make.repo, ['branch', '-D', make.branch]);
        return err(added.timedOut ? `git took longer than ${Math.round(worktreeTimeoutMs / 1000)} s to create the worktree and was stopped; the branch and the half-made folder were removed. Try again, or make the worktree yourself and pass it as worktree` : `git could not create the worktree: ${oneLine(added.err, 240)}`);
      }
      const chk = await checkRunFolder(make.path, { settings: cfg, home, herdrRoot });
      if (!chk.ok) return err(`the worktree was created at ${make.path}, but it is not a folder an unattended agent may use: ${chk.error}`);
      cwd = chk.path;
    }

    // 4. Start it.
    const id = newId(), session = randomUUID();
    const started = launch({ id, effortId, profile, cwd, session, login, spawnedBy: who.role, ticket: a.ticket ? String(a.ticket).trim().toUpperCase() : null, taskText: preamble({ id, session, spawnedBy: who.role, effort: effortId, mcp: !!mcpUrl() }) + '\n' + task + '\n', summary: task, args: startArgs(profile, session) });
    if (!started.ok) return started;
    if (found.ok) db().prepare('UPDATE efforts SET area = ? WHERE id = ?').run(found.login, effortId);
    effortEvent(db(), { effort: effortId, kind: 'agent', actor: who.role, facts: `Run ${id} started: ${profile}, ${login} login, in ${cwd}`, refs: { run: id, profile, login }, now: now() });
    onChange();
    return { ok: true, id, session, pid: started.run.pid, cwd, login, profile, effort: effortId, runDir: started.run.run_dir, createdWorktree: make ? make.path : null };
  }

  // ---- a run ends
  // Records the end once (the UPDATE only changes a row that is still running), then tells the effort and the spawner.
  async function finalize(run, { code = null, why = null, stopped = false } = {}) {
    const res = stopped ? { found: false, text: '', denials: [] } : readResult(run.run_dir);
    let status = stopped ? 'stopped' : code === 0 ? 'finished' : 'failed';
    if (!stopped && res.denials.length) status = 'blocked';
    const text = oneLine(res.text, 1500), setupFailure = !stopped && mcpNotLoaded(res.text) ? String(res.text).trim() : null;
    if (!stopped) {
      const upd = db().prepare("UPDATE agent_runs SET status = ?, exit_code = ?, ended_at = ?, result = ?, note = COALESCE(?, note) WHERE id = ? AND status = 'running'").run(status, code, now().toISOString(), text || null, why ? oneLine(why, 300) : null, run.id);
      if (Number(upd.changes) !== 1) return;
    }
    const r = row(run.id);
    await ended(r, { ...res, status, text, setupFailure });
  }
  async function ended(r, res) {
    const effort = r.effort_id, d = db();
    closeRunAgent(r.id);
    // The preamble promised the board's MCP; the init line says whether it held.
    if (existsSync(join(r.run_dir, 'mcp.json'))) {
      const st = mcpStatus(r.run_dir);
      if (st !== 'connected') { d.prepare("UPDATE agent_runs SET note = ? WHERE id = ?").run(oneLine([r.note, `the agent-board MCP was not connected (${st || 'not in the init line'})`].filter(Boolean).join('; '), 300), r.id); r = row(r.id); }
    }
    const detail = r.status === 'stopped' ? `stopped${r.note ? `: ${r.note}` : ''}` : r.status === 'failed' ? `failed (exit ${r.exit_code === null ? 'unknown' : r.exit_code})${res.text ? `: ${res.text}` : errTail(r.run_dir, 300) ? `: ${errTail(r.run_dir, 300)}` : r.note ? `: ${r.note}` : ''}` : r.status === 'blocked' ? 'stopped for a permission it does not have' : `finished${res.text ? `: ${res.text}` : ''}`;
    effortEvent(d, { effort, kind: r.status === 'finished' ? 'agent' : 'note', actor: `run:${r.id}`, facts: `Run ${r.id} (${r.profile}) ${detail}`, refs: { run: r.id, status: r.status }, now: now() });
    let card = null;
    if (r.status === 'blocked') card = blocked(r, res.denials);
    // The worker's first result line `MCP not loaded` says its MCP never connected: a setup failure, as a fail report on the effort (the same card the report inbox makes).
    if (res.setupFailure) {
      const made = postReport(d, { effort, title: 'Setup failure', verdict: 'fail', body: `Run ${r.id} (${r.profile}) ended with \`MCP not loaded\` as the first line of its result.\n\n${res.setupFailure}`, sessions, dir, now: now() });
      if (!made.ok) log('run', r.id, 'setup-failure card not raised:', made.error);
    }
    const line = r.status === 'blocked' ? `Run ${r.id} (${r.profile}) needs a permission it does not have: ${res.denials.slice(0, 3).map(x => exactWhat(x)).join('; ')}.${card ? ` A card is on the board for the user (${card}).` : ''} Do not retry it until the user answers.` : `Run ${r.id} (${r.profile}) ${detail}`;
    if (r.spawned_by) {
      let text = oneLine(line, 3900); if (secretIn(text)) text = `Run ${r.id} (${r.profile}) ${r.status}. The result text is withheld because it holds a credential-like string; read ${join(r.run_dir, 'out.jsonl')}.`;
      const sent = sendMessage(d, { to: r.spawned_by, text, from: `run:${r.id}`, effort, dir, now: now() });
      if (!sent.ok) log('run', r.id, 'end message not sent:', sent.error);
    }
    onChange();
    // A message stored while it ran and not yet handed over: wake the session with it now (the Stop hook can no longer deliver it).
    const waiting = messageRows(d, [`run:${r.id}`], 50);
    if (waiting.length) { const w = await wake(r, waiting); if (!w.ok) log('run', r.id, 'could not be woken with its stored messages:', w.error); }
  }

  // ---- permissions a run lacked
  function blocked(r, denials) {
    const d = db(), items = denials.slice(0, 5), at = now().toISOString();
    for (const x of items) d.prepare('INSERT INTO run_blocks (run_id, effort_id, key, tool, input, login, at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(r.id, r.effort_id, blockKey(x), x.tool, oneLine(JSON.stringify(x.input), 600), r.login, at);
    const wanted = items.map(x => { const t = exactWhat(x); return secretIn(t) ? `${x.tool}: (withheld: it holds a credential-like string; see ${join(r.run_dir, 'out.jsonl')})` : t; });
    const made = raiseRunCard(d, { effort: r.effort_id, folder: `run-${r.id}-blocked`, title: `A worker stopped for a permission (${r.id})`, sessions, dir, now: now(),
      summary: `**A worker stopped: it needed a permission it does not have.**\n- **Run:** ${r.id} (${r.profile}), ${r.login} login.\n- **Wanted:** ${wanted.length === 1 ? 'one thing, shown below exactly' : `${wanted.length} things, shown below exactly`}.\n- **Not done:** the board did not allow it and changed no settings.`,
      blocks: [{ id: 'wanted', type: 'markdown', title: 'Exactly what it wanted', text: wanted.map(w => '```\n' + w.replace(/```/g, "'''") + '\n```').join('\n\n') }],
      decisions: [{ id: 'leave', title: 'Leave it', question: 'The run stays blocked. Turn this on to confirm you will deal with it yourself (allow it in your settings, or do it by hand). The board does not re-run it for you yet.', type: 'toggle', status: 'open' }] });
    if (made.ok) { d.prepare('UPDATE agent_runs SET blocked_card = ? WHERE id = ?').run(made.id, r.id); }
    else log('run', r.id, 'permission card not raised:', made.error);
    for (const key of new Set(items.map(blockKey))) repeated(key, r);
    return made.ok ? made.id : null;
  }
  // The same key blocking runs REPEAT_AT times: one decision proposing a settings rule, once per key. The board never adds the rule.
  function repeated(key, r) {
    const d = db();
    const n = Number(d.prepare('SELECT COUNT(DISTINCT run_id) AS n FROM run_blocks WHERE key = ?').get(key).n);
    if (n < REPEAT_AT || d.prepare('SELECT 1 FROM block_rules WHERE key = ?').get(key)) return;
    const rule = ruleFor(key), file = r.login === 'ada' ? '~/.claude-ada/settings.json' : '~/.claude/settings.json';
    const made = raiseRunCard(d, { effort: r.effort_id, folder: `rule-${slug(key)}-${createHash('sha1').update(key).digest('hex').slice(0, 6)}`, title: `Allow ${rule} for workers?`, sessions, dir, now: now(),
      summary: `**The same permission has blocked workers ${n} times.**\n- **Blocked:** ${key}.\n- **Proposed rule:** \`${rule}\`, under permissions.allow.\n- **File:** ${file} (the login of the latest blocked run).\n- **The board never edits it:** you add the rule yourself if you agree.`,
      decisions: [{ id: 'rule', title: 'Settings rule', question: `Add ${rule} to ${file}?`, type: 'choice', status: 'open', recommended: 'later',
        options: [{ id: 'add', label: 'I will add it', detail: 'You edit the settings file yourself.' }, { id: 'later', label: 'Not now', detail: 'Keep stopping these runs for you.' }] }] });
    if (made.ok) d.prepare('INSERT INTO block_rules (key, card_id, raised_at) VALUES (?, ?, ?)').run(key, made.id, now().toISOString());
    else log('rule decision for', key, 'not raised:', made.error);
  }

  // ---- watching
  // One look at a run the table says is running: the exit file, the process, the time cap.
  async function refresh(run) {
    if (run.status === 'stopped') { if (alive(run) && run.ended_at && now() - new Date(run.ended_at) >= killAfterMs) killGroup(run, 'SIGKILL'); return; }
    if (run.status !== 'running') return;
    const exitFile = join(run.run_dir, 'exit'), readExit = () => { try { const n = parseInt(readFileSync(exitFile, 'utf8'), 10); return Number.isNaN(n) ? null : n; } catch { return null; } };
    let code = readExit();
    if (code !== null) return finalize(run, { code });
    if (!alive(run)) { code = readExit(); return code !== null ? finalize(run, { code }) : finalize(run, { code: null, why: 'the process ended without writing an exit code' }); }
    if (now() - new Date(run.started_at) > settings().runMinutes * 60000) return stopRun(run, `time limit of ${settings().runMinutes} minutes reached`);
  }
  async function stopRun(run, why) {
    const upd = db().prepare("UPDATE agent_runs SET status = 'stopped', ended_at = ?, note = ? WHERE id = ? AND status = 'running'").run(now().toISOString(), oneLine(why, 300), run.id);
    if (Number(upd.changes) !== 1) return false;
    killGroup(run, 'SIGTERM');
    const t = setTimeout(() => { if (alive(run)) killGroup(run, 'SIGKILL'); }, killAfterMs); if (t.unref) t.unref();
    await finalize(run, { stopped: true });
    return true;
  }
  let ticking = null, timer = null;
  function tick() {
    if (ticking) return ticking;
    ticking = (async () => {
      if (!db()) return;
      const recently = new Date(now() - 10 * 60000).toISOString(); // a stopped run is watched only until its process is gone, and for ten minutes at most
      for (const r of db().prepare("SELECT * FROM agent_runs WHERE status = 'running' OR (status = 'stopped' AND ended_at > ?) ORDER BY started_at").all(recently)) {
        if (r.status === 'stopped' && !alive(r)) continue;
        try { await refresh(r); } catch (e) { log('run', r.id, 'check failed:', e.message); }
      }
    })().finally(() => { ticking = null; });
    return ticking;
  }
  const start = () => { tick(); timer = setInterval(() => { tick(); }, pollMs); if (timer.unref) timer.unref(); }; // the first pass reconciles runs that ended while the board was down
  const close = () => { clearInterval(timer); timer = null; return ticking || Promise.resolve(); };

  // ---- stop_agent
  async function stop(a = {}) {
    if (!db()) return err('the board store is not available');
    const run = row(oneLine(a.id, 40)); if (!run) return err(`no run ${oneLine(a.id, 40) || '(none)'}`);
    const who = checkCaller(a, { run }); if (!who.ok) return who;
    await refresh(run);
    const now1 = row(run.id);
    if (now1.status !== 'running') return err(`run ${run.id} is already ${now1.status}`);
    await stopRun(now1, `stopped by ${who.role}`);
    onChange();
    return { ok: true, id: run.id, status: 'stopped' };
  }

  // ---- board_runs
  function list({ id = null, effort = null, status = null, limit = 20 } = {}) {
    if (!db()) return err('the board store is not available');
    if (id) {
      const r = row(String(id)); if (!r) return err(`no run ${oneLine(id, 40)}`);
      const res = r.run_dir && existsSync(r.run_dir) ? readResult(r.run_dir) : null;
      return { ok: true, runs: [runOut(r)], detail: { ...runOut(r), result: r.result || (res && res.text) || null, stderrTail: errTail(r.run_dir), blockedCard: r.blocked_card, reachedTask: !!(r.run_dir && streamReachedTask(r.run_dir)) } };
    }
    const effortId = effort ? resolveEffort(db(), oneLine(effort, 120)) : null;
    if (effort && !effortId) return err(`no effort ${oneLine(effort, 60)}`);
    const rows = db().prepare('SELECT * FROM agent_runs WHERE (? IS NULL OR effort_id = ?) AND (? IS NULL OR status = ?) ORDER BY started_at DESC, rowid DESC LIMIT ?')
      .all(effortId, effortId, status || null, status || null, Math.min(Math.max(Number(limit) || 20, 1), 100));
    return { ok: true, runs: rows.map(runOut) };
  }

  // ---- messages to a run: run:<id>
  // Running -> stored; its Stop hook hands it over by session id. Finished (or failed, stopped, blocked) -> the board resumes that session now with the message
  // on stdin, as a NEW run row (parent_run = the one it resumed). The board never resumes a session it did not start: only agent_runs sessions are known.
  async function sendToRun({ to, text, from, effort } = {}) {
    if (!db()) return err('the board store is not available');
    const id = String(to || '').slice(4);
    const named = RUN_ID.test(id) ? row(id) : null;
    if (!named) return err(`no run ${oneLine(to, 40)}: the board only messages and wakes sessions it started`);
    let head = db().prepare('SELECT * FROM agent_runs WHERE session_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 1').get(named.session_id);
    await refresh(head); head = row(head.id);
    const eff = effort || head.effort_id;
    if (head.status === 'running') {
      const sent = sendMessage(db(), { to: `run:${head.id}`, text, from, effort: eff, dir, now: now() });
      if (!sent.ok) return sent;
      onChange();
      return { ok: true, id: sent.id, to: `run:${head.id}`, delivery: 'queued', runStatus: 'running' };
    }
    const cfg = settings();
    if (runningCount() >= cfg.maxRuns) return err(`run ${head.id} has finished and would be woken, but ${runningCount()} runs are already running (the limit is ${cfg.maxRuns}). Try again when one ends`);
    const chk = await checkRunFolder(head.cwd, { settings: cfg, home, herdrRoot });
    if (!chk.ok) return err(`run ${head.id} cannot be woken: ${chk.error}`);
    const sent = sendMessage(db(), { to: `run:${head.id}`, text, from, effort: eff, dir, now: now() });
    if (!sent.ok) return sent;
    const w = await wake(head, messageRows(db(), [`run:${head.id}`], 50));
    onChange();
    return w.ok ? { ok: true, id: sent.id, to: `run:${head.id}`, delivery: 'woken', runId: w.id, session: head.session_id } : { ok: false, error: `${w.error}. The message is stored for run:${head.id} and goes out when it is woken` };
  }
  // Resumes the head run's session with these inbox rows on stdin. Marks the rows read only once the process has started.
  async function wake(head, rows) {
    const cfg = settings();
    if (runningCount() >= cfg.maxRuns) return err(`${runningCount()} runs are already running (the limit is ${cfg.maxRuns})`);
    const chk = await checkRunFolder(head.cwd, { settings: cfg, home, herdrRoot }); if (!chk.ok) return err(chk.error);
    const live = db().prepare("SELECT 1 FROM agent_runs WHERE session_id = ? AND status = 'running'").get(head.session_id);
    if (live) return err('that session is running again already');
    const msgs = rows.map(r => { const d = JSON.parse(r.data); return { from: d.from, effort: d.effortId || null, text: d.text }; });
    const taskText = [NOT_FROM_USER, ...msgs.map(frame)].join('\n\n') + '\n';
    const id = newId();
    const started = launch({ id, effortId: head.effort_id, profile: head.profile, cwd: chk.path, session: head.session_id, login: head.login, spawnedBy: head.spawned_by, ticket: head.ticket, parentRun: head.id, taskText, summary: `wake: ${msgs.map(m => m.text).join(' / ')}`, args: resumeArgs(head.profile, head.session_id) });
    if (!started.ok) return started;
    markRead(db(), rows, { reader: `run:${id}`, now: now() });
    effortEvent(db(), { effort: head.effort_id, kind: 'agent', actor: head.spawned_by, facts: `Run ${head.id} woken as ${id} with ${msgs.length} message${msgs.length === 1 ? '' : 's'}`, refs: { run: id, parent: head.id }, now: now() });
    return { ok: true, id, run: started.run };
  }

  return { spawn, stop, list, sendToRun, tick, start, close, settings, row, refresh, wake };
}
