// End-to-end, headless. Sends only to a throwaway `cat` terminal it starts itself, never to t1 or a lead.
// Run: node test/e2e.mjs
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, renameSync, readFileSync, writeFileSync, readdirSync, existsSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import assert from 'node:assert/strict';
import { startBoard } from '../server.mjs';
import { contentKey } from '../lib/decisions.mjs';

const pw = [process.env.BOARD_PW, join(process.env.HOME, 'Projects/design/node_modules/.pnpm'), join(process.env.HOME, '.herdr/worktrees/design/tidewater-preview/node_modules/.pnpm')].filter(Boolean).find(d => existsSync(join(d, 'playwright@1.62.1')));
const { chromium } = createRequire(join(pw, 'playwright@1.62.1/node_modules/playwright/package.json'))('playwright');
const hc = (...a) => execFileSync('hc', a, { encoding: 'utf8' });
const WATCH = 40000; // file-change events can be slow or missed on a busy machine; the server polls every 30 s, so wait longer than that
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 12000) { const t = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('timed out waiting'); await sleep(150); } }

const cat = JSON.parse(hc('run', '--bg', '--json', '--name', 'board-e2e-cat', 'cat')).address;
const adaCat = JSON.parse(hc('run', '--bg', '--json', '--name', 'board-e2e-ada-cat', 'cat')).address; // stands in for the Ada chief; the real chiefs are never typed into
let a, b, browser, foreign; const ok = [];
const pass = m => { ok.push(m); console.log('ok -', m); };
try {
  // a board that cannot reach any real terminal: no lead or card terminals
  const dir = mkdtempSync(join(tmpdir(), 'board-e2e-'));
  const board = JSON.parse(readFileSync(new URL('../board.json', import.meta.url), 'utf8'));
  Object.assign(board.cards.find(c => c.id === 'chip-redesign'), { col: 'building', status: 'Working' }); // the live board.json may have it Done (a collapsed column); the test needs it visible
  board.streams.forEach(s => { if (s.lead) delete s.lead.terminal; }); board.cards.forEach(c => delete c.terminal);
  // the test needs one hand card with options waiting on the user, whatever the live board.json holds today
  board.cards.push({ ...board.cards.find(c => c.id === 'chip-redesign'), id: 'e2e-live', title: 'Zebra gap card' });
  board.cards.push({ ...board.cards.find(c => c.stream === 'ryte'), id: 'e2e-hand', col: 'waiting', status: 'Awaiting you', pin: true, comments: [], drawer: { summary: 'Hand card for the e2e test.', options: [{ id: 'ready', label: 'Ready to merge', detail: 'd' }, { id: 'later', label: 'Later', detail: 'd' }], recommended: 'ready' } });
  // an Ada stream and a card in it: its comments go to the Ada chief, not the chief
  board.streams.push({ id: 'ada-e2e', group: 'Dialpad', name: 'Ada e2e' });
  board.cards.push({ ...board.cards.find(c => c.id === 'chip-redesign'), id: 'e2e-ada', stream: 'ada-e2e', title: 'Ada route card', col: 'idle', status: 'Idle', pin: true, comments: [] });
  // longest-text card: nothing in it may push a column or the page sideways
  const LONG = 'verylongunbrokenidentifier_' + 'x'.repeat(90);
  board.cards.push({ ...board.cards.find(c => c.id === 'chip-redesign'), id: 'e2e-long', title: LONG + ' title', ref: 'DDT-2616', branch: 'feature/' + LONG, line: LONG, need: LONG, col: 'idle', status: 'Idle', pin: true, comments: [{ who: 'You', at: '2026-11-16T10:00:00.000Z', text: 'c' }, { who: 'Chief of staff', at: '2026-11-16T11:00:00.000Z', text: 'r' }] });
  writeFileSync(join(dir, 'board.json'), JSON.stringify(board, null, 1));
  const sess = mkdtempSync(join(tmpdir(), 'board-e2e-sessions-')), sessB = mkdtempSync(join(tmpdir(), 'board-e2e-sessions-b-'));
  const strm = mkdtempSync(join(tmpdir(), 'board-e2e-streams-'));
  a = await startBoard({ port: 4388, dir, sessions: sess, streamsDir: strm, chief: cat, adaChief: adaCat, noDerive: true, noBuild: true });
  const dirB = mkdtempSync(join(tmpdir(), 'board-e2e-b-')); writeFileSync(join(dirB, 'board.json'), JSON.stringify(board));
  b = await startBoard({ port: 4389, dir: dirB, sessions: sessB, streamsDir: sessB, chief: 'tnotthere', adaChief: 'tnotthere2', noDerive: true, noBuild: true });

  // BOARD_CHROME=/path/to/chrome uses an installed Chrome (still headless) when Playwright's own browser is not downloaded
  browser = await chromium.launch({ headless: true, ...(process.env.BOARD_CHROME ? { executablePath: process.env.BOARD_CHROME } : {}) });
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errs = globalThis.__errs = []; page.on('console', m => { if (['error', 'warning'].includes(m.type())) errs.push(m.text()); }); page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://127.0.0.1:4388/', { waitUntil: 'networkidle' });
  await page.waitForSelector('.card');
  assert.equal(await page.locator('.card').count(), board.cards.length); pass(`page loads ${board.cards.length} cards from /api/state`);

  // ---- layout: no sideways scroll in any column or the page; the panel control sits in the header and drives the mode
  const noSide = () => page.evaluate(() => { const bad = []; for (const el of [...document.querySelectorAll('.col__cards, .drawer__body')].concat([document.documentElement])) if (el.scrollWidth > el.clientWidth + 1) bad.push(el.className + ' ' + el.scrollWidth + '>' + el.clientWidth);
    for (const c of document.querySelectorAll('.card')) { const cr = c.getBoundingClientRect(), p = c.closest('.col__cards').getBoundingClientRect(); for (const k of c.querySelectorAll('*')) { const r = k.getBoundingClientRect(); if (r.width && r.right > cr.right + 1) { bad.push('inside card: ' + k.className + ' ' + Math.round(r.right - cr.right)); break; } } if (cr.right > p.right + 1) bad.push('card past its column'); }
    return bad; });
  assert.deepEqual(await noSide(), [], 'no column scrolls sideways at 1440'); pass('no column or page scrolls sideways at 1440 (longest text card)');
  assert.equal(await page.locator('header.top [data-mode]').count(), 0); await page.click('#settings-btn'); await page.waitForSelector('#drawer .panel-mode'); pass('Beside/Over control is in the settings view, not the header');
  assert.equal(await page.getAttribute('#work', 'data-mode'), 'push'); assert.equal(await page.getAttribute('.panel-mode [data-mode=push]', 'aria-pressed'), 'true');
  await page.click('.panel-mode [data-mode=overlay]');
  assert.equal(await page.getAttribute('#work', 'data-mode'), 'overlay'); assert.equal(await page.getAttribute('.panel-mode [data-mode=overlay]', 'aria-pressed'), 'true'); assert.equal(await page.getAttribute('.panel-mode [data-mode=push]', 'aria-pressed'), 'false');
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('board.layout'))).mode, 'overlay'); pass('the control switches the panel mode and the choice is saved'); await page.click('#drawer-close');
  await page.evaluate(() => document.querySelector('[data-open="e2e-long"]').click()); await page.waitForSelector('#drawer:not([hidden])');
  const sheet = await page.evaluate(() => { const d = document.getElementById('drawer').getBoundingClientRect(), w = document.getElementById('work').getBoundingClientRect(), cs = getComputedStyle(document.getElementById('drawer')); return { top: d.top - w.top, right: w.right - d.right, bottom: w.bottom - d.bottom, radius: cs.borderTopLeftRadius + cs.borderBottomRightRadius, dim: getComputedStyle(document.getElementById('work'), '::before').content, shadow: cs.boxShadow !== 'none' }; });
  assert.deepEqual([sheet.top, sheet.right, sheet.bottom], [16, 16, 16]); assert.equal(sheet.radius, '16px16px'); assert.equal(sheet.dim, '""'); assert.ok(sheet.shadow); pass('overlay drawer floats 16px in from the top, right and bottom, rounded, with the board dimmed behind');
  assert.deepEqual(await noSide(), [], 'the open drawer does not scroll sideways'); pass('no sideways scroll with the drawer open');
  await page.click('#drawer-close'); await page.click('#settings-btn'); await page.click('.panel-mode [data-mode=push]'); await page.click('#drawer-close'); assert.equal(await page.getAttribute('#work', 'data-mode'), 'push');
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 800 } })).newPage(); await phone.goto('http://127.0.0.1:4388/', { waitUntil: 'networkidle' }); await phone.waitForSelector('.card');
  assert.deepEqual(await phone.evaluate(() => { const bad = []; for (const el of [...document.querySelectorAll('.col__cards, .col')].concat([document.documentElement])) if (el.scrollWidth > el.clientWidth + 1) bad.push(el.className + ' ' + el.scrollWidth + '>' + el.clientWidth); return bad; }), [], 'no sideways scroll at 390');
  await phone.close(); pass('no sideways scroll at 390');

  // ---- answer with a pasted image
  const png = await page.evaluate(() => new Promise(res => { const c = document.createElement('canvas'); c.width = 30; c.height = 20; c.getContext('2d').fillRect(0, 0, 30, 20); c.toBlob(async b => res(Array.from(new Uint8Array(await b.arrayBuffer()))), 'image/png'); }));
  await page.evaluate(() => document.querySelector('[data-open="e2e-hand"]').click());
  await page.evaluate(bytes => { const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(bytes)], 'image.png', { type: 'image/png' })); document.getElementById('answer-notes').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, png);
  await page.check('#drawer input[value=ready]'); await page.fill('#answer-notes', 'looks good\nsecond line with $(whoami) and "quotes"');
  await page.click('#answer-form button[type=submit]');
  await page.waitForSelector('#answer-last .send-status:has-text("Sent to")', { timeout: 15000 });
  pass('UI shows Sent for the answer');
  const inbox = join(dir, 'inbox'), recs = readdirSync(inbox).filter(f => f.endsWith('.json'));
  assert.equal(recs.length, 1);
  const rec = JSON.parse(readFileSync(join(inbox, recs[0]), 'utf8'));
  assert.equal(rec.kind, 'answer'); assert.equal(rec.option.id, 'ready'); assert.equal(rec.delivery.status, 'sent'); assert.equal(rec.files.length, 1);
  assert.ok(existsSync(rec.files[0].path)); assert.equal(statSync(rec.files[0].path).size, png.length);
  assert.match(rec.files[0].name, /^screenshot-\d+\.png$/);
  pass('record and the pasted image landed in the inbox (' + rec.files[0].name + ', ' + png.length + ' bytes)');
  const screen = await until(() => { const s = hc('read', cat); return s.includes('BOARD ANSWER card=e2e-hand') && s.includes(rec.files[0].path) ? s : null; });
  assert.ok(screen.includes('notes=looks good ⏎ second line with $(whoami) and "quotes"')); assert.ok(screen.includes('option=ready (Ready to merge)')); assert.ok(!/\n\s*second line/.test(screen.split('BOARD ANSWER')[1].split('\n')[0] + '\n'));
  pass('the one-line message arrived in the test terminal, user text untouched');

  // ---- comment and chat (to a lead without a terminal: goes to the chief with to=<who>)
  await page.evaluate(() => document.querySelector('[data-open="chip-redesign"]').click());
  await page.fill('#comment-text', 'comment from e2e'); await page.click('#comment-form button[type=submit]');
  await page.waitForSelector('#thread .cmt:has-text("comment from e2e") .cmt__sent'); await until(() => hc('read', cat).includes('BOARD COMMENT card=chip-redesign'));
  pass('comment sent and delivered');

  // ---- slice 3: a comment moves the card to Responding until the chief replies (bin/reply.mjs), then it returns and shows a new-reply dot
  const REPLY = new URL('../bin/reply.mjs', import.meta.url).pathname, renv = { ...process.env, BOARD_DIR: dir, BOARD_SESSIONS: sess };
  const reply = (id, text) => execFileSync(process.execPath, [REPLY, id, text], { encoding: 'utf8', env: renv });
  await page.waitForSelector('[data-col="responding"] .card[data-id="chip-redesign"]', { timeout: WATCH });
  assert.match(await page.textContent('.card[data-id="chip-redesign"] .resp-line'), /Responding to your comment[\s\S]*comment from e2e/);
  assert.match(await page.textContent('#drawer .resp-banner'), /Responding to your comment[\s\S]*comment from e2e[\s\S]*No reply from the chief yet/);
  assert.match(await page.textContent('#thread .cmt:has-text("comment from e2e")'), /Delivered to the chief/);
  assert.match(await page.textContent('#thread #wait-line'), /Sent, waiting for a reply\s*· \d+s|Sent, waiting for a reply\s*· \d+m/);
  assert.equal(await page.locator('[data-col="responding"] .card[data-id="e2e-hand"]').count(), 0, 'a pinned card keeps its column');
  assert.ok(await page.locator('[data-col="waiting"] .card[data-id="e2e-hand"] .resp-line').count(), 'but still shows the Responding mark');
  pass('a comment moves the card to Responding with the comment text, time and auto marker; a pinned card keeps its column and shows the mark');
  await page.click('#drawer-close');
  assert.match(reply('chip-redesign', 'Reply **from the chief** for e2e'), /replied to chip-redesign \(hand card, board\.json\)/);
  await page.waitForSelector('[data-col="responding"] .card[data-id="chip-redesign"]', { state: 'detached', timeout: WATCH });
  assert.ok(await page.locator('.card[data-id="chip-redesign"].card--newreply .reply-dot').isVisible()); assert.equal(await page.locator('.card[data-id="chip-redesign"] .resp-line').count(), 0);
  await page.evaluate(() => document.querySelector('[data-open="chip-redesign"]').click());
  assert.match(await page.textContent('#thread'), /comment from e2e[\s\S]*Reply from the chief for e2e/); assert.ok(await page.locator('#thread .cmt--reply strong:has-text("from the chief")').count());
  assert.equal(await page.locator('#thread #wait-line').count(), 0, 'no waiting line once a reply exists'); assert.match(await page.textContent('#thread .cmt--reply .cmt__after'), /replied after \d+[smhd]/);
  await page.click('#drawer-close');
  assert.equal(await page.locator('.card[data-id="chip-redesign"].card--newreply').count(), 0, 'the dot is gone once the drawer was opened');
  pass('bin/reply.mjs on a hand card: it leaves Responding, the reply shows in the thread after your comment, the new-reply dot clears when opened');
  await page.click('#chat-btn'); await page.selectOption('#chat-to', 'ryte'); await page.fill('#chat-text', 'chat from e2e'); await page.keyboard.press('Enter');
  await page.waitForSelector('#chat-thread .msg:has-text("chat from e2e") .cmt__sent');
  await until(() => hc('read', cat).includes('BOARD CHAT to=Ryte lead chat from e2e'));
  assert.match(await page.textContent('#chat-thread .msg .msg__meta'), /Sent to the chief of staff \(for Ryte lead\)/);
  pass('chat sent; a lead with no terminal falls back to the chief, and the UI says so');
  assert.match(await page.textContent('#chat-thread .msg--wait'), /Sent to Ryte lead, waiting for a reply/);
  assert.match(reply('chat:ryte', 'Chat reply **for e2e**'), /replied to chat:ryte \(chat, replies\.json\)/);
  await page.waitForSelector('#chat-thread .msg--reply:has-text("Chat reply for e2e")', { timeout: WATCH });
  assert.equal(await page.locator('#chat-thread .msg--wait').count(), 0);
  pass('a chat reply written with reply.mjs chat:<stream> shows in the chat thread and clears the waiting line');
  await page.click('#drawer-close');

  // ---- refresh, 12-hour times, archive and restore
  assert.match(await page.textContent('#fresh-text'), /Live · updated \d{1,2}:\d\d [AP]M|Live · waiting/); assert.equal(await page.isVisible('#refresh-btn'), false, 'Refresh shows only when offline or stale');
  await page.evaluate(() => { window.__marker = 'kept'; document.querySelector('[data-open="chip-redesign"]').click(); });
  await page.fill('#comment-text', 'typed, not sent'); await page.evaluate(() => { document.getElementById('refresh-btn').hidden = false; }); await page.click('#refresh-btn'); // the button is only shown when stale or offline; reveal it to exercise the Refresh path
  await page.waitForFunction(() => /^Refreshed \d{1,2}:\d\d [AP]M$/.test(document.getElementById('fresh-text').textContent), null, { timeout: 15000 });
  assert.equal(await page.inputValue('#comment-text'), 'typed, not sent'); assert.equal(await page.evaluate(() => window.__marker), 'kept');
  assert.ok(await page.locator('#drawer:not([hidden]) #drawer-title:has-text("chip")').count() || await page.isVisible('#drawer'), 'the drawer stays open');
  pass('Refresh reloads state, says "Refreshed 2:31 PM" in 12-hour time, and keeps the open card and typed text');
  await page.fill('#comment-text', '');
  const waitingBefore = Number(await page.textContent('#waiting-count'));
  await page.click('#drawer-close');
  await page.evaluate(() => document.querySelector('[data-open="e2e-hand"]').click());
  assert.equal(Number(await page.textContent('#waiting-count')), waitingBefore);
  await page.click('#drawer [data-archive="e2e-hand"]');
  await page.waitForSelector('.card[data-id="e2e-hand"]', { state: 'detached', timeout: 10000 });
  assert.equal(Number(await page.textContent('#waiting-count')), waitingBefore - 1, 'an archived Waiting card leaves the Waiting total');
  assert.equal(await page.locator('[data-col="done"] .card[data-id="e2e-hand"]').count(), 0, 'and it is not shown as Done');
  assert.ok(await page.isVisible('#drawer') === false, 'the drawer closes after archiving');
  await page.click('#view-archived'); await page.waitForSelector('#archived [data-arow="e2e-hand"]');
  assert.match(await page.textContent('#view-archived'), /Archived 1/);
  await page.click('#archived [data-restore="e2e-hand"]'); await page.waitForSelector('#archived [data-arow="e2e-hand"]', { state: 'detached', timeout: 10000 });
  await page.click('#view-board'); await page.waitForSelector('.card[data-id="e2e-hand"]');
  assert.equal(Number(await page.textContent('#waiting-count')), waitingBefore);
  await page.hover('.card[data-id="chip-redesign"]'); await page.click('.card[data-id="chip-redesign"] [data-archive]');
  await page.waitForSelector('.card[data-id="chip-redesign"]', { state: 'detached', timeout: 10000 });
  await page.click('#toast [data-restore]'); await page.waitForSelector('.card[data-id="chip-redesign"]', { timeout: 10000 });
  pass('archive from the drawer and from the card, list in Archived, restore, Undo; an archived Waiting card leaves the Waiting total and is not Done');


  // ---- per-card links: #card=<id> opens the drawer, archived ids open in Archived, unknown ids only show a notice
  await page.evaluate(() => document.querySelector('[data-open="chip-redesign"]').click());
  assert.equal(await page.evaluate(() => location.hash), '#card=chip-redesign', 'opening a card by hand puts its link in the address bar');
  await page.fill('#comment-text', 'typed in the first tab');
  let page2 = await page.context().newPage();
  const fresh = async hash => { await page2.close(); page2 = await page.context().newPage(); await page2.goto('http://127.0.0.1:4388/' + hash); await page2.waitForSelector('.card', { state: 'attached' }); }; // a hash-only goto would not reload
  await page2.goto('http://127.0.0.1:4388/#card=e2e-hand'); await page2.waitForSelector('#drawer:not([hidden])', { timeout: 10000 });
  assert.equal(await page2.evaluate(() => location.hash), '#card=e2e-hand'); assert.ok(await page2.locator('#drawer [data-archive="e2e-hand"]').count(), 'the drawer is the linked card');
  assert.equal(await page.inputValue('#comment-text'), 'typed in the first tab', 'a link opened in another tab leaves typed text alone');
  await page.fill('#comment-text', ''); await page.click('#drawer-close'); assert.equal(await page.evaluate(() => location.hash), '', 'closing the card clears the link');
  await fresh('#card=no-such-card'); await page2.waitForSelector('#toast:not([hidden]):has-text("No card with this id")');
  assert.ok(await page2.isHidden('#drawer'), 'an unknown id opens nothing'); assert.ok(await page2.isVisible('#board'), 'and leaves the board as it is');
  const archive = (id, archived) => page.evaluate(async ([cardId, a]) => (await fetch('/api/archive', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Board-Request': '1' }, body: JSON.stringify({ cardId, archived: a }) })).ok, [id, archived]);
  assert.ok(await archive('e2e-live', true)); await page.waitForSelector('.card[data-id="e2e-live"]', { state: 'detached', timeout: 10000 });
  await fresh('#card=e2e-live'); await page2.waitForSelector('#drawer:not([hidden])');
  assert.ok(await page2.isVisible('#archived'), 'an archived card opens in the Archived view'); assert.ok(await page2.isHidden('#board'));
  assert.ok(await archive('e2e-live', false)); await page2.close();
  pass('a #card link opens that card (also in another tab without touching typed text), archived ids open in Archived, unknown ids show a notice');

  // ---- routing: an Ada card goes to the Ada chief, a Dialpad card to the chief
  await page.evaluate(() => document.querySelector('[data-open="e2e-ada"]').click()); await page.waitForSelector('#comment-form');
  assert.match(await page.textContent('#comment-form label'), /Comment for the Ada chief of staff/); assert.match(await page.textContent('#comment-form .route-note'), /Goes to the Ada chief of staff/);
  await page.fill('#comment-text', 'for the ada chief'); await page.click('#comment-form button[type=submit]');
  await page.waitForSelector('#thread .cmt__sent:has-text("Delivered to the Ada chief of staff")', { timeout: 15000 });
  await until(() => hc('read', adaCat).includes('BOARD COMMENT card=e2e-ada'));
  assert.ok(!hc('read', cat).includes('card=e2e-ada'), 'nothing for the Ada card reached the chief');
  await page.click('#drawer-close'); await page.evaluate(() => document.querySelector('[data-open="chip-redesign"]').click()); await page.waitForSelector('#comment-form');
  assert.match(await page.textContent('#comment-form label'), /Comment for the chief of staff/); assert.match(await page.textContent('#comment-form .route-note'), /Goes to the chief of staff\./);
  await page.click('#drawer-close');
  await page.click('#chat-btn'); await page.selectOption('#chat-to', 'ada-chief'); await page.fill('#chat-text', 'hello ada chief'); await page.keyboard.press('Enter');
  await until(() => hc('read', adaCat).includes('BOARD CHAT to=Ada chief of staff hello ada chief')); assert.ok(!hc('read', cat).includes('hello ada chief')); await page.click('#drawer-close');
  pass('an Ada card (and chat to the Ada chief) is typed into the Ada chief only; a Dialpad card says it goes to the chief');
  // a record that went to the wrong chief is re-sent once, to the right one
  const dirC = mkdtempSync(join(tmpdir(), 'board-e2e-c-')); writeFileSync(join(dirC, 'board.json'), JSON.stringify(board)); mkdirSync(join(dirC, 'inbox'));
  const old = { id: '20261125-100000-000-e2e-ada', at: '2026-11-25T10:00:00.000Z', kind: 'comment', clientId: 'old-comment-0001', text: 'went to the wrong chief', card: { id: 'e2e-ada', title: 'Ada route card', stream: 'ada-e2e', streamName: 'Ada e2e' }, lead: '', files: [], delivery: { status: 'sent', target: cat, label: 'the chief of staff', at: '2026-11-25T10:00:01.000Z' } };
  writeFileSync(join(dirC, 'inbox', old.id + '.json'), JSON.stringify(old));
  const c = await startBoard({ port: 4390, dir: dirC, sessions: mkdtempSync(join(tmpdir(), 'board-e2e-sessions-c-')), streamsDir: mkdtempSync(join(tmpdir(), 'board-e2e-streams-c-')), chief: cat, adaChief: adaCat, noDerive: true, noBuild: true });
  try {
    const post = (path, body) => fetch('http://127.0.0.1:4390' + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:4390', 'x-board-request': '1' }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json()) }));
    const r1 = await post('/api/redeliver', { recordId: old.id }); assert.equal(r1.ok, true); assert.equal(r1.delivery.target, adaCat); assert.equal(r1.delivery.redirectedFrom, cat); assert.equal(r1.delivery.label, 'the Ada chief of staff');
    await until(() => hc('read', adaCat).includes('went to the wrong chief')); { const n = t => (hc('read', adaCat).match(new RegExp(t, 'g')) || []).length; assert.equal(n('went to the wrong chief'), n('for the ada chief'), 'typed once, like any single send (the cat terminal shows each line twice: echo and output)'); }
    assert.equal((await post('/api/redeliver', { recordId: old.id })).status, 409, 'only once'); assert.equal(JSON.parse(readFileSync(join(dirC, 'inbox', old.id + '.json'), 'utf8')).delivery.target, adaCat);
    pass('a record sent to the wrong chief is re-sent once to the right one, and a second try is refused');
  } finally { await c.close(); }
  // ---- decision cards: a new folder appears, is answered (with an image), and goes away when moved to _closed
  const fdir = join(sess, '2026-11-16', 'decisions', 'callout-2b-review'); mkdirSync(fdir, { recursive: true });
  const dj = { version: 1, title: 'E2E decision', summary: 'Summary with `code` inside.', blocks: [{ id: 'l', type: 'link', title: 'Live demo', label: 'Open the demo', path: 'http://127.0.0.1:1/demo' }, { id: 'e', for: 'pick', type: 'evidence', title: 'Steps', items: ['1. do it', '2. check it'] }, { id: 'm', type: 'markdown', title: 'Context block', text: '## Plan\n\nRun `npm test` first.\n\n| Earlier question | Your answer | What changed |\n| --- | --- | --- |\n| Run a throwaway experiment? | Yes, the full one | Done. See `~/notes/sessions/2026-11-25/ada/report.md`. |\n\n- outer\n  - nested' }],
    decisions: [{ id: 'pick', title: 'Pick one', question: 'Which?', type: 'choice', status: 'open', options: [{ id: 'go', label: 'Go', detail: 'ship it' }, { id: 'stop', label: 'Stop' }], recommended: 'go' },
      { id: 'sides', title: 'Sides', question: 'Which sides?', type: 'multi', status: 'open', min: 1, max: 2, options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }] },
      { id: 'ship', title: 'Ship it', question: 'Ship?', type: 'toggle', status: 'open' }, { id: 'why', title: 'Why', question: 'Why?', type: 'text', status: 'open' },
      { id: 'rate', title: 'Rate', question: 'How good?', type: 'scale', status: 'open' }] };
  writeFileSync(join(fdir, 'decisions.json'), JSON.stringify(dj)); writeFileSync(join(fdir, 'state.json'), JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), decisions: { open: 5, decided: 0, total: 5 } }));
  const DID = 'decision:2026-11-16/callout-2b-review', bytes0 = ['decisions.json', 'state.json'].map(f => readFileSync(join(fdir, f), 'utf8'));
  await page.waitForSelector(`[data-col="waiting"] .card[data-id="${DID}"]`, { timeout: WATCH });
  assert.match(await page.textContent(`.card[data-id="${DID}"]`), /Callout/); pass('a new decision folder appears as a Waiting card without reload, in its stream');
  await page.evaluate(id => document.querySelector(`[data-open="${id}"]`).click(), DID);
  await page.waitForSelector('#decision-form');
  assert.equal(await page.locator('#decision-form fieldset[data-dec]').count(), 5);
  assert.ok(await page.locator('#drawer a.d-btn[href="http://127.0.0.1:1/demo"]').count()); assert.ok(await page.locator('#drawer .d-badge:has-text("Recommended")').count());
  assert.match(await page.textContent('#drawer'), /This board cannot answer a scale decision/); assert.match(await page.textContent('#drawer .dec-block summary'), /Steps/);
  // the drawer shows the page's structure: a heading above each boxed block with its own Copy, tables that scroll and wrap on spaces, headings and nested lists kept, the answered count
  assert.equal(await page.textContent('#dec-quick-count'), '0 of 5 answered'); assert.equal(await page.textContent('#dec-foot-count'), '0 of 5 answered'); assert.equal(await page.textContent(`.card[data-id="${DID}"] .dec-count`), '0/5 answered');
  assert.deepEqual(await page.locator('#drawer [data-ctx] .d-collapsible__anchor-text').allTextContents(), ['Live demo', 'Context block']); assert.equal(await page.locator('#drawer [data-ctx][aria-expanded=false]').count(), 2, 'context sections start collapsed'); for (const b of await page.locator('#drawer [data-ctx]').all()) await b.click(); assert.equal(await page.locator('#drawer .dec-box').count(), 2);
  assert.equal(await page.getAttribute('#drawer .dec-box [data-copy][data-src^="## Plan"]', 'data-src'), dj.blocks[2].text, 'Copy sends the block markdown');
  assert.match(await page.textContent('#drawer .dec-box h4.md-h'), /Plan/); assert.equal(await page.locator('#drawer .dec-box ul ul').count(), 1);
  await page.setViewportSize({ width: 1000, height: 900 });
  const tbl = await page.evaluate(() => {
    const t = document.querySelector('#drawer .md-scroll table'), box = t.parentElement, split = [];
    t.querySelectorAll('th, td').forEach(c => { for (const w of c.textContent.split(/\s+/).filter(x => x && !x.includes('/'))) { const r = document.createRange(), n = c.firstChild && c.firstChild.nodeType === 3 ? c.firstChild : null; if (!n) continue; const i = n.textContent.indexOf(w); if (i < 0) continue; r.setStart(n, i); r.setEnd(n, i + w.length); if (r.getClientRects().length > 1) split.push(w); } });
    return { split, scrolls: box.scrollWidth >= box.clientWidth, border: getComputedStyle(t.querySelector('td')).borderTopWidth, code: !!t.querySelector('code') };
  });
  assert.deepEqual(tbl.split, [], 'no word in a table cell breaks mid-word at the drawer width'); assert.equal(tbl.border, '1px'); assert.ok(tbl.code);
  await page.setViewportSize({ width: 1600, height: 1000 });
  pass('the drawer shows blocks like the decision page: heading and Copy box per block, readable table, headings and nested lists, answered count');
  await page.click('#dec-foot button[type=submit]'); assert.match(await page.textContent('#send-status'), /Answer at least one/);
  await page.check('#decision-form input[name="dec-sides"][value=a]'); await page.check('#decision-form input[name="dec-sides"][value=b]'); await page.check('#decision-form input[name="dec-sides"][value=c]');
  await page.click('#dec-foot button[type=submit]'); assert.match(await page.textContent('#send-status'), /Pick 1 to 2 for "Sides"/); await page.uncheck('#decision-form input[name="dec-sides"][value=c]');
  pass('the form checks answers before sending (nothing picked, too many picked)');
  await page.check('#decision-form input[name="dec-pick"][value=go]'); assert.equal(await page.isVisible('#decision-form fieldset[data-dec=pick] textarea[name=note]'), false, 'notes start behind Add note'); await page.click('#decision-form fieldset[data-dec=pick] [data-add-note]'); await page.fill('#decision-form fieldset[data-dec=pick] textarea[name=note]', 'note with $(whoami)');
  await page.check('#decision-form input[name="dec-ship"][value=true]'); await page.fill('#decision-form fieldset[data-dec=why] textarea', 'because');
  await page.evaluate(bytes => { const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(bytes)], 'image.png', { type: 'image/png' })); document.querySelector('#decision-form textarea[name=note]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }, png);
  await page.click('#dec-foot button[type=submit]');
  await page.waitForSelector('#dec-answered:has-text("Answered, with the chief")', { timeout: 15000 });
  const dscreen = await until(() => { const s = hc('read', cat); return s.includes('BOARD ANSWER card=2026-11-16/callout-2b-review') && s.includes('answers-file=') ? s : null; });
  const line = dscreen.split('\n').filter(l => l.includes('BOARD ANSWER card=2026-11-16/callout-2b-review')).join('').replace(/\s+$/, '');
  const got = JSON.parse(line.slice(line.indexOf('answers=') + 8, line.indexOf('] ', line.indexOf('answers=')) + 1));
  assert.deepEqual(got, [{ id: 'pick', option: 'go', note: 'note with $(whoami)' }, { id: 'sides', options: ['a', 'b'] }, { id: 'ship', value: true }, { id: 'why', text: 'because' }]);
  const ba = JSON.parse(readFileSync(join(fdir, 'board-answers.json'), 'utf8'));
  assert.equal(ba.sends.length, 1); assert.equal(ba.sends[0].key, contentKey(dj.decisions), 'board-answers.json stores the page content key');
  assert.equal(JSON.parse(readFileSync(join(dir, 'inbox', readdirSync(join(dir, 'inbox')).find(f => f.endsWith('.json') && /callout-2b-review/.test(f))), 'utf8')).key, ba.sends[0].key, 'and so does the inbox record');
  assert.equal(ba.sends[0].delivery.status, 'sent'); assert.equal(ba.sends[0].files.length, 1); assert.ok(existsSync(ba.sends[0].files[0].path));
  assert.deepEqual(['decisions.json', 'state.json'].map(f => readFileSync(join(fdir, f), 'utf8')), bytes0);
  pass('Send answers: one message with the answers as JSON, board-answers.json written, decisions.json and state.json untouched');
  assert.equal(await page.textContent('#drawer .dec-meter__t'), '4/5 answered'); assert.equal(await page.textContent(`.card[data-id="${DID}"] .dec-count`), '4/5 answered', 'drawer and card count the decisions sent from the board');
  assert.ok(await page.locator(`.card[data-id="${DID}"].card--answered`).count()); assert.match(await page.textContent('#dec-answered'), /Pick one[\s\S]*Go/);
  await page.click('.dec-again summary'); await page.check('#decision-form input[name="dec-pick"][value=stop]'); await page.click('#dec-foot button[type=submit]');
  await page.waitForSelector('#dec-answered:has-text("sent this card 2 times")', { timeout: 15000 });
  assert.equal(JSON.parse(readFileSync(join(fdir, 'board-answers.json'), 'utf8')).sends.length, 2);
  assert.equal(readdirSync(join(dir, 'inbox')).filter(f => f.endsWith('.json') && /callout-2b-review/.test(f)).length, 2);
  pass('a second send is kept next to the first, both in the inbox, and the UI says so');
  await page.waitForSelector(`[data-col="responding"] .card[data-id="${DID}"]`, { timeout: WATCH }); assert.match(await page.textContent(`.card[data-id="${DID}"] .resp-line`), /Responding to your answers/);
  await page.click('#drawer-close'); assert.match(reply(DID, 'Got your answers.'), /\(decision card, replies\.json\)/);
  await page.waitForSelector(`[data-col="waiting"] .card[data-id="${DID}"].card--newreply`, { timeout: WATCH });
  assert.equal(JSON.parse(readFileSync(join(dir, 'replies.json'), 'utf8')).replies[DID][0].text, 'Got your answers.');
  await page.evaluate(id => document.querySelector(`[data-open="${id}"]`).click(), DID); assert.match(await page.textContent('#thread'), /Chief of staff[\s\S]*Got your answers/);
  pass('answered decision: Responding until bin/reply.mjs writes replies.json, then back in Waiting with the reply in its thread');
  const goodReplies = readFileSync(join(dir, 'replies.json'), 'utf8');
  writeFileSync(join(dir, 'replies.json'), '{ half written'); await page.waitForSelector('#notices .d-toast:has-text("replies.json is not valid JSON")', { timeout: WATCH });
  assert.match(await page.textContent('#thread'), /Got your answers/, 'the last good replies stay');
  let refused = null; try { reply(DID, 'x'); } catch (e) { refused = e; }
  assert.equal(refused && refused.status, 1); assert.match(String(refused.stderr), /nothing written/); assert.equal(readFileSync(join(dir, 'replies.json'), 'utf8'), '{ half written');
  writeFileSync(join(dir, 'replies.json'), goodReplies); await page.waitForSelector('#notices .d-toast', { state: 'detached', timeout: WATCH });
  pass('a malformed replies.json shows a notice, keeps the last good replies, reply.mjs refuses to overwrite it, and it recovers');
  writeFileSync(join(sess, '2026-11-16', 'decisions', 'broken.json'), 'x'); mkdirSync(join(sess, '2026-11-16', 'decisions', 'broken'), { recursive: true }); writeFileSync(join(sess, '2026-11-16', 'decisions', 'broken', 'decisions.json'), '{ nope');
  await page.waitForSelector('#notices .d-toast:has-text("broken/decisions.json is not valid JSON")', { timeout: WATCH });
  assert.ok(await page.locator(`.card[data-id="${DID}"]`).count()); pass('a malformed decision file shows a notice and the other cards stay');
  renameSync(join(sess, '2026-11-16', 'decisions', 'broken'), join(sess, '2026-11-16', 'decisions', '_closed_broken'));
  mkdirSync(join(sess, '2026-11-16', 'decisions', '_closed'), { recursive: true }); renameSync(fdir, join(sess, '2026-11-16', 'decisions', '_closed', 'callout-2b-review'));
  await page.waitForSelector(`.card[data-id="${DID}"]`, { state: 'detached', timeout: WATCH }); await page.waitForSelector('#notices .d-toast', { state: 'detached', timeout: WATCH });
  assert.ok(await page.locator('#drawer[hidden]').count() || !(await page.locator('#decision-form').count())); pass('moving the folder to _closed removes the card (and closes its drawer)');


  // ---- slice 4: cards/ folder (one file per card), the card writer's footer, Done earlier, Waiting oldest first
  const cdir = join(dir, 'cards'), cardFile = (id, extra = {}) => ({ id, col: 'review', title: 'File card ' + id, stream: 'ryte', status: 'Awaiting review', updatedAt: new Date().toISOString(), drawer: { changed: 'From a file.' }, ...extra });
  mkdirSync(cdir, { recursive: true }); writeFileSync(join(cdir, 'f1.json'), JSON.stringify(cardFile('f1')));
  await page.waitForSelector('.card[data-id="f1"]', { timeout: WATCH }); assert.match(await page.textContent('.card[data-id="f1"]'), /File card f1/);
  writeFileSync(join(cdir, 'f1.json'), JSON.stringify(cardFile('f1', { title: 'File card f1 EDITED' }))); await page.waitForSelector('.card[data-id="f1"] .clamp:has-text("EDITED")', { timeout: WATCH });
  writeFileSync(join(cdir, 'f1.json'), '{ half written'); await page.waitForSelector('#notices .d-toast:has-text("cards/f1.json is not valid JSON")', { timeout: WATCH });
  assert.match(await page.textContent('.card[data-id="f1"] .clamp'), /EDITED/, 'the last good card stays');
  writeFileSync(join(cdir, 'f1.json'), JSON.stringify(cardFile('f1', { title: 'File card f1 FIXED' }))); await page.waitForSelector('#notices .d-toast', { state: 'detached', timeout: WATCH });
  writeFileSync(join(cdir, 'chip.json'), JSON.stringify(cardFile('chip-redesign', { title: 'Chip from a file', stream: 'dialtone' }))); await page.waitForSelector('.card[data-id="chip-redesign"] .clamp:has-text("Chip from a file")', { timeout: WATCH });
  assert.equal(await page.locator('.card[data-id="chip-redesign"]').count(), 1, 'a file wins over the board.json card with the same id');
  rmSync(join(cdir, 'f1.json')); await page.waitForSelector('.card[data-id="f1"]', { state: 'detached', timeout: WATCH });
  pass('cards/: a new file appears, an edit shows, a malformed file keeps the last good card with a notice, a file beats board.json, a deleted file removes the card');
  writeFileSync(join(cdir, 'old.json'), JSON.stringify(cardFile('old-done', { col: 'done', status: 'Done', updatedAt: new Date(Date.now() - 3 * 864e5).toISOString() }))); writeFileSync(join(cdir, 'new.json'), JSON.stringify(cardFile('new-done', { col: 'done', status: 'Done' })));
  await page.waitForSelector('.card[data-id="old-done"]', { state: 'attached', timeout: WATCH });
  assert.equal(await page.locator('[data-col="done"] .col__cards > li > .card[data-id="new-done"]').count(), 1); assert.equal(await page.locator('[data-col="done"] details[data-earlier] .card[data-id="old-done"]').count(), 1);
  assert.match(await page.textContent('[data-col="done"] details[data-earlier] summary'), /Done, earlier/);
  writeFileSync(join(cdir, 'w1.json'), JSON.stringify(cardFile('wait-new', { col: 'waiting', status: 'Awaiting you', updatedAt: new Date().toISOString() }))); writeFileSync(join(cdir, 'w2.json'), JSON.stringify(cardFile('wait-old', { col: 'waiting', status: 'Awaiting you', updatedAt: new Date(Date.now() - 2 * 864e5).toISOString() })));
  await page.waitForSelector('.card[data-id="wait-old"]', { timeout: WATCH });
  const order = await page.$$eval('[data-col="waiting"] .col__cards > li > .card', els => els.map(e => e.dataset.id)); assert.ok(order.indexOf('wait-old') >= 0 && order.indexOf('wait-old') < order.indexOf('wait-new'), 'oldest waiting card first: ' + order);
  pass('Done older than 24 hours folds into "Done, earlier"; Waiting cards sort oldest first');
  writeFileSync(join(dir, 'scribe-state.json'), JSON.stringify({ version: 1, hashes: {}, calls: [{ at: new Date().toISOString(), card: 'x', provider: 'claude', model: 'claude-haiku-5-5', inTok: 1800, outTok: 700, cost: 0.0007, ok: true }, { at: new Date().toISOString(), card: 'y', provider: 'claude', model: 'claude-haiku-5-5', inTok: 1700, outTok: 600, cost: 0.0006, ok: false, error: 'x' }], failures: [{ at: new Date().toISOString(), card: 'y', error: 'output contains a ticket key' }], tickAt: new Date().toISOString() }));
  await page.waitForSelector('#foot:has-text("2 of 30 calls this hour")', { timeout: WATCH }); assert.match(await page.textContent('#foot'), /running · claude-haiku-5-5 \(low\) · 2 of 30 calls this hour · 4\.8k tokens · \$0\.0013/);
  await page.waitForSelector('#notices .d-toast:has-text("Could not update the text of card")', { timeout: WATCH });
  writeFileSync(join(dir, 'scribe.off'), ''); await page.waitForSelector('#foot:has-text("OFF (scribe.off exists)")', { timeout: WATCH });
  rmSync(join(dir, 'scribe.off')); rmSync(join(dir, 'scribe-state.json')); await page.waitForSelector('#foot:has-text("not running")', { timeout: WATCH }); await page.waitForSelector('#notices .d-toast', { state: 'detached', timeout: WATCH });
  pass('footer shows the card writer: running, model, calls and tokens this hour; a failed write reaches a notice; scribe.off shows as OFF');
  for (const f of ['old.json', 'new.json', 'w1.json', 'w2.json', 'chip.json']) rmSync(join(cdir, f));
  await page.waitForSelector('.card[data-id="wait-old"]', { state: 'detached', timeout: WATCH });

  // ---- streams view: a stream file appears and changes live; paused streams are collapsed
  const sfile = n => `---\nname: zebra-work\ndescription: Zebra stream TL;DR.\ntype: stream\nproject: design\ndate: 2026-11-16\nstatus: active\nnext: "${n}"\n---\n\n## Where it stands\n\n- Stand line.\n`;
  writeFileSync(join(strm, 'zebra-work.md'), sfile('first next')); writeFileSync(join(strm, 'sleepy.md'), sfile('x').replace('zebra-work', 'sleepy').replace('status: active', 'status: paused'));
  await page.click('#view-streams'); await page.waitForSelector('.srow[data-stream-row="zebra-work"]', { timeout: WATCH });
  assert.equal(await page.locator('#board').isHidden(), true); assert.match(await page.textContent('.srow[data-stream-row="zebra-work"]'), /Zebra stream TL;DR[\s\S]*first next/);
  // columns: a migrated file shows Now, one-line Next, Upcoming, Waiting on and a red date; an unmigrated one falls back (trimmed next, Missing chip, Nothing running)
  const LONGNEXT = 'Old long paragraph ' + 'word '.repeat(60) + 'END';
  writeFileSync(join(strm, 'zebra-work.md'), sfile(LONGNEXT));
  writeFileSync(join(strm, 'lemur-work.md'), sfile('User: merge #9 after review.').replace(/zebra-work/g, 'lemur-work').replace('2026-11-16', '2026-11-01') + '\n## Now\n\n- t1zz (lead-lemur): building slice 2\n\n## Queue\n\n- DDT-9 | Slice three | feature | slice two\n- no ticket | Tidy fixtures | chore | nothing\n- DDT-10 | Slice four | bug | slice three\n\n## Waiting on\n\n- Francis: review of #9\n');
  await page.waitForSelector('.srow[data-stream-row="lemur-work"]', { timeout: WATCH }); await page.waitForSelector('.srow[data-stream-row="zebra-work"] .srow__next:has-text("END")', { timeout: WATCH });
  assert.equal((await page.locator('.sgroup--live thead th[scope="col"]').allTextContents()).join('|'), 'Stream|Waiting on|Status|Now|Next|Upcoming|Updated'); assert.equal(await page.locator('.sgroup--live table').count(), 1, 'a real table'); assert.ok(await page.locator('.sgroup--live tbody th[scope="row"]').count());
  const L = page.locator('.srow[data-stream-row="lemur-work"]'), Z = page.locator('.srow[data-stream-row="zebra-work"]');
  assert.match(await L.locator('.srow__nowc').textContent(), /t1zz \(lead-lemur\): building slice 2/); assert.match(await L.locator('.srow__next').textContent(), /User: merge #9 after review\./);
  const up = await L.locator('.srow__up').textContent(); assert.match(up, /3 queued/); assert.match(up, /Slice three/); assert.match(up, /Tidy fixtures/); assert.doesNotMatch(up, /Slice four/);
  assert.match(await L.locator('.srow__wait').textContent(), /0 waiting[\s\S]*Francis: review of #9/); assert.equal(await L.locator('.srow__missing').count(), 0);
  assert.ok((await L.locator('.srow__date').getAttribute('class')).includes('srow__stale--bad'), 'a file over 14 days old is red');
  assert.match(await Z.locator('.srow__nowc').textContent(), /Nothing running/); assert.match(await Z.locator('.srow__missing').textContent(), /Missing: Now, Queue/);
  assert.match(await Z.locator('.srow__next').textContent(), /END$/, 'the cell keeps the full next text; CSS shows one line with an ellipsis');
  assert.ok((await page.locator('.sgroup--live .srow[data-stream-row]').evaluateAll(r => r.map(x => x.dataset.streamRow))).indexOf('lemur-work') < (await page.locator('.sgroup--live .srow[data-stream-row]').evaluateAll(r => r.map(x => x.dataset.streamRow))).indexOf('zebra-work'), 'most stale first');
  assert.equal(await L.locator('[data-smore]').getAttribute('aria-expanded'), 'false'); assert.equal(await page.locator('#sdet-lemur-work').isHidden(), true); await L.locator('[data-smore]').click(); assert.equal(await L.locator('[data-smore]').getAttribute('aria-expanded'), 'true'); const ld = await page.locator('#sdet-lemur-work .srow__detail').textContent(); assert.match(ld, /Slice four/); assert.match(ld, /Francis: review of #9/); assert.match(ld, /building slice 2/); await L.locator('[data-smore]').click();
  assert.deepEqual(await noSide(), [], 'no sideways scroll in the Streams view'); await page.setViewportSize({ width: 600, height: 900 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true, 'Streams view fits at 600px'); await page.setViewportSize({ width: 1440, height: 900 });
  writeFileSync(join(strm, 'zebra-work.md'), sfile('first next')); await page.waitForSelector('.srow[data-stream-row="zebra-work"] .srow__next:has-text("first next")', { timeout: WATCH });
  assert.equal(await page.locator('details[data-sgroup="paused"]').evaluate(d => d.open), false); assert.ok(await page.locator('details[data-sgroup="paused"] .srow[data-stream-row="sleepy"]').count());
  writeFileSync(join(strm, 'zebra-work.md'), sfile('second next')); await page.waitForSelector('.srow[data-stream-row="zebra-work"] .srow__next:has-text("second next")', { timeout: WATCH });
  await page.click('.srow[data-stream-row="zebra-work"] [data-smore]'); assert.match(await page.textContent('.srow__detail'), /Stand line/);
  await page.click('.srow[data-stream-row="zebra-work"] [data-sshow]'); assert.equal(await page.locator('#board').isVisible(), true); assert.match(await page.textContent('#sfilter-main'), /Zebra work/);
  await page.click('#sfilter-clear').catch(() => {}); await page.evaluate(() => { document.getElementById('sfilter-clear').click(); }); await page.keyboard.press('Escape');
  pass('stream files show in the Streams view, update live, paused ones start collapsed, a row filters the board; migrated files fill Now/Next/Upcoming/Waiting on, unmigrated ones fall back with a Missing chip, stale dates turn red');

  // ---- live update over SSE keeps drawer, typed text, scroll and filters
  await page.click('#drawer-close').catch(() => {}); await page.evaluate(() => document.querySelector('[data-open="e2e-live"]').click());
  await page.fill('#comment-text', 'half typed'); await page.fill('#search', 'zebra');
  const edited = JSON.parse(readFileSync(join(dir, 'board.json'), 'utf8')); edited.cards.find(c => c.id === 'e2e-live').title = 'Zebra gap: EDITED LIVE'; edited.cards.find(c => c.id === 'e2e-live').drawer.changed = 'Edited summary text.';
  writeFileSync(join(dir, 'board.json'), JSON.stringify(edited, null, 1));
  await page.waitForSelector('.card[data-id="e2e-live"] .clamp:has-text("EDITED LIVE")', { timeout: WATCH });
  const kept = await page.evaluate(() => ({ typed: document.getElementById('comment-text').value, search: document.getElementById('search').value, open: !document.getElementById('drawer').hidden, title: document.getElementById('drawer-title').textContent, summary: document.querySelector('#drawer .md').textContent.includes('Edited summary'), filtered: document.querySelectorAll('.card').length }));
  assert.equal(kept.typed, 'half typed'); assert.equal(kept.search, 'zebra'); assert.ok(kept.open && kept.summary); assert.match(kept.title, /EDITED LIVE/); assert.equal(kept.filtered, 1);
  pass('board.json edit appeared without reload; drawer, typed text and filter intact');

  // ---- invalid board.json: notice, last good data stays
  writeFileSync(join(dir, 'board.json'), JSON.stringify({ ...edited, cards: [{ ...edited.cards[0], col: 'doing' }, ...edited.cards.slice(1)] }));
  await page.waitForSelector('#notices .d-toast', { timeout: WATCH });
  const bn = await page.textContent('#notices'); assert.match(bn, /last good board/); assert.match(bn, /col: must be one of/);
  assert.ok(await page.locator('.card').count() > 0);
  writeFileSync(join(dir, 'board.json'), JSON.stringify(edited, null, 1));
  await page.waitForSelector('#notices .d-toast', { state: 'detached', timeout: WATCH });
  pass('a broken board.json shows a clear notice, keeps the last good board, and recovers');

  // ---- failure path: delivery to a missing terminal shows Failed with Retry, record kept
  const pb = await (await browser.newContext()).newPage();
  await pb.goto('http://127.0.0.1:4389/', { waitUntil: 'networkidle' }); await pb.waitForSelector('.card');
  await pb.click('#chat-btn'); await pb.fill('#chat-text', 'will fail'); await pb.keyboard.press('Enter');
  await pb.waitForSelector('#chat-thread .cmt__failed'); assert.ok(await pb.locator('#chat-thread [data-retry]').count());
  const failed = readdirSync(join(dirB, 'inbox')).filter(f => f.endsWith('.json')); assert.equal(failed.length, 1);
  assert.equal(JSON.parse(readFileSync(join(dirB, 'inbox', failed[0]), 'utf8')).delivery.status, 'failed');
  await pb.click('#chat-thread [data-retry]'); await pb.waitForSelector('#chat-thread .cmt__failed');
  assert.equal(readdirSync(join(dirB, 'inbox')).filter(f => f.endsWith('.json')).length, 1);
  pass('delivery failure shows Failed + Retry, is saved once, and a retry does not duplicate the record');
  await pb.click('#drawer-close'); await pb.evaluate(() => document.querySelector('[data-open="e2e-ada"]').click()); await pb.fill('#comment-text', 'ada will fail'); await pb.click('#comment-form button[type=submit]');
  await pb.waitForSelector('#thread .cmt__failed'); assert.ok(await pb.locator('#thread [data-retry]').count());
  assert.equal(readdirSync(join(dirB, 'inbox')).filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(dirB, 'inbox', f), 'utf8'))).find(r => r.card).delivery.target, 'tnotthere2', 'an Ada card tried the Ada chief address');
  pass('an Ada card whose chief is unreachable shows Failed + Retry and is saved');

  // ---- another website cannot type into the board
  foreign = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>x</title>'); });
  await new Promise(ok => foreign.listen(0, '127.0.0.1', ok));
  const evil = await (await browser.newContext()).newPage(); await evil.goto('http://127.0.0.1:' + foreign.address().port + '/');
  const before = readdirSync(join(dir, 'inbox')).filter(f => f.endsWith('.json')).length;
  const res = await evil.evaluate(async () => { const out = {}; for (const [k, init] of [['simple', { method: 'POST', body: JSON.stringify({ clientId: 'evil-evil-1', to: 'chief', text: 'EVIL' }), headers: { 'content-type': 'text/plain' } }], ['json', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'x-board-request': '1' } }]]) { try { const r = await fetch('http://127.0.0.1:4388/api/chat', init); out[k] = r.status; } catch (e) { out[k] = 'blocked'; } } try { const r = await fetch('http://127.0.0.1:4388/api/state'); out.read = r.status; } catch (e) { out.read = 'blocked'; } return out; });
  await sleep(500);
  assert.equal(readdirSync(join(dir, 'inbox')).filter(f => f.endsWith('.json')).length, before); assert.ok(!hc('read', cat).includes('EVIL'));
  assert.equal(res.read, 'blocked');
  pass('a page on another origin could not post or read (' + JSON.stringify(res) + ') and nothing reached the terminal');
  assert.deepEqual(errs.filter(e => !/Failed to load resource/.test(e)), []); pass('no console errors in the board page');
  console.log('\nALL OK (' + ok.length + ' checks)');
} finally {
  if (globalThis.__errs && globalThis.__errs.length) console.error('page console:', globalThis.__errs.slice(0, 6));
  try { await browser?.close(); } catch (e) { /* closing */ }
  try { await a?.close(); await b?.close(); foreign?.close(); } catch (e) { /* closing */ }
  for (const t of [cat, adaCat]) { try { hc('kill', t); } catch (e) { /* gone */ } try { hc('rm', t); } catch (e) { /* kept */ } }
}
process.exit(0);
