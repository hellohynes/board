// Marks the search terms inside an HTML string (markdown output) before it goes into v-html. Same rules as highlight() in app/src/board.js:
// text inside textareas and buttons is left alone, matches become <mark class="hit">.
import { terms } from '../store.js';

export function highlightHtml(html) {
  const ts = terms.value; if (!ts.length || !html) return html;
  const re = new RegExp('(' + ts.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
  const tpl = document.createElement('template'); tpl.innerHTML = html;
  const walker = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      const p = n.parentNode;
      if (!n.nodeValue.trim() || /^(TEXTAREA|SCRIPT|STYLE|BUTTON)$/.test(p.nodeName)) return NodeFilter.FILTER_REJECT;
      const ok = re.test(n.nodeValue); re.lastIndex = 0;
      return ok ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  const nodes = []; let n;
  while ((n = walker.nextNode())) nodes.push(n);
  nodes.forEach(node => {
    const frag = document.createDocumentFragment();
    node.nodeValue.split(re).forEach((part, i) => {
      if (!part) return;
      if (i % 2) { const m = document.createElement('mark'); m.className = 'hit'; m.textContent = part; frag.appendChild(m); }
      else frag.appendChild(document.createTextNode(part));
    });
    node.parentNode.replaceChild(frag, node);
  });
  return tpl.innerHTML;
}
