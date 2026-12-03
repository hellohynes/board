// Inlines the icons, the css and the script into one index.html. Run: node build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const iconDir = join(here, 'src', 'icons');
const names = ['settings', 'paperclip', 'file-text', 'file-pdf', 'file', 'image', 'sun', 'moon', 'monitor', 'trash', 'expand', 'chevron-up', 'search', 'plus', 'branch', 'chevron-down', 'close', 'check-circle-filled', 'external-link', 'message', 'copy', 'clipboard-check', 'refresh', 'archive', 'alert-circle', 'wifi-off'];
const icons = Object.fromEntries(names.map(n => [n, readFileSync(join(iconDir, `${n}.svg`), 'utf8').replace(/ class="[^"]*"| data-name="[^"]*"| role="img"/g, '').trim()]));
const safe = s => s.replace(/<\/(script|style)/gi, '<\\/$1');
const read = f => readFileSync(join(here, 'src', f), 'utf8');
const data = 'null'; // board data arrives from the server (/api/state), not from the build
const themes = JSON.parse(readFileSync(join(here, 'src', 'themes.json'), 'utf8'));
const materials = JSON.stringify(Object.fromEntries(themes.map(t => [t.name, t.material])));
let html = read('template.html')
  .replace('/*THEMEBOOT*/', () => safe(read('theme.js').replace('/*MATERIALS*/{}', materials)))
  .replace('/*THEMES*/', () => safe(JSON.stringify(themes)))
  .replace(/\/\*ICON:(\w[\w-]*)\*\//g, (_, n) => icons[n])
  .replace('/*CSS*/', () => safe(read('board.css')))
  .replace('/*DATA*/', () => safe(data))
  .replace('/*ICONS*/', () => safe(JSON.stringify(icons)))
  .replace('/*JS*/', () => safe(read('clock.cjs') + '\n' + read('link.cjs') + '\n' + read('drafts.cjs') + '\n' + read('progress.cjs') + '\n' + read('board.js')));
writeFileSync(join(here, 'index.html'), html);
console.log(`index.html ${html.length} bytes`);
