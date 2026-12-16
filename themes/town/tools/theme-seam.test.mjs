// The theme seam (round 8, answer 3). Run: node --test --test-concurrency=1 themes/town/tools/theme-seam.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickTheme, THEMES, DEFAULT_THEME } from '../../../town/engine/frontier/themes/index.js';
import { STEPS } from '../../../town/engine/frontier/building-rule.js';

test('#theme= wins over the remembered theme, which wins over the default; only a known theme is remembered', () => {
  assert.deepEqual(pickTheme('#layout=d3&theme=denver', null), { theme: THEMES.denver, unknown: null, remember: true });
  assert.deepEqual(pickTheme('', 'denver'), { theme: THEMES.denver, unknown: null, remember: false });
  assert.equal(pickTheme('', null).theme.id, DEFAULT_THEME);
  const bad = pickTheme('#theme=cheyenne', 'denver');
  assert.deepEqual([bad.theme.id, bad.unknown, bad.remember], [DEFAULT_THEME, 'cheyenne', false], 'an unknown theme falls back and is reported, never stored');
  assert.equal(pickTheme('#theme=__proto__', null).unknown, '__proto__');
});

test('every theme maps every step of the building rule to a model slot', () => {
  for (const t of Object.values(THEMES)) assert.deepEqual(Object.keys(t.steps).sort(), STEPS.map(s => s.id).sort(), t.id);
});
