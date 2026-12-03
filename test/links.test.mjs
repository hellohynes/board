import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { contentKey } from '../lib/decisions.mjs';

// The key must equal the one the decision page embeds, so the decisions inbox can match an answer to the page it came from.
const RENDER = join(process.env.HOME || '', 'Projects/design/.agents/skills/decision-surface/scripts/render.mjs');
const SETS = [
  [{ id: 'pick', question: 'Which?', options: [{ id: 'go', label: 'Go' }, { id: 'stop', label: 'Stop' }] }],
  [{ id: 'pick', question: 'Which?', type: 'choice', options: [{ id: 'a', label: 'A' }] }, { id: 'sides', question: 'Sides?', type: 'multi', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] }, { id: 'ship', question: 'Ship?', type: 'toggle' }, { id: 'why', question: 'Why?', type: 'text' }],
];
test('contentKey equals the decision page key', { skip: !existsSync(RENDER) && 'decision-surface script not on this machine' }, async () => {
  const page = await import(RENDER);
  for (const decisions of SETS) assert.equal(contentKey(decisions), page.contentKey({ decisions }));
});

test('contentKey changes when a question, option or type is asked again differently', () => {
  const base = contentKey(SETS[0]);
  assert.notEqual(contentKey([{ ...SETS[0][0], question: 'Which one?' }]), base);
  assert.notEqual(contentKey([{ ...SETS[0][0], options: [{ id: 'go', label: 'Ship' }, { id: 'stop', label: 'Stop' }] }]), base);
  assert.notEqual(contentKey([{ ...SETS[0][0], type: 'multi' }]), base);
  assert.equal(contentKey([{ ...SETS[0][0], type: 'choice' }]), base, 'the default type does not change the key');
});
