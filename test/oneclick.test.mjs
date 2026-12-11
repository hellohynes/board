import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFolder, validateAnswers } from '../lib/decisions.mjs';
import { formItems, readAnswers } from '../next/src/lib/rounds.js';
import { oneClickOf, oneClickAnswer, changeAnswer } from '../next/src/lib/oneclick.js';

const PLAN = { id: 'go', title: 'Go ahead with the plan?', question: 'Show the chat record in the drawer.', type: 'choice', status: 'open', options: [{ id: 'sure', label: 'Sure' }, { id: 'not-yet', label: 'Not yet' }], recommended: 'sure', oneClick: true };

function cardWith(decisions) {
  const sessions = mkdtempSync(join(tmpdir(), 'board-oneclick-'));
  mkdirSync(join(sessions, '2026-12-10', 'decisions', 'plan'), { recursive: true });
  writeFileSync(join(sessions, '2026-12-10', 'decisions', 'plan', 'decisions.json'), JSON.stringify({ version: 1, title: 'Plan', decisions }));
  return readFolder(sessions, '2026-12-10', 'plan').card;
}
const itemsOf = card => formItems(card.decision);

test('a flagged single choice question becomes buttons: options in order, the first primary', () => {
  const view = oneClickOf(itemsOf(cardWith([PLAN])));
  assert.deepEqual(view.buttons, [{ id: 'sure', label: 'Sure', primary: true }, { id: 'not-yet', label: 'Not yet', primary: false }]);
});

test('without the flag, with a second open question, or for a non-choice question, the card is an ordinary form', () => {
  assert.equal(oneClickOf(itemsOf(cardWith([{ ...PLAN, oneClick: undefined }]))), null);
  assert.equal(oneClickOf(itemsOf(cardWith([PLAN, { ...PLAN, id: 'second', oneClick: undefined }]))), null);
  assert.equal(oneClickOf(itemsOf(cardWith([{ id: 'why', title: 'Why', question: 'Why?', type: 'text', status: 'open', oneClick: true }]))), null);
});

test('a click sends exactly what picking the option in the form and pressing Send answers sends', () => {
  const card = cardWith([PLAN]), items = itemsOf(card);
  const fromForm = readAnswers(items, () => ({ pick: 'sure', picks: [], text: '', note: '' })).answers;
  const click = oneClickAnswer(items[0], 'sure');
  assert.deepEqual([click], fromForm);
  assert.deepEqual(click, { id: 'go', option: 'sure' });
  // The server takes it as the normal single-choice answer.
  assert.deepEqual(validateAnswers(card, [click]), { answers: [{ id: 'go', option: 'sure' }] });
  assert.equal(oneClickAnswer(items[0], 'not-an-option'), null);
});

test('Change it sends the note as the board\'s own "Other" answer, and an empty note sends nothing', () => {
  const card = cardWith([PLAN]), item = itemsOf(card)[0];
  const a = changeAnswer(item, '  Do it after the release.  ');
  assert.deepEqual(a, { id: 'go', escape: 'other', text: 'Do it after the release.' });
  assert.deepEqual(validateAnswers(card, [a]), { answers: [{ id: 'go', escape: 'other', text: 'Other: Do it after the release.' }] });
  assert.equal(changeAnswer(item, '   '), null);
});
