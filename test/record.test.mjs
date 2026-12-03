import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { safeName, writeRecord, updateDelivery, MAX_ATTACHMENT } from '../lib/record.mjs';
import { formatMessage } from '../lib/hc.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'board-test-'));
function upload(dir, name, bytes) { const p = join(dir, 'u-' + Math.random().toString(36).slice(2)); writeFileSync(p, bytes); return { path: p, name, size: bytes.length, type: 'image/png' }; }

test('file names lose paths, spaces and odd characters', () => {
  assert.equal(safeName('../../etc/pass wd.png'), 'pass_wd.png');
  assert.equal(safeName('.hidden'), 'hidden');
  assert.equal(safeName('Screenshot 2026-11-15 at 9.41.02 AM.png'), 'Screenshot_2026-11-15_at_9.41.02_AM.png');
  assert.equal(safeName(''), 'file');
});
test('a record is written as inbox/<id>.json with its attachments beside it, names kept unique', () => {
  const dir = tmp();
  const { record, file } = writeRecord(dir, { kind: 'answer', clientId: 'c-1', text: 'ok', card: { id: 'ryte-69', title: 'T', stream: 'ryte' }, option: { id: 'ready', label: 'Ready' }, delivery: { status: 'pending' } },
    [upload(dir, 'a b.png', Buffer.from('one')), upload(dir, 'a b.png', Buffer.from('two'))], new Date('2026-11-15T10:20:30.123Z'));
  assert.equal(record.id, '20261115-102030-123-ryte-69');
  assert.deepEqual(record.files.map(f => f.name), ['a_b.png', 'a_b-2.png']);
  assert.equal(readFileSync(record.files[1].path, 'utf8'), 'two');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).option.id, 'ready');
  assert.ok(existsSync(join(dir, record.id)));
  updateDelivery(file, { status: 'sent' });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).delivery.status, 'sent');
});
test('two records in the same millisecond do not overwrite each other', () => {
  const dir = tmp(), at = new Date('2026-11-15T10:20:30.123Z');
  const a = writeRecord(dir, { kind: 'chat', text: 'a', to: { id: 'chief', label: 'Chief' } }, [], at), b = writeRecord(dir, { kind: 'chat', text: 'b', to: { id: 'chief', label: 'Chief' } }, [], at);
  assert.notEqual(a.record.id, b.record.id); assert.equal(readdirSync(dir).filter(f => f.endsWith('.json')).length, 2);
});
test('an attachment over 25 MB is refused', () => {
  const dir = tmp();
  assert.throws(() => writeRecord(dir, { kind: 'chat', text: 'x', to: { id: 'chief', label: 'Chief' } }, [{ path: join(dir, 'nothing'), name: 'big.png', size: MAX_ATTACHMENT + 1 }]), /over 25 MB/);
});
test('every delivered message ends with the exact reply command for its card or chat, so the receiver can answer on the board', () => {
  assert.match(formatMessage({ kind: 'comment', card: { id: 'decision:2026-11-16/one', title: 'T', stream: 's' }, text: 'x', files: [] }), / reply-on-board: node ~\/notes\/board\/bin\/reply\.mjs decision:2026-11-16\/one "<your reply>"$/);
});
test('the delivered message is one line, with user text kept out of any shell syntax', () => {
  const m = formatMessage({ kind: 'answer', card: { id: 'c1', title: 'Title\nwith newline' }, option: { id: 'ready', label: 'Ready' }, text: 'a "quote" $(rm -rf /)\nsecond line', files: [{ path: '/x/y.png' }], file: '/x/r.json' });
  assert.equal(m.includes('\n'), false);
  assert.match(m, /^BOARD ANSWER card=c1 title=Title ⏎ with newline option=ready \(Ready\) notes=a "quote" \$\(rm -rf \/\) ⏎ second line attachments=\/x\/y\.png record=\/x\/r\.json reply-on-board: node ~\/notes\/board\/bin\/reply\.mjs c1 "<your reply>"$/);
  assert.match(formatMessage({ kind: 'chat', to: { id: 'ryte', label: 'Ryte lead' }, text: 'hi', files: [] }), /^BOARD CHAT to=Ryte lead hi reply-on-board: node ~\/notes\/board\/bin\/reply\.mjs chat:ryte "<your reply>"$/);
});
