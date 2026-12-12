import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, realpathSync, rmSync, chmodSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';
import { importBoard } from '../lib/importer.mjs';
import { startBoard } from '../server.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const roots = [];
after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });
const tmp = p => { const d = realpathSync(mkdtempSync(join(tmpdir(), p))); roots.push(d); return d; };

// A fake hc: live terminals are files in live/; `send` appends "<address>\t<text>" to sent.log.
function fakeHc(root) {
  mkdirSync(join(root, 'live'), { recursive: true });
  const bin = join(root, 'hc');
  writeFileSync(bin, `#!/bin/sh
D='${root}'
echo "$*" >> "$D/calls.log"
if [ -e "$D/off" ]; then echo "herdr is not running" >&2; exit 1; fi
case "$1" in
  get) if [ -e "$D/live/$2" ]; then echo '{"state":"live"}'; else echo "no terminal $2" >&2; exit 1; fi ;;
  ls) printf '{"terminals":['; sep=''; for f in "$D"/live/*; do [ -e "$f" ] || continue; printf '%s{"address":"%s","state":"live"}' "$sep" "$(basename "$f")"; sep=','; done; printf ']}\\n' ;;
  send) printf '%s\\t%s\\n' "$3" "$5" >> "$D/sent.log" ;;
esac
`);
  chmodSync(bin, 0o755);
  return {
    bin,
    up: (...a) => a.forEach(x => writeFileSync(join(root, 'live', x), '')),
    down: (...a) => a.forEach(x => { try { unlinkSync(join(root, 'live', x)); } catch { /* already down */ } }),
    off: () => writeFileSync(join(root, 'off'), ''), on: () => { try { unlinkSync(join(root, 'off')); } catch { /* already on */ } },
    calls: () => (existsSync(join(root, 'calls.log')) ? readFileSync(join(root, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean) : []),
    sent: () => (existsSync(join(root, 'sent.log')) ? readFileSync(join(root, 'sent.log'), 'utf8').trim().split('\n').filter(Boolean).map(l => l.split('\t')) : []),
  };
}
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out'); await wait(40); } };
const rpc = (port, message) => new Promise((ok, no) => {
  const req = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } },
    res => { let body = ''; res.setEncoding('utf8'); res.on('data', c => { body += c; }); res.on('end', () => { const line = body.split('\n').filter(l => l.startsWith('data: ')).pop(); ok(JSON.parse(line ? line.slice(6) : body)); }); });
  req.on('error', no); req.end(JSON.stringify(message));
});
const request = (port, path, { method = 'POST', headers = {}, body = '' } = {}) => new Promise((ok, no) => {
  const req = http.request({ host: '127.0.0.1', port, path, method, headers }, res => { let b = ''; res.setEncoding('utf8'); res.on('data', c => { b += c; }); res.on('end', () => ok({ status: res.statusCode, body: b })); });
  req.on('error', no); req.end(body);
});

