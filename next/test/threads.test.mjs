import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialThreadStates, threadAction, threadsFromPayload } from '../src/lib/threads.js';

test('threads normalize from the new payload and the older thread/suggested pair', () => {
  assert.deepEqual(threadsFromPayload({ kind: 'threads', threads: [{ author: 'ana', text: 'Why 240?', suggested: 'Because 240 fits.' }] }),
    [{ author: 'ana', text: 'Why 240?', suggested: 'Because 240 fits.' }]);
  assert.deepEqual(threadsFromPayload({ kind: 'threads', thread: 'Rename this.', suggested: 'Renamed.' }),
    [{ author: null, text: 'Rename this.', suggested: 'Renamed.' }]);
  assert.deepEqual(threadsFromPayload({ kind: 'merge' }), []);
});

test('approve is the only action that posts, and it posts once', () => {
  const states = initialThreadStates([{ suggested: 'A reply.' }, { suggested: 'Another.' }]);
  const edited = threadAction(states, 0, 'edit');
  assert.equal(edited.post, null, 'edit never posts');
  assert.equal(edited.states[0].status, 'editing');

  const skipped = threadAction(states, 1, 'skip');
  assert.equal(skipped.post, null, 'skip never posts');
  assert.equal(skipped.states[1].status, 'skipped');

  const approved = threadAction(states, 0, 'approve');
  assert.equal(approved.post, 'A reply.');
  assert.equal(approved.states[0].status, 'approved');
  assert.equal(threadAction(approved.states, 0, 'approve').post, null, 'a second approve posts nothing');
});

test('an edited reply is what gets posted; an empty one is refused', () => {
  let states = initialThreadStates([{ suggested: 'Draft.' }]);
  states = threadAction(states, 0, 'edit').states;
  states[0].text = 'Edited reply.';
  assert.equal(threadAction(states, 0, 'approve').post, 'Edited reply.');

  const empty = initialThreadStates([{ text: 'Only a comment, no draft.' }]);
  const r = threadAction(empty, 0, 'approve');
  assert.equal(r.post, null);
  assert.match(r.error, /Write a reply/);
  assert.equal(r.states[0].status, 'pending', 'a refused approve leaves the thread as it was');
});

test('a review comment is shown without the bot marker and markdown bold, and the stored text is untouched', async () => {
  const { cleanThreadText } = await import('../src/lib/threads.js');
  assert.equal(cleanThreadText('<!-- ada-local-review v1 -->\n**[blocking]** A user  opens\na chat.'), '[blocking] A user opens a chat.');
  const payload = { kind: 'threads', threads: [{ author: 'a', text: '<!-- x --> **[nit]** rename', suggested: 's' }] };
  assert.equal(threadsFromPayload(payload)[0].text, '[nit] rename');
  assert.equal(payload.threads[0].text, '<!-- x --> **[nit]** rename');
});
