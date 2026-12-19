// Headless check of /town: page errors, requests, canvas scale, a click into a town, the script running.
// Usage: node browser-check.mjs <port> <outDir>. Headless shell only; closes the browser in finally.
import { createRequire } from 'node:module';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const [port = '4191', out = '.'] = process.argv.slice(2);
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000 });
console.log(`browser pid ${browser.process?.()?.pid ?? 'n/a'}`);
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const errors = [], reqs = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
  page.on('request', r => reqs.push(new URL(r.url()).pathname));
  await page.goto(`http://127.0.0.1:${port}/town/region.html`, { waitUntil: 'load' });
  await page.waitForSelector('.pin', { timeout: 10000 });
  const pinsText = await page.$$eval('.pin', ps => ps.map(p => p.textContent));
  await page.screenshot({ path: `${out}/map.png` });
  await page.click('.pin[data-town="dialpad"]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/dialpad.png` });
  const before = await page.$eval('#stats', e => e.textContent);
  await page.click('#replay');
  await page.waitForTimeout(16000);
  await page.screenshot({ path: `${out}/dialpad-16s.png` });
  const after = await page.$eval('#stats', e => e.textContent), log = await page.$eval('#log', e => e.textContent);
  console.log('pins:', JSON.stringify(pinsText));
  console.log('stats at open:\n' + before);
  console.log('stats after 16s of script:\n' + after);
  console.log('log:\n' + log.split('\n').slice(0, 12).join('\n'));
  console.log(`requests ${reqs.length}: ${[...new Set(reqs)].join(' ')}`);
  console.log(`page errors ${errors.length}${errors.length ? ':\n' + errors.join('\n') : ''}`);
} finally { await browser.close(); }