// A real board on port 0 in its own temp folders, with the fake hc and a fast sweep. Every path the board reads is temp.
async function withBoard(fn, { sweepMs = 150, env = {} } = {}) {
  const root = tmp('board-hook-'), dir = join(root, 'board'), sessions = join(root, 'sessions'), streams = join(root, 'streams'), file = join(dir, 'board.db');
  for (const d of [dir, sessions, streams, join(dir, 'inbox'), join(dir, 'cards')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [{ id: 'other', slug: 'other', group: 'Personal', name: 'Other' }], cards: [] }));
  writeFileSync(join(streams, 'other.md'), '---\ntype: stream\nname: other\nstatus: active\n---\n');
  const seed = openDb(file); importBoard(seed, { dir, streamsDir: streams, sessionsDir: sessions }); seed.close();
  const hc = fakeHc(join(root, 'hc')); hc.up('tchief', 'tlead', 'tlead2', 'tother');
  const keep = {}; const set = (k, v) => { keep[k] = process.env[k]; process.env[k] = v; };
  for (const [k, v] of Object.entries(env)) set(k, v);
  set('HC_BIN', hc.bin); set('BOARD_HELD_SWEEP_MS', String(sweepMs)); set('BOARD_DIR', dir); set('BOARD_DB', file); set('BOARD_SESSIONS', sessions); set('BOARD_STREAMS', streams);
  const board = await startBoard({ port: 0, dir, sessions, streamsDir: streams, store: 'sqlite', db: file, chief: 'tchief', adaChief: 'tada', noDerive: true, noBuild: true, noScribe: true });
  const reader = openDb(file);
  const call = (name, args) => rpc(board.port, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }).then(r => r.result);
  const hook = (o = {}) => request(board.port, '/api/hooks/stop', { headers: { 'content-type': 'application/json', ...(o.terminal !== undefined ? { 'x-hc-terminal': o.terminal } : {}), ...(o.headers || {}) },
    body: JSON.stringify({ session_id: o.session || 'unrelated-session', cwd: '/tmp', hook_event_name: 'Stop', stop_hook_active: !!o.active }) });
  const unread = () => reader.prepare("SELECT COUNT(*) n FROM inbox WHERE kind = 'message' AND read_at IS NULL").get().n;
  const setHook = on => request(board.port, '/api/rules/settings', { headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${board.port}`, 'x-board-request': '1' }, body: JSON.stringify({ inbox_hook: on }) });
  try { await fn({ board, hc, call, hook, unread, setHook, db: reader, dir }); }
  finally { reader.close(); await board.close(); for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}
const lead = (call, address = 'tlead', session) => call('start_effort', { effort: 'Sidebar', role: 'lead', address, ...(session ? { session } : {}) });
const say = (call, to, text, from = 'chief:dialpad', effort = 'sidebar') => call('send_message', { to, text, from, ...(effort ? { effort } : {}) });
const NUDGE = /^inbox: \d+ unread, run check_inbox$/;
// Claude Code calls the hook again with stop_hook_active when a turn that continued on our block ends: that call is the proof the reason arrived.
const confirm = (hook, terminal = 'tlead', session) => hook({ terminal, active: true, ...(session ? { session } : {}) });

test('the hook answers empty for an empty inbox; a waiting message comes back framed as from another agent, is marked read, and is delivered once', async () => {
  await withBoard(async ({ call, hook, unread }) => {
    await lead(call);
    const none = await hook({ terminal: 'tlead' });
    assert.deepEqual(none, { status: 200, body: '' });
    assert.match((await say(call, 'lead:sidebar', 'plan v2 is ready')).content[0].text, /stored, not typed anywhere/);
    assert.equal(unread(), 1);
    const r = await hook({ terminal: 'tlead' });
    assert.equal(r.status, 200);
    const j = JSON.parse(r.body);
    assert.deepEqual(Object.keys(j).sort(), ['decision', 'reason']);
    assert.equal(j.decision, 'block');
    assert.match(j.reason, /not from the user/); assert.match(j.reason, /check_inbox returns any further messages/);
    assert.ok(j.reason.includes('BOARD MESSAGE from=chief:dialpad effort=sidebar: plan v2 is ready'));
    assert.equal(unread(), 1, 'offered, not yet confirmed: still unread');
    assert.deepEqual(await confirm(hook), { status: 200, body: '' });
    assert.equal(unread(), 0, 'the continued turn ended: the reason arrived');
    assert.deepEqual(await hook({ terminal: 'tlead' }), { status: 200, body: '' });
  });
});

test('a reply that never arrives is not a delivery: the next turn end offers the message again, marked as a repeat, and one confirmation ends it', async () => {
  await withBoard(async ({ call, hook, unread, db }) => {
    await lead(call);
    await say(call, 'lead:sidebar', 'did you get this');
    const first = JSON.parse((await hook({ terminal: 'tlead' })).body).reason;
    assert.ok(first.includes('did you get this')); assert.ok(!/again/i.test(first));
    // The reply was lost: no confirming call arrives, the turn just ends, and a new turn ends later.
    const second = JSON.parse((await hook({ terminal: 'tlead' })).body).reason;
    assert.ok(second.includes('did you get this'), 'nothing was lost');
    assert.match(second, /again/i);
    assert.equal(unread(), 1);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM inbox WHERE kind = 'message' AND status = 'sent'").get().n, 0, 'not shown as delivered before it is confirmed');
    await confirm(hook);
    assert.equal(unread(), 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM inbox WHERE kind = 'message' AND status = 'sent'").get().n, 1);
    assert.deepEqual(await hook({ terminal: 'tlead' }), { status: 200, body: '' }, 'confirmed: never offered again');
    assert.deepEqual(await confirm(hook), { status: 200, body: '' });
  });
});

test('only the caller the message was offered to can confirm it; a stranger confirming does nothing', async () => {
  await withBoard(async ({ call, hook, unread }) => {
    await lead(call);
    await say(call, 'lead:sidebar', 'for the lead');
    await hook({ terminal: 'tlead' });
    await confirm(hook, 'tother');
    await confirm(hook, '', 'some-other-session');
    assert.equal(unread(), 1, 'another terminal or session cannot confirm it');
    await confirm(hook, 'tlead');
    assert.equal(unread(), 0);
  });
});

test('check_inbox does not repeat a message the hook offered a moment ago, but returns it once the offer is old and nobody confirmed, and marks it read', async () => {
  await withBoard(async ({ call, hook, unread, db }) => {
    await lead(call);
    await say(call, 'lead:sidebar', 'offered then pulled');
    await hook({ terminal: 'tlead' });
    assert.match((await call('check_inbox', { address: 'tlead' })).content[0].text, /^0 messages/, 'the continued turn must not see it twice');
    assert.equal(unread(), 1);
    for (const r of db.prepare("SELECT id, data FROM inbox WHERE kind = 'message'").all()) { const d = JSON.parse(r.data); d.delivery.offered.at = '2020-01-01T00:00:00.000Z'; db.prepare('UPDATE inbox SET data = ? WHERE id = ?').run(JSON.stringify(d), r.id); }
    const got = await call('check_inbox', { address: 'tlead' });
    assert.match(got.content[0].text, /offered then pulled/);
    assert.equal(unread(), 0);
    assert.deepEqual(await hook({ terminal: 'tlead' }), { status: 200, body: '' });
  });
});

test('the hook hands over five messages at a time, oldest first, and check_inbox returns the rest', async () => {
  await withBoard(async ({ call, hook }) => {
    await lead(call);
    for (let i = 1; i <= 7; i += 1) await say(call, 'lead:sidebar', `message number ${i}`);
    const first = JSON.parse((await hook({ terminal: 'tlead' })).body).reason;
    for (let i = 1; i <= 5; i += 1) assert.ok(first.includes(`message number ${i}\n`) || first.endsWith(`message number ${i}`));
    assert.ok(!first.includes('message number 6'));
    assert.ok(first.indexOf('message number 1') < first.indexOf('message number 5'));
    const rest = await call('check_inbox', { address: 'tlead' });
    assert.match(rest.content[0].text, /^2 messages/);
    assert.match(rest.content[0].text, /message number 6/);
  });
});

test('the loop guard, an unknown caller and the kill switch each answer empty and leave the message unread', async () => {
  await withBoard(async ({ call, hook, unread, setHook }) => {
    await lead(call, 'tlead', 'sess-lead');
    await say(call, 'lead:sidebar', 'wait for me');
    assert.deepEqual(await hook({ terminal: 'tlead', active: true }), { status: 200, body: '' });
    assert.equal(unread(), 1, 'stop_hook_active: nothing delivered, nothing marked read');
    assert.deepEqual(await hook({ terminal: '', session: 'nobody-knows-this-session' }), { status: 200, body: '' });
    assert.deepEqual(await hook({ terminal: 'not a valid address!', session: 'nobody-knows-this-session' }), { status: 200, body: '' });
    assert.equal(unread(), 1, 'unknown identity: the message is kept');
    assert.equal((await setHook(false)).status, 200);
    assert.deepEqual(await hook({ terminal: 'tlead' }), { status: 200, body: '' });
    assert.equal(unread(), 1, 'kill switch off: the endpoint answers empty');
    await setHook(true);
    assert.equal(JSON.parse((await hook({ terminal: 'tlead' })).body).decision, 'block');
    await confirm(hook);
    assert.equal(unread(), 0);
  });
});

test('a request with an Origin header is refused and drains nothing; a body that is not JSON fails open', async () => {
  await withBoard(async ({ board, call, hook, unread }) => {
    await lead(call);
    await say(call, 'lead:sidebar', 'private');
    const web = await hook({ terminal: 'tlead', headers: { origin: 'http://evil.example' } });
    assert.equal(web.status, 403); assert.ok(!web.body.includes('private'));
    const own = await hook({ terminal: 'tlead', headers: { origin: `http://127.0.0.1:${board.port}` } });
    assert.equal(own.status, 403, 'even the board\'s own origin: the hook is for curl, which sends none');
    assert.equal(unread(), 1);
    const junk = await request(board.port, '/api/hooks/stop', { headers: { 'x-hc-terminal': 'tlead' }, body: 'not json' });
    assert.deepEqual(junk, { status: 200, body: '' });
    assert.equal(unread(), 1);
  });
});

