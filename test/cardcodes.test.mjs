import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startBoard } from '../server.mjs';
import { openDb } from '../lib/db.mjs';
import { callTool } from '../lib/mcp.mjs';
import { ALPHABET, hashCode, codeFor, resolveCardRef } from '../lib/cardcodes.mjs';
import { buildAskMessage } from '../lib/askchief.mjs';
import { appendEvent, makeEvent } from '../lib/events.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

// Two ids whose first 4-character code is the same, found by search (31^4 codes, so a few thousand ids are enough).
function collidingPair() {
  const seen = new Map();
  for (let i = 0; ; i += 1) {
    const id = `decision:2026-12-10/card-${i}`, code = hashCode(id);
    if (seen.has(code)) return [seen.get(code), id];
    seen.set(code, id);
  }
}

test('a code is C- plus 4 characters of the clear alphabet, the same for the same id every time', () => {
  assert.equal(hashCode('decision:2026-12-10/chat-record-plan'), hashCode('decision:2026-12-10/chat-record-plan'));
  assert.notEqual(hashCode('decision:2026-12-10/a'), hashCode('decision:2026-12-10/b'));
  for (let i = 0; i < 500; i += 1) assert.match(hashCode('card-' + i), /^C-[A-HJKMNP-Z2-9]{4}$/);
  assert.ok(![...'01OIL'].some(ch => ALPHABET.includes(ch)));
  assert.ok(hashCode('x', 6).startsWith(hashCode('x', 4)), 'a longer code starts like the short one');
  assert.match(hashCode('x', 6), /^C-.{6}$/);
});

test('codes are kept: asking again returns the same code, and a collision lengthens the later card only', () => {
  const db = openDb(':memory:');
  const [first, second] = collidingPair();
  const a = codeFor(db, first), b = codeFor(db, second);
  assert.equal(a.length, 6, 'C- and 4 characters');
  assert.equal(b.length, 7, 'the later card gets 5');
  assert.ok(b.startsWith(a), 'the 5-character code extends the 4-character one');
  assert.equal(codeFor(db, first), a);
  assert.equal(codeFor(db, second), b);
});

test('resolveCardRef: an id passes through, a code works in any case, an unknown code says so', () => {
  const db = openDb(':memory:');
  const id = 'decision:2026-12-10/chat-record-plan', code = codeFor(db, id);
  assert.deepEqual(resolveCardRef(db, id), { id });
  assert.deepEqual(resolveCardRef(db, code), { id, code });
  assert.deepEqual(resolveCardRef(db, code.toLowerCase()), { id, code });
  assert.deepEqual(resolveCardRef(db, `  ${code.toLowerCase()} `), { id, code });
  assert.match(resolveCardRef(db, 'C-ZZZZ').error, /no card has the code C-ZZZZ/);
  assert.match(resolveCardRef(db, '').error, /no card id or code/);
  assert.deepEqual(resolveCardRef(db, 'pr-12'), { id: 'pr-12' }, 'ids that are not code-shaped are not looked up');
  assert.deepEqual(resolveCardRef(db, 'C-ZZZZ', { isId: x => x === 'C-ZZZZ' }), { id: 'C-ZZZZ' }, 'a real id beats a code-shaped string');
});

function mcpFixture() {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO streams (id, name, status, next) VALUES ('other', 'Other', 'active', 'x')").run();
  db.prepare("INSERT INTO tasks (id, stream_id, stage_id, title, status, owner, updated_at) VALUES ('t1', 'other', 'waiting', 'Fix the sidebar', 'Awaiting you', 'you', '2026-12-01T10:00:00.000Z')").run();
  db.prepare("INSERT INTO events (at, kind, task_id, stream_id, facts) VALUES ('2026-12-01T11:00:00.000Z', 'note', 't1', 'other', 'Sidebar width changed')").run();
  return { db, code: codeFor(db, 't1') };
}
const tool = (db, name, args, store = true) => { const r = callTool({ db, store }, name, args); return { error: !!r.isError, text: r.content[0].text }; };

test('MCP tools take a card code wherever they take a card id', () => {
  const { db, code } = mcpFixture();
  const task = tool(db, 'board_task', { id: code.toLowerCase() });
  assert.equal(task.error, false);
  assert.equal(JSON.parse(task.text).id, 't1');
  assert.equal(JSON.parse(task.text).code, code);
  assert.match(tool(db, 'board_search', { query: code }).text, /Fix the sidebar · t1/);
  assert.match(tool(db, 'board_events', { task: code }).text, /Sidebar width changed/);
  assert.match(tool(db, 'board_archive_card', { cardId: code, reason: 'checking codes' }).text, /^t1 archived/);
  assert.match(tool(db, 'board_restore_card', { cardId: code }).text, /^t1 restored/);
  const nope = tool(db, 'board_task', { id: 'C-ZZZZ' });
  assert.equal(nope.error, true);
  assert.match(nope.text, /no card has the code C-ZZZZ/);
  assert.equal(tool(db, 'board_search', { query: 'C-ZZZZ' }).error, true);
});

