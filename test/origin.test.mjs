import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRequest } from '../lib/origin.mjs';

const req = (method, headers) => ({ method, headers });
const good = { host: '127.0.0.1:4177', origin: 'http://127.0.0.1:4177', 'x-board-request': '1' };

test('the board page itself is allowed to read and to post', () => {
  assert.equal(checkRequest(req('GET', { host: '127.0.0.1:4177' }), 4177).ok, true);
  assert.equal(checkRequest(req('POST', good), 4177).ok, true);
  assert.equal(checkRequest(req('PUT', { ...good, host: 'localhost:4177', origin: 'http://localhost:4177' }), 4177).ok, true);
});
test('another website cannot post, whatever it sends', () => {
  assert.equal(checkRequest(req('POST', { ...good, origin: 'https://evil.example' }), 4177).ok, false);
  assert.equal(checkRequest(req('POST', { ...good, origin: 'http://127.0.0.1:4177.evil.example' }), 4177).ok, false);
  assert.equal(checkRequest(req('POST', { ...good, origin: 'http://127.0.0.1:9999' }), 4177).ok, false);
  assert.equal(checkRequest(req('POST', { ...good, origin: 'null' }), 4177).ok, false);
});
test('a rebinding host name is rejected even for a read', () => {
  assert.equal(checkRequest(req('GET', { host: 'evil.example:4177' }), 4177).ok, false);
  assert.equal(checkRequest(req('GET', { host: '127.0.0.1:4177.evil.example' }), 4177).ok, false);
});
test('a post needs an Origin and the custom header', () => {
  const { origin, ...noOrigin } = good; const { 'x-board-request': h, ...noHeader } = good;
  assert.equal(checkRequest(req('POST', noOrigin), 4177).ok, false);
  assert.equal(checkRequest(req('POST', noHeader), 4177).ok, false);
});