test('a role holder and a terminal address both receive; when the role changes hands the old terminal gets nothing', async () => {
  await withBoard(async ({ call, hook, unread }) => {
    await lead(call, 'tlead');
    await say(call, 'lead:sidebar', 'for whoever leads');
    await say(call, 'tother', 'for the other terminal only');
    assert.deepEqual(await hook({ terminal: 'tchief' }), { status: 200, body: '' }, 'a terminal that holds no such role and has no message');
    const mine = JSON.parse((await hook({ terminal: 'tlead' })).body).reason;
    assert.ok(mine.includes('for whoever leads')); assert.ok(!mine.includes('only'));
    await confirm(hook, 'tlead');
    assert.equal(unread(), 1);
    assert.ok(JSON.parse((await hook({ terminal: 'tother' })).body).reason.includes('for the other terminal only'));
    await confirm(hook, 'tother');

    await say(call, 'lead:sidebar', 'second, after the handover');
    await lead(call, 'tlead2');
    assert.deepEqual(await hook({ terminal: 'tlead' }), { status: 200, body: '' }, 'the old holder no longer reads the role\'s messages');
    assert.equal(unread(), 1);
    assert.ok(JSON.parse((await hook({ terminal: 'tlead2' })).body).reason.includes('second, after the handover'));
    await confirm(hook, 'tlead2');
    assert.equal(unread(), 0);
  });
});