test('event.mjs and reply.mjs take a code and write under the long id; an unknown code writes nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-codes-cli-'));
  const db = openDb(join(dir, 'board.db')), id = 'decision:2026-12-10/chat-record-plan', code = codeFor(db, id);
  db.prepare("INSERT INTO tasks (id, stage_id, title) VALUES (?, 'waiting', 'Chat record plan')").run(id);
  db.close();
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, streams: [], cards: [] }));
  const run = (env, script, ...args) => spawnSync(process.execPath, [join(ROOT, 'bin', script), ...args], { env: { ...process.env, BOARD_DIR: dir, BOARD_SESSIONS: join(dir, 's'), ...env }, encoding: 'utf8' });
  // store mode (a board.db in the folder): rows in the store
  const ok = run({}, 'event.mjs', code.toLowerCase(), 'note', 'checked by code');
  assert.equal(ok.status, 0, ok.stderr);
  const bad = run({}, 'event.mjs', 'C-ZZZZ', 'note', 'nobody home');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /no card has the code C-ZZZZ/);
  const rep = run({}, 'reply.mjs', code, 'a reply by code');
  assert.equal(rep.status, 0, rep.stderr);
  const badReply = run({}, 'reply.mjs', 'C-ZZZZ', 'x');
  assert.equal(badReply.status, 1);
  assert.match(badReply.stderr, /no card has the code C-ZZZZ/);
  const check = openDb(join(dir, 'board.db'));
  assert.deepEqual(check.prepare('SELECT task_id, facts FROM events').all().map(r => ({ ...r })), [{ task_id: id, facts: 'checked by code' }]);
  assert.deepEqual(check.prepare('SELECT task_id, text FROM replies').all().map(r => ({ ...r })), [{ task_id: id, text: 'a reply by code' }]);
  check.close();
  // file mode: the same code, resolved from board.db, written to events.jsonl
  const file = run({ BOARD_STORE: 'files' }, 'event.mjs', code, 'note', 'file mode by code');
  assert.equal(file.status, 0, file.stderr);
  assert.match(readFileSync(join(dir, 'events.jsonl'), 'utf8'), /"card":"decision:2026-12-10\/chat-record-plan".*file mode by code/);
});

test('the ask line names the card, its status, summary, last three timeline lines and link', () => {
  const card = { id: 'decision:2026-12-10/chat-record-plan', title: 'Chat record plan', status: 'Awaiting you', col: 'waiting', line: 'Three open questions about the record.', drawer: {} };
  const events = [1, 2, 3, 4].map(n => ({ at: `2026-12-0${n}T10:00:00Z`, kind: 'note', facts: `fact ${n}` }));
  const text = buildAskMessage({ card, code: 'C-4F2A', url: 'http://127.0.0.1:4177/#card=x', events });
  assert.match(text, /^re: card C-4F2A "Chat record plan" \(Awaiting you\)\. Three open questions about the record\. Last 3 timeline lines: /);
  assert.ok(!text.includes('fact 1') && text.includes('fact 2') && text.includes('fact 4'), 'only the last three');
  assert.match(text, /Link: http:\/\/127\.0\.0\.1:4177\/#card=x\. Joshua wants to ask about this card\.$/);
  assert.ok(!/\n/.test(text));
});

// The real server with a fake hc: terminals are files in live/, `send` appends "<address>\t<text>" to sent.log.
function fakeHc(root) {
  mkdirSync(join(root, 'live'), { recursive: true });
  const bin = join(root, 'hc');
  writeFileSync(bin, `#!/bin/sh
D='${root}'
case "$1" in
  get) if [ -e "$D/live/$2" ]; then echo '{"state":"live"}'; else echo "no terminal $2" >&2; exit 1; fi ;;
  ls) printf '{"terminals":['; sep=''; for f in "$D"/live/*; do [ -e "$f" ] || continue; printf '%s{"address":"%s","state":"live"}' "$sep" "$(basename "$f")"; sep=','; done; printf ']}\\n' ;;
  send) printf '%s\\t%s\\n' "$3" "$5" >> "$D/sent.log" ;;
esac
`);
  chmodSync(bin, 0o755);
  return { bin, up: x => writeFileSync(join(root, 'live', x), ''), sent: () => (existsSync(join(root, 'sent.log')) ? readFileSync(join(root, 'sent.log'), 'utf8').trim().split('\n').filter(Boolean).map(l => l.split('\t')) : []) };
}
async function withBoard(fn) {
  const root = mkdtempSync(join(tmpdir(), 'board-codes-')), dir = join(root, 'board'), hc = fakeHc(join(root, 'hc'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-12-10T09:00:00.000Z',
    streams: [{ id: 'ada-x', group: 'Dialpad', name: 'Ada x' }, { id: 'callout', group: 'Dialpad', name: 'Callout' }, { id: 'other', group: 'Dialpad', name: 'Other' }],
    cards: [
      { id: 'ada-card', stream: 'ada-x', col: 'waiting', status: 'Awaiting you', title: 'An Ada card', updatedAt: '2026-12-10T08:00:00.000Z', drawer: { changed: 'x' } },
      { id: 'dp-card', stream: 'callout', col: 'waiting', status: 'Awaiting you', title: 'A Dialpad card', line: 'Needs a color pick', updatedAt: '2026-12-10T08:00:00.000Z', drawer: { changed: 'x' } },
    ] }));
  const old = process.env.HC_BIN; process.env.HC_BIN = hc.bin;
  const board = await startBoard({ port: 0, dir, sessions: join(root, 's'), streamsDir: join(root, 'st'), chief: 'tchief', adaChief: 'tada', noDerive: true, noBuild: true, noScribe: true });
  const base = `http://127.0.0.1:${board.port}`, H = { origin: base, 'x-board-request': '1', 'content-type': 'application/json' };
  const post = (path, body) => fetch(base + path, { method: 'POST', headers: H, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json()) }));
  try { return await fn({ dir, hc, post, state: () => fetch(base + '/api/state').then(r => r.json()), base }); } finally { await board.close(); if (old === undefined) delete process.env.HC_BIN; else process.env.HC_BIN = old; }
}

