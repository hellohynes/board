// Back and forward: a fake browser history drives the real controller and the real address format.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNav } from '../src/lib/nav.js';
import { formatNav, parseNav } from '../src/lib/hash.js';

// A history that behaves like the browser's: entries, an index, pushState drops the forward entries, back and forward move the index.
function browser() {
  const entries = [{ state: null, hash: '' }];
  let i = 0;
  const location = { pathname: '/', search: '', get hash() { return entries[i].hash; } };
  const urlHash = url => (url.includes('#') ? url.slice(url.indexOf('#')) : '');
  const history = {
    get state() { return entries[i].state; },
    pushState(state, _t, url) { entries.splice(i + 1); entries.push({ state, hash: urlHash(url) }); i += 1; },
    replaceState(state, _t, url) { entries[i] = { state, hash: urlHash(url) }; },
    back() { if (i > 0) i -= 1; }, forward() { if (i < entries.length - 1) i += 1; },
  };
  return { location, history };
}
const ui = { card: '', tab: 'board', effort: '', area: '' }; // the page's state, which an address would restore
const applyAddress = loc => { Object.assign(ui, { card: '', tab: 'board', effort: '', area: '' }, Object.fromEntries(Object.entries(parseNav(loc.hash)).filter(([, v]) => v))); };

test('Back and Forward restore the opened card and the filter, and the buttons know when there is nowhere to go', () => {
  const { location, history } = browser();
  const nav = createNav({ history, location });
  nav.start({ ...ui });
  assert.equal(nav.canBack, false); assert.equal(nav.canForward, false);

  ui.effort = 'dialtone-resizable'; nav.sync({ ...ui });                 // click an effort chip
  ui.card = 'decision:2026-12-16/pick-one'; nav.sync({ ...ui });         // open a card
  assert.equal(nav.canBack, true); assert.equal(nav.canForward, false);
  assert.equal(location.hash, formatNav({ card: 'decision:2026-12-16/pick-one', effort: 'dialtone-resizable' }));

  nav.back(); nav.popped(); applyAddress(location);                       // Back: the card closes, the filter stays
  assert.deepEqual(ui, { card: '', tab: 'board', effort: 'dialtone-resizable', area: '' });
  assert.equal(nav.canBack, true); assert.equal(nav.canForward, true);

  nav.back(); nav.popped(); applyAddress(location);                       // Back again: the full board
  assert.deepEqual(ui, { card: '', tab: 'board', effort: '', area: '' });
  assert.equal(nav.canBack, false);

  nav.forward(); nav.popped(); nav.forward(); nav.popped(); applyAddress(location); // Forward twice: filter, then card
  assert.equal(ui.card, 'decision:2026-12-16/pick-one'); assert.equal(ui.effort, 'dialtone-resizable');
  assert.equal(nav.canForward, false);
});

test('a new change after Back drops the forward entries; stepping with J and K replaces the entry instead of adding one', () => {
  const { location, history } = browser();
  const nav = createNav({ history, location });
  Object.assign(ui, { card: '', tab: 'board', effort: '', area: '' });
  nav.start({ ...ui });
  ui.tab = 'efforts'; nav.sync({ ...ui });
  nav.back(); nav.popped(); applyAddress(location);
  assert.equal(nav.canForward, true);
  ui.area = 'ada'; nav.sync({ ...ui });
  assert.equal(nav.canForward, false, 'the Efforts entry is gone');
  ui.card = 'a'; nav.sync({ ...ui });
  nav.replaceNext(); ui.card = 'b'; nav.sync({ ...ui });                  // J: the next card
  nav.replaceNext(); ui.card = 'c'; nav.sync({ ...ui });
  nav.back(); nav.popped(); applyAddress(location);
  assert.equal(ui.card, '', 'one Back leaves the stepped cards: they were one entry');
  assert.equal(ui.area, 'ada');
});

test('an address with no part of ours reads as the plain board, and an old #card= link still names its card', () => {
  assert.deepEqual(parseNav(''), { card: '', tab: '', effort: '', area: '', by: '' });
  assert.equal(parseNav('#card=C-4F2A').card, 'C-4F2A');
  assert.equal(formatNav({ card: '', tab: 'board', effort: '', area: '', by: 'stage' }), '');
  assert.equal(formatNav({ by: 'area' }), '#by=area', 'the Area view is named in the address; Stage is the default and is left out');
  assert.equal(parseNav('#tab=efforts&by=area&area=ada').by, 'area');
});