test('with no terminal, the Claude session id finds the agent that registered with it', async () => {
  await withBoard(async ({ call, hook, unread }) => {
    await lead(call, 'tlead', 'sess-lead');
    await say(call, 'lead:sidebar', 'found by session');
    assert.deepEqual(await hook({ terminal: '', session: 'sess-other' }), { status: 200, body: '' });
    assert.equal(unread(), 1);
    assert.ok(JSON.parse((await hook({ terminal: '', session: 'sess-lead' })).body).reason.includes('found by session'));
    await confirm(hook, '', 'sess-lead');
    assert.equal(unread(), 0);
  });
});

test('an unread message gets one tiny nudge and never its text; the full text is never typed', async () => {
  await withBoard(async ({ call, hc }) => {
    await lead(call);
    const secret = 'the launch code is swordfish';
    await say(call, 'lead:sidebar', secret, 't77');
    await wait(60);
    assert.deepEqual(hc.sent(), [], 'nothing is typed at send time');
    await until(() => hc.sent().length >= 1);
    await wait(700); // several more sweeps: still once
    assert.deepEqual(hc.sent(), [['tlead', 'inbox: 1 unread, run check_inbox']]);
    assert.ok(hc.sent().every(([, t]) => NUDGE.test(t) && !t.includes('swordfish') && !t.includes('t77')));
  });
});