test('the state gives every card a code; the HTTP routes accept it in any case; an unknown code is named', () => withBoard(async api => {
  api.hc.up('tchief');
  const cards = (await api.state()).board.cards, dp = cards.find(c => c.id === 'dp-card');
  assert.match(dp.code, /^C-[A-HJKMNP-Z2-9]{4,}$/);
  assert.equal(new Set(cards.map(c => c.code)).size, cards.length);
  const sent = await api.post('/api/comment', { clientId: 'code-comment-1', cardId: dp.code.toLowerCase(), text: 'by code' });
  assert.equal(sent.ok, true);
  assert.equal(sent.record.cardId, 'dp-card', 'the record is under the long id');
  const bad = await api.post('/api/archive', { cardId: 'C-ZZZZ' });
  assert.equal(bad.status, 400);
  assert.match(bad.error, /no card has the code C-ZZZZ/);
  const arch = await api.post('/api/archive', { cardId: dp.code });
  assert.equal(arch.ok, true);
}));

test('ask the chief types one line into the owning chief, keeps it off the card, and says where it went', () => withBoard(async api => {
  api.hc.up('tchief'); api.hc.up('tada');
  const dp = (await api.state()).board.cards.find(c => c.id === 'dp-card');
  for (const n of [1, 2, 3, 4]) appendEvent(join(api.dir, 'events.jsonl'), makeEvent('dp-card', 'note', `fact ${n}`));
  const r = await api.post('/api/ask-chief', { cardId: dp.code.toLowerCase() });
  assert.equal(r.ok, true);
  assert.deepEqual([r.status, r.target, r.role, r.code], ['sent', 'tchief', 'chief:dialpad', dp.code]);
  const [[target, text]] = api.hc.sent();
  assert.equal(target, 'tchief');
  assert.ok(text.startsWith(`re: card ${dp.code} "A Dialpad card" (${dp.status}). Needs a color pick.`), text);
  assert.ok(text.includes(`${api.base}/#card=dp-card`), 'the link uses the long id');
  assert.ok(!text.includes('fact 1') && text.includes('fact 2') && text.includes('fact 4'), 'the last three timeline lines');
  const ada = await api.post('/api/ask-chief', { cardId: 'ada-card' });
  assert.deepEqual([ada.status, ada.target, ada.role], ['sent', 'tada', 'chief:ada']);
  const after = (await api.state()).board.cards.find(c => c.id === 'dp-card');
  assert.equal(after.respond, undefined, 'the card is not Responding: nothing was added to it');
  assert.equal((await api.state()).live.inbox.filter(i => i.cardId === 'dp-card').length, 0, 'no record on the card');
  assert.equal((await api.post('/api/ask-chief', { cardId: 'C-ZZZZ' })).status, 400);
}));

test('ask the chief with nobody live is held, and goes out when a chief registers', () => withBoard(async api => {
  const r = await api.post('/api/ask-chief', { cardId: 'dp-card' });
  assert.deepEqual([r.ok, r.status], [true, 'held']);
  assert.deepEqual(api.hc.sent(), []);
  api.hc.up('tnew');
  const reg = await api.post('/api/agents/register', { role: 'chief:dialpad', address: 'tnew', name: 'new chief' });
  assert.equal(reg.released, 1);
  assert.deepEqual(api.hc.sent().map(x => x[0]), ['tnew']);
  assert.match(api.hc.sent()[0][1], /^re: card C-/);
}));
