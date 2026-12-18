import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deriveResponding, applyResponding, mergeReplies, parseReplies, loadReplies, appendReply, lastReply } from '../lib/responding.mjs';
import { parseBoard } from '../lib/validate.mjs';

const T = m => `2026-11-16T${m}:00.000Z`;
const rec = (cardId, at, extra = {}) => ({ id: 'r' + at, kind: 'comment', at, card: { id: cardId }, text: 'please check', delivery: { status: 'sent' }, ...extra });
const card = (id, extra = {}) => ({ id, col: 'building', status: 'Working', comments: [], ...extra });
const reply = at => ({ who: 'Chief of staff', at, text: 'done' });

test('derive: a comment newer than the newest reply makes the card Responding', () => {
  assert.deepEqual(deriveResponding(card('a'), [rec('a', T('10:00'))]), { at: T('10:00'), kind: 'comment', id: 'r' + T('10:00'), text: 'please check' });
  assert.equal(deriveResponding(card('a', { comments: [reply(T('09:00'))] }), [rec('a', T('10:00'))]) !== null, true);
});
test('derive: a reply newer than the comment, or no records at all, is not Responding', () => {
  assert.equal(deriveResponding(card('a', { comments: [reply(T('10:30'))] }), [rec('a', T('10:00'))]), null);
  assert.equal(deriveResponding(card('a', { comments: [reply(T('10:00'))] }), [rec('a', T('10:00'))]), null, 'same minute: the reply wins');
  assert.equal(deriveResponding(card('a'), []), null);
  assert.equal(deriveResponding(card('a'), [rec('other', T('10:00')), { ...rec('a', T('10:00')), kind: 'chat' }]), null, 'only comments and answers on this card count');
});
test('derive: a comment that was not delivered does not wait for a reply; a pending one does', () => {
  assert.equal(deriveResponding(card('a'), [rec('a', T('10:00'), { delivery: { status: 'failed' } })]), null);
  assert.ok(deriveResponding(card('a'), [rec('a', T('10:00'), { delivery: { status: 'pending' } })]));
});
test('derive: hand-typed comment times ("Today 16:50") cannot be ordered and are ignored; your own comments are not replies', () => {
  const c = card('a', { comments: [{ who: 'Chief of staff', at: 'Today 16:50', text: 'x' }, { who: 'You', at: T('11:00'), text: 'y' }] });
  assert.equal(lastReply(c), null);
  assert.ok(deriveResponding(c, [rec('a', T('10:00'))]));
});
test('two cards are independent; a pinned card keeps its column but still shows the Responding mark', () => {
  const out = applyResponding([card('a'), card('b'), card('c', { pin: true, col: 'review', status: 'Awaiting review' }), card('d', { col: 'waiting' })],
    [rec('a', T('10:00')), rec('c', T('10:00')), rec('d', T('10:00'))]);
  const by = Object.fromEntries(out.map(c => [c.id, c]));
  assert.equal(by.a.col, 'progress'); assert.equal(by.a.status, 'Chief replying'); assert.equal(by.a.activity, 'chief-replying'); assert.equal(by.a.was.col, 'building'); assert.equal(by.a.was.from, ''); assert.match(by.a.colFrom, /no reply yet/);
  assert.equal(by.b.col, 'building'); assert.equal(by.b.respond, undefined);
  assert.equal(by.c.col, 'review'); assert.equal(by.c.status, 'Awaiting review'); assert.equal(by.c.respond.text, 'please check');
  assert.equal(by.d.col, 'progress', 'a Waiting card moves too; its form stays in the drawer');
});
test('a reply returns the card to the column it derives from and marks it for the new-reply dot', () => {
  const [c] = applyResponding([card('a', { comments: [reply(T('10:30'))] })], [rec('a', T('10:00'))]);
  assert.equal(c.col, 'building'); assert.equal(c.respond, undefined); assert.equal(c.lastReplyAt, T('10:30'));
});
test('a decision answer keeps the card Responding until a reply, even when only board-answers.json remembers it', () => {
  const d = card('decision:2026-11-16/x', { col: 'waiting', decision: { answered: { sends: [{ recordId: 'old', at: T('09:00'), delivery: { status: 'sent' } }] } } });
  const [r1] = applyResponding([d], []);
  assert.equal(r1.col, 'progress'); assert.equal(r1.status, 'Chief replying'); assert.equal(r1.respond.kind, 'answer');
  const [r2] = applyResponding(mergeReplies([d], { [d.id]: [reply(T('09:30'))] }), []);
  assert.equal(r2.col, 'waiting');
  const [r3] = applyResponding([d], [{ id: 'old', kind: 'answer', at: T('09:00'), card: { id: d.id }, answers: [], text: '', delivery: { status: 'sent' } }]);
  assert.equal(r3.respond.id, 'old', 'the record and the answers file are one send, not two');
});