test('a message read through the hook is never nudged; a message to a terminal address is nudged at that terminal', async () => {
  await withBoard(async ({ call, hook, hc }) => {
    await lead(call);
    await say(call, 'lead:sidebar', 'read at turn end');
    assert.equal(JSON.parse((await hook({ terminal: 'tlead' })).body).decision, 'block');
    await confirm(hook);
    await say(call, 'tother', 'left for the nudge');
    await until(() => hc.sent().length >= 1);
    await wait(500);
    assert.deepEqual(hc.sent(), [['tother', 'inbox: 1 unread, run check_inbox']]);
  });
});

test('the hc nudge is an adapter: with Herdr not running it makes no hc get or send at all, and it comes back when Herdr does', async () => {
  await withBoard(async ({ call, hc, unread }) => {
    await lead(call);
    hc.off();
    const before = hc.calls().length;
    await say(call, 'lead:sidebar', 'nobody can type this');
    await wait(900); // several sweeps
    assert.deepEqual(hc.sent(), []);
    assert.equal(hc.calls().slice(before).filter(c => /^(get|send) /.test(c)).length, 0, 'no per-terminal probes while hc ls fails');
    assert.equal(unread(), 1, 'the message waits for the hook or check_inbox');
    hc.on();
    await until(() => hc.sent().length >= 1);
    assert.deepEqual(hc.sent(), [['tlead', 'inbox: 1 unread, run check_inbox']]);
  });
});

test('a role with no live holder keeps its message; when someone registers it is nudged, once', async () => {
  await withBoard(async ({ call, hc, unread }) => {
    await say(call, 'lead:sidebar', 'nobody leads yet', 'chief:dialpad', null);
    await wait(600);
    assert.deepEqual(hc.sent(), []);
    assert.equal(unread(), 1);
    await lead(call, 'tlead');
    await until(() => hc.sent().length >= 1);
    await wait(500);
    assert.deepEqual(hc.sent(), [['tlead', 'inbox: 1 unread, run check_inbox']]);
    const read = await call('check_inbox', { role: 'lead:sidebar' });
    assert.match(read.content[0].text, /nobody leads yet/);
  });
});

