// Markdown for card and stream text: same marked version (12.0.2) and the same rules as the current page.
// Raw HTML in the data is escaped, links are limited to http(s)/mailto/#, images are dropped. The result is an HTML string for v-html.
import { marked } from 'marked';
import './md.css';

const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SAFE_LINK = /^(https?:\/\/|mailto:|#)/i;
let keepHeadings = false;

marked.use({
  gfm: true,
  breaks: false,
  renderer: {
    html: h => esc(typeof h === 'string' ? h : (h && h.text) || ''),
    image: (href, title, text) => esc(text || ''),
    link: (href, title, text) => (SAFE_LINK.test(href || '') ? `<a class="d-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text),
    heading: (text, level) => {
      if (!keepHeadings) return `<p><strong>${text}</strong></p>`;
      const h = level <= 2 ? 4 : level === 3 ? 5 : 6;
      return `<h${h} class="md-h">${text}</h${h}>`;
    },
    codespan: text => `<code class="d-code-small">${text.replace(/\//g, '/<wbr>')}</code>`,
    code: (code, info) => {
      const lang = String(info || '').split(/\s+/)[0].replace(/[^\w-]/g, '');
      return `<div class="codeblock"><div class="codeblock__bar"><span class="codeblock__lang">${esc(lang || 'text')}</span><button type="button" class="d-btn d-btn--muted d-btn--xs copy" data-copy>Copy</button></div><pre class="d-codeblock d-code--md"><code>${esc(code)}</code></pre></div>`;
    },
  },
  extensions: [{
    name: 'kbd',
    level: 'inline',
    start: src => src.indexOf('[['),
    tokenizer(src) { const m = /^\[\[([^\]\n]+)\]\]/.exec(src); if (m) return { type: 'kbd', raw: m[0], text: m[1] }; },
    renderer: t => `<kbd>${esc(t.text)}</kbd>`,
  }],
});

// A table scrolls inside its own region instead of squeezing its columns.
const wrapTables = html => html.replace(/<table>/g, '<div class="md-scroll" tabindex="0" role="region" aria-label="Table"><table>').replace(/<\/table>/g, '</table></div>');
export function md(src, headings) {
  keepHeadings = !!headings;
  try { return '<div class="md">' + wrapTables(marked.parse(String(src || ''), { async: false })) + '</div>'; } finally { keepHeadings = false; }
}