test('replies.json: valid map merges into the card threads; bad shapes are errors, not crashes', () => {
  const ok = parseReplies(JSON.stringify({ version: 1, replies: { 'decision:2026-11-16/x': [reply(T('10:00'))] } }));
  assert.equal(ok.replies['decision:2026-11-16/x'].length, 1);
  const merged = mergeReplies([card('decision:2026-11-16/x', { comments: [{ who: 'You', at: 'x', text: 'q' }] }), card('y')], ok.replies);
  assert.equal(merged[0].comments.length, 2); assert.equal(merged[1].comments.length, 0);
  for (const bad of ['{{', '[]', '{"version":2,"replies":{}}', '{"version":1,"replies":{"a":[{"who":"c","at":"today","text":"t"}]}}', '{"version":1,"replies":{"a":[{"who":"c","at":"2026-11-16T10:00:00Z"}]}}']) assert.ok(parseReplies(bad).error, bad);
  const dir = mkdtempSync(join(tmpdir(), 'board-rep-')); const f = join(dir, 'replies.json');
  assert.deepEqual(loadReplies(f), { replies: {} }); writeFileSync(f, '{ nope'); assert.match(loadReplies(f).error, /not valid JSON/);
});

// ---- reply.mjs core, on copies: never the live board.json
const LIVE = new URL('../board.json', import.meta.url);
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'board-reply-')), sessions = mkdtempSync(join(tmpdir(), 'board-reply-sess-'));
  copyFileSync(LIVE, join(dir, 'board.json'));
  mkdirSync(join(sessions, '2026-11-16', 'decisions', 'disk-cleanup'), { recursive: true });
  return { dir, sessions };
}
const NOW = new Date('2026-11-16T12:00:00.000Z');

test('reply for a hand card goes into board.json comments, valid, same layout, last good kept', () => {
  const { dir, sessions } = fixture(); const before = readFileSync(join(dir, 'board.json'), 'utf8');
  const r = appendReply({ dir, sessions, id: 'board-mock', text: 'Fixed.\n\n**Check** the drawer.', now: NOW });
  assert.equal(r.where, 'board.json');
  const after = readFileSync(join(dir, 'board.json'), 'utf8'), b = parseBoard(after).board, c = b.cards.find(x => x.id === 'board-mock');
  assert.deepEqual(c.comments.at(-1), { who: 'Chief of staff', at: '2026-11-16T12:00:00.000Z', text: 'Fixed.\n\n**Check** the drawer.' });
  assert.equal(readFileSync(join(dir, 'board.json.bak'), 'utf8'), before);
  assert.equal(after.split('\n').length - before.split('\n').length, 5, 'only the new comment\'s lines were added (layout kept)');
  assert.ok(!existsSync(join(dir, 'replies.json')));
});
test('a long reply with no paragraph break, list or heading is refused; the same text as a list is written', () => {
  const { dir, sessions } = fixture(); const wall = 'This is a long answer that runs on as one block. '.repeat(12);
  assert.match(appendReply({ dir, sessions, id: 'board-mock', text: wall, now: NOW }).error, /structured markdown/);
  assert.equal(appendReply({ dir, sessions, id: 'board-mock', text: '**Answer.**\n\n- ' + wall.trim(), now: NOW }).where, 'board.json');
});
test('reply for an auto card goes into replies.json; a second reply appends', () => {
  const { dir, sessions } = fixture(); const id = 'decision:2026-11-16/disk-cleanup';
  assert.equal(appendReply({ dir, sessions, id, text: 'one', now: NOW }).where, 'replies.json');
  assert.equal(appendReply({ dir, sessions, id, text: 'two', now: new Date('2026-11-16T12:05:00Z') }).where, 'replies.json');
  const j = parseReplies(readFileSync(join(dir, 'replies.json'), 'utf8'));
  assert.deepEqual(j.replies[id].map(x => x.text), ['one', 'two']);
  assert.equal(appendReply({ dir, sessions, id: 'agent:t17c', text: 'hi', now: NOW }).kind, 'agent card');
});
test('reply refuses an unknown card, empty text, a broken board.json or replies.json, and writes nothing', () => {
  const { dir, sessions } = fixture();
  assert.match(appendReply({ dir, sessions, id: 'nope', text: 'x' }).error, /no card "nope"/);
  assert.match(appendReply({ dir, sessions, id: 'decision:2026-11-16/gone', text: 'x' }).error, /no card/);
  assert.match(appendReply({ dir, sessions, id: 'board-mock', text: '   ' }).error, /empty/);
  writeFileSync(join(dir, 'replies.json'), '{ half'); const keep = readFileSync(join(dir, 'replies.json'), 'utf8');
  assert.match(appendReply({ dir, sessions, id: 'decision:2026-11-16/disk-cleanup', text: 'x' }).error, /not valid JSON.*nothing written/);
  assert.equal(readFileSync(join(dir, 'replies.json'), 'utf8'), keep);
  writeFileSync(join(dir, 'board.json'), '{ broken');
  assert.match(appendReply({ dir, sessions, id: 'board-mock', text: 'x' }).error, /board.json is not valid/);
  assert.equal(readFileSync(join(dir, 'board.json'), 'utf8'), '{ broken');
});

test('a reply to a "New chat" message is accepted for chat:<recipient> and lands in replies.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-chat-reply-')); const sessions = mkdtempSync(join(tmpdir(), 'board-chat-sess-'));
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ version: 1, asOf: '2026-11-25T09:00:00.000Z', streams: [{ id: 'other', group: 'Dialpad', name: 'Other' }], cards: [] }));
  const r = appendReply({ dir, sessions, id: 'chat:chief', text: 'Got it.' });
  assert.equal(r.where, 'replies.json'); assert.equal(r.kind, 'chat');
  assert.equal(parseReplies(readFileSync(join(dir, 'replies.json'), 'utf8')).replies['chat:chief'][0].text, 'Got it.');
  assert.match(appendReply({ dir, sessions, id: 'chat:', text: 'x' }).error, /no card/);
});