test('the exact command from the installed settings entry delivers over curl, stays silent for an empty inbox, and fails open on a closed port', async () => {
  const dir = tmp('hook-cmd-'), settings = join(dir, 'settings.json');
  writeFileSync(settings, '{}\n');
  assert.equal(spawnSync(process.execPath, [join(ROOT, 'bin', 'hook-install.mjs'), '--settings', settings], { encoding: 'utf8' }).status, 0);
  const cmd = JSON.parse(readFileSync(settings, 'utf8')).hooks.Stop[0].hooks[0].command;
  assert.ok(cmd.includes(':4177/api/hooks/stop'));
  // The server runs in this process, so the command is run without blocking the event loop.
  const run = (port, env) => new Promise(ok => {
    const t = Date.now(), child = spawn('/bin/sh', ['-c', cmd.replace(':4177/', `:${port}/`)], { env: { PATH: process.env.PATH, ...env } });
    let stdout = ''; child.stdout.on('data', c => { stdout += c; });
    child.on('close', status => ok({ status, stdout, ms: Date.now() - t }));
    child.stdin.end(JSON.stringify({ session_id: 's', stop_hook_active: false }));
  });
  await withBoard(async ({ board, call }) => {
    await lead(call);
    const empty = await run(board.port, { HC_TERMINAL_ID: 'tlead' });
    assert.equal(empty.status, 0); assert.equal(empty.stdout, '');
    await say(call, 'lead:sidebar', 'through curl');
    const got = await run(board.port, { HC_TERMINAL_ID: 'tlead' });
    assert.equal(got.status, 0);
    const j = JSON.parse(got.stdout);
    assert.equal(j.decision, 'block'); assert.ok(j.reason.includes('through curl'));
    const none = await run(board.port, {});
    assert.equal(none.stdout, '', 'no HC_TERMINAL_ID and an unknown session: empty');
  });
  const closed = await new Promise(ok => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
  const down = await run(closed, { HC_TERMINAL_ID: 'tlead' });
  assert.equal(down.status, 0); assert.equal(down.stdout, ''); assert.ok(down.ms < 1500, `took ${down.ms} ms`);
});

// ---- bin/hook-install.mjs, on temp copies only ----
const install = (...a) => spawnSync(process.execPath, [join(ROOT, 'bin', 'hook-install.mjs'), ...a], { encoding: 'utf8', env: { ...process.env, BOARD_PORT: '' } });
const stopOf = text => (JSON.parse(text).hooks || {}).Stop || [];
const SOUND = { hooks: [{ type: 'command', command: '$HOME/.claude/hooks/sound.sh' }] }, QL = { hooks: [{ type: 'command', command: 'qualitylayer hook live', timeout: 10 }] };
const variants = {
  'two-space, with a Stop list': JSON.stringify({ model: 'opus', hooks: { Stop: [SOUND, QL], SessionEnd: [] }, theme: 'dark' }, null, 2),
  'four-space, no trailing newline': JSON.stringify({ hooks: { Stop: [SOUND], Notification: [QL] }, z: 1, a: 2 }, null, 4),
  'tabs': JSON.stringify({ hooks: { Stop: [SOUND, QL] } }, null, '\t') + '\n',
  'hooks without Stop': JSON.stringify({ hooks: { Notification: [QL] }, model: 'x' }, null, 2) + '\n',
  'no hooks at all': JSON.stringify({ model: 'x', permissions: { allow: ['Bash(ls:*)'] } }, null, 2) + '\n',
  'an empty Stop list': JSON.stringify({ hooks: { Stop: [] } }, null, 2) + '\n',
  'compact one line': JSON.stringify({ hooks: { Stop: [SOUND] } }),
};

for (const [name, original] of Object.entries(variants)) {
  test(`hook-install on a copy (${name}): adds one entry and changes nothing else, is idempotent, backs up the original, and --remove restores the file exactly`, () => {
    const dir = tmp('hook-install-'), file = join(dir, 'settings.json');
    writeFileSync(file, original);
    const dry = install('--dry', '--settings', file);
    assert.equal(dry.status, 0, dry.stderr);
    assert.equal(readFileSync(file, 'utf8'), original, '--dry writes nothing');
    assert.deepEqual(readdirSync(dir), ['settings.json'], '--dry makes no backup');
    assert.match(dry.stdout, /^--- .*\n\+\+\+ .*\n@@ /); assert.match(dry.stdout, /\+.*\/api\/hooks\/stop/);

    const run = install('--settings', file);
    assert.equal(run.status, 0, run.stderr);
    const after1 = readFileSync(file, 'utf8');
    const before = JSON.parse(original), now = JSON.parse(after1), entries = stopOf(after1);
    assert.equal(entries.length, stopOf(original).length + 1);
    assert.deepEqual(entries.slice(0, -1), stopOf(original), 'every earlier Stop entry is untouched and in order');
    assert.deepEqual(entries.at(-1).hooks.map(h => [h.type, h.timeout]), [['command', 3]]);
    assert.ok(entries.at(-1).hooks[0].command.includes('-m 2') && entries.at(-1).hooks[0].command.endsWith('|| true'));
    const strip = o => { const c = structuredClone(o); if (c.hooks) { c.hooks.Stop = (c.hooks.Stop || []).filter(e => !JSON.stringify(e).includes('/api/hooks/stop')); if (!c.hooks.Stop.length && !(before.hooks && before.hooks.Stop)) delete c.hooks.Stop; if (!Object.keys(c.hooks).length && !before.hooks) delete c.hooks; } return c; };
    assert.deepEqual(strip(now), before, 'nothing but the one entry changed');
    assert.deepEqual(Object.keys(now), Object.keys(before).concat(before.hooks ? [] : ['hooks']), 'top-level key order kept');
    const backups = readdirSync(dir).filter(f => f.startsWith('settings.json.bak-board-'));
    assert.equal(backups.length, 1); assert.match(backups[0], /^settings\.json\.bak-board-\d{8}T\d{6}Z$/);
    assert.equal(readFileSync(join(dir, backups[0]), 'utf8'), original, 'the backup is the original');

    const again = install('--settings', file);
    assert.equal(again.status, 0); assert.match(again.stdout, /already installed/);
    assert.equal(readFileSync(file, 'utf8'), after1); assert.equal(readdirSync(dir).filter(f => f.includes('.bak-board-')).length, 1, 'no second backup');

    const off = install('--remove', '--settings', file);
    assert.equal(off.status, 0, off.stderr);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), name.includes('no hooks') || name.includes('without Stop') ? { ...before, hooks: { ...(before.hooks || {}), Stop: [] } } : before);
    if (!/no hooks|without Stop|empty Stop/.test(name)) assert.equal(readFileSync(file, 'utf8'), original, 'remove puts back the exact original text');
  });
}

