// Attachments: paste, drop or attach; images get thumbnails, other files get chips. Ported from app/src/board.js (attOk, addFiles, removeAtt, takeAtt and the
// document-level paste and drop listeners). A tray belongs to a zone key: "answer:<cardId>", "comment:<cardId>" or "chat".
// Trays and their messages live here, not in a component, so they survive the drawer closing and every state push.
import { reactive, ref } from 'vue';

export const ATT_MAX = 10;
const ATT_EXT = /\.(png|jpe?g|gif|webp|bmp|svg|heic|pdf|txt|md|markdown|json|csv)$/i;
const ATT_TYPES = /^(image\/|application\/pdf$|text\/plain$|text\/markdown$|application\/json$|text\/csv$)/;
export const ATT_HINT = 'Paste a screenshot with Cmd+V or drop files';
export const ATT_ACCEPT = 'image/*,.pdf,.txt,.md,.markdown,.json,.csv';
let shotN = 0, attId = 0;

const trays = reactive({}); // zone key -> [{ id, file, size, type, name, url }]
export const messages = reactive({}); // zone key -> the "Not attached" / "skipped" line
export const dropKey = ref(null); // the zone a file is being dragged over

const attOk = f => ATT_TYPES.test(f.type) || ((f.type === '' || f.type === 'application/octet-stream') && ATT_EXT.test(f.name));
export const attList = key => trays[key] || (trays[key] = []);
export const fmtSize = n => (n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
export const fileIcon = f => (/pdf/i.test(f.type) || /\.pdf$/i.test(f.name) ? 'pdf' : /^text|json|csv|markdown/i.test(f.type) || /\.(txt|md|markdown|json|csv)$/i.test(f.name) ? 'text' : 'file');

export function addFiles(key, files, pasted) {
  const arr = attList(key), bad = []; let over = 0;
  [...files].forEach(f => {
    if (!attOk(f)) { bad.push(f.name || 'file'); return; }
    if (arr.length >= ATT_MAX) { over += 1; return; }
    const img = /^image\//.test(f.type);
    arr.push({
      id: ++attId, file: f, size: f.size, type: f.type,
      name: pasted && (!f.name || /^image\.\w+$/.test(f.name)) ? 'screenshot-' + (++shotN) + '.' + ((f.type.split('/')[1] || 'png').replace('jpeg', 'jpg').replace(/\+.*/, '')) : (f.name || 'file'),
      url: img ? URL.createObjectURL(f) : null,
    });
  });
  const msg = [];
  if (bad.length) msg.push('Not attached: ' + bad.join(', ') + '. Images, PDF, text, markdown, JSON and CSV only.');
  if (over) msg.push(over + ' more than the ' + ATT_MAX + ' files per message were skipped.');
  messages[key] = msg.join(' ');
}
export function removeAtt(key, id) {
  const arr = attList(key), i = arr.findIndex(f => String(f.id) === String(id));
  if (i < 0) return;
  if (arr[i].url) URL.revokeObjectURL(arr[i].url);
  arr.splice(i, 1); messages[key] = '';
}
// The files leave the tray for a send. Their URLs stay alive: the sent message shows them until the server's record arrives.
export function takeAtt(key) { const arr = trays[key] ? trays[key].slice() : []; trays[key] = []; messages[key] = ''; return arr; }

// ---------- paste and drop, for every composer (they carry data-att-zone) ----------
const zoneOf = el => (el && el.closest ? el.closest('[data-att-zone]') : null);
const hasFiles = e => e.dataTransfer && [].indexOf.call(e.dataTransfer.types || [], 'Files') >= 0;
function onPaste(e) {
  const z = zoneOf(e.target); if (!z || !e.clipboardData) return;
  let files = [...(e.clipboardData.files || [])];
  if (!files.length && e.clipboardData.items) files = [...e.clipboardData.items].filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean);
  if (!files.length) return;
  e.preventDefault(); addFiles(z.getAttribute('data-att-zone'), files, true);
}
function onDragOver(e) { if (!hasFiles(e)) return; e.preventDefault(); const z = zoneOf(e.target); dropKey.value = z ? z.getAttribute('data-att-zone') : null; }
function onDragLeave(e) { const z = zoneOf(e.target); if (z && !z.contains(e.relatedTarget)) dropKey.value = null; }
function onDrop(e) {
  if (!hasFiles(e)) return; e.preventDefault(); dropKey.value = null;
  const z = zoneOf(e.target); if (z) addFiles(z.getAttribute('data-att-zone'), e.dataTransfer.files, false);
}
export function installAttachmentListeners() {
  document.addEventListener('paste', onPaste);
  document.addEventListener('dragover', onDragOver);
  document.addEventListener('dragleave', onDragLeave);
  document.addEventListener('drop', onDrop);
  return () => {
    document.removeEventListener('paste', onPaste); document.removeEventListener('dragover', onDragOver);
    document.removeEventListener('dragleave', onDragLeave); document.removeEventListener('drop', onDrop);
  };
}
