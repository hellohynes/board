// Loads the main board page headless and lists every request, to show it loads nothing from /town/.
import { createRequire } from 'node:module';
const require = createRequire('/Users/hynes/Projects/ada/app/node_modules/');
const { chromium } = require('playwright-core');
const port = process.argv[2] || '4191';
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell`;
const browser = await chromium.launch({ executablePath: exe, headless: true, timeout: 20000 });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const reqs = [];
  page.on('request', r => reqs.push(new URL(r.url()).pathname));
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'load' });
  await page.waitForTimeout(4000);
  const town = reqs.filter(p => p.startsWith('/town'));
  const links = await page.$$eval('a[href*="town"]', as => as.map(a => a.getAttribute('href')));
  console.log(`main page requests ${reqs.length}; under /town: ${town.length}; links to town in the page: ${links.length}`);
  console.log([...new Set(reqs)].join(' '));
} finally { await browser.close(); }