test('hook-install --remove deletes only its own entry, even when the other entries come after it', () => {
  const dir = tmp('hook-install-'), file = join(dir, 'settings.json');
  const ours = JSON.parse(JSON.stringify({ hooks: { Stop: [] } }));
  writeFileSync(file, JSON.stringify(ours, null, 2) + '\n');
  assert.equal(install('--settings', file).status, 0);
  const text = JSON.parse(readFileSync(file, 'utf8')); text.hooks.Stop.push(SOUND, QL);
  writeFileSync(file, JSON.stringify(text, null, 2) + '\n');
  assert.equal(install('--remove', '--settings', file).status, 0);
  assert.deepEqual(stopOf(readFileSync(file, 'utf8')), [SOUND, QL]);
});

test('hook-install refuses a real run without an explicit path, bad JSON and a Stop that is not a list, and changes nothing', () => {
  const dir = tmp('hook-install-'), file = join(dir, 'settings.json');
  assert.equal(install().status, 2);
  assert.equal(install('--remove').status, 2);
  for (const bad of ['{ not json', '{"hooks":{"Stop":{}}}', '[]']) {
    writeFileSync(file, bad);
    const r = install('--settings', file);
    assert.equal(r.status, 1); assert.equal(readFileSync(file, 'utf8'), bad); assert.deepEqual(readdirSync(dir), ['settings.json']);
  }
});

test('a message unread past the threshold behind a holder whose terminal is not live gets one card for the user; a live holder gets none', async () => {
  await withBoard(async ({ call, hc, db }) => {
    await lead(call, 'tlead');
    await say(call, 'lead:sidebar', 'the plan changed');
    const cards = () => db.prepare("SELECT task_id FROM decision_docs WHERE task_id LIKE '%/stuck-%'").all().map(r => r.task_id);
    await wait(900);
    assert.deepEqual(cards(), [], 'the holder is live: nothing is wrong');
    hc.down('tlead');
    const [id] = await until(() => { const c = cards(); return c.length ? c : null; });
    assert.match(id, /stuck-lead-sidebar-/);
    await wait(600);
    assert.equal(cards().length, 1, 'one card for the batch, not one per sweep');
    assert.equal(db.prepare('SELECT effort_id FROM tasks WHERE id = ?').get(id).effort_id, 'sidebar');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM inbox WHERE kind = 'message' AND read_at IS NULL").get().n, 1, 'the message is still there');
  }, { env: { BOARD_STUCK_AFTER_MS: '300', BOARD_STUCK_SWEEP_MS: '150' } });
});
