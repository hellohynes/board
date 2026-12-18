import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onArchiveKey } from '../src/lib/archiveKey.js';

// A keydown with a target that answers closest() the way the page's elements do: `in` lists the selectors it sits inside.
const el = ({ tag = 'button', id = '', inside = [] } = {}) => ({
  tagName: tag, isContentEditable: false,
  getAttribute: () => id,
  closest(sel) {
    if (inside.some(s => sel.includes(s))) return this;
    return id && sel.includes('.card[data-id]') ? this : null;
  },
});
const key = (k, target, extra = {}) => ({ key: k, target, repeat: false, defaultPrevented: false, preventDefault() { this.prevented = true; }, ...extra });

const mk = () => {
  const calls = [];
  return {
    calls,
    deps: {
      view: null,
      cardById: { c1: { id: 'c1' }, old: { id: 'old', archived: { at: 1 } } },
      effortCardById: { e1: { id: 'e1', title: 'Effort one', state: 'open' }, e2: { id: 'e2', title: 'Done one', state: 'done' } },
      archiveCard: id => calls.push(['card', id]),
      archiveEffort: ec => calls.push(['effort', ec.id]),
    },
  };
};

test('Delete and Backspace archive the focused board card; a field, a modifier or a repeat does not', async () => {
  const { calls, deps } = mk();
  assert.equal(await onArchiveKey(key('Delete', el({ id: 'c1' })), deps), true);
  assert.equal(await onArchiveKey(key('Backspace', el({ id: 'c1' })), deps), true);
  assert.deepEqual(calls, [['card', 'c1'], ['card', 'c1']]);
  calls.length = 0;
  const typing = key('Backspace', el({ tag: 'textarea', id: 'c1', inside: ['textarea'] }));
  assert.equal(await onArchiveKey(typing, deps), false);
  assert.equal(typing.prevented, undefined, 'a Backspace in a field is left alone');
  assert.equal(await onArchiveKey(key('Delete', el({ id: 'c1' }), { metaKey: true }), deps), false);
  assert.equal(await onArchiveKey(key('Delete', el({ id: 'c1' }), { repeat: true }), deps), false);
  assert.equal(await onArchiveKey(key('Delete', el({ id: 'old' })), deps), false, 'an archived card is not archived again');
  assert.deepEqual(calls, []);
});

test('the open panel is never archived by the key; a focused effort card goes through the Archive button action', async () => {
  const { calls, deps } = mk();
  const panel = el({ tag: 'aside' });
  assert.equal(await onArchiveKey(key('Delete', panel), { ...deps, view: { type: 'card', id: 'c1' } }), false, 'focus on the panel, the state right after every open');
  assert.equal(await onArchiveKey(key('Backspace', panel), { ...deps, view: { type: 'effortcard', id: 'effort:e1' } }), false);
  assert.equal(await onArchiveKey(key('Delete', el({ id: 'effort:e1' })), deps), true);
  assert.equal(await onArchiveKey(key('Delete', el({ id: 'effort:e2' })), deps), false, 'a done effort has no Archive button, so no key');
  assert.deepEqual(calls, [['effort', 'e1']]);
});
