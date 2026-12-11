// A decision's `link` block often points at a plan file in the session notes. The page cannot open a path and the notes get deleted,
// so the text is copied into the card while the file is readable and kept from then on, even after the file is gone.
import { openSync, readSync, closeSync, fstatSync, realpathSync } from 'node:fs';
import { join, resolve, sep, extname, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

export const MAX_SNAPSHOT_BYTES = 200 * 1024;
const TEXT_EXT = new Set(['.md', '.markdown', '.txt']);
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const defaultRoots = () => [join(homedir(), 'notes'), REPO];

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const inside = (file, root) => file === root || file.startsWith(root.endsWith(sep) ? root : root + sep);

// Reads one file as text. Returns { text, bytes, truncated } or { reason } saying plainly why it was not copied.
export function readPlanFile(path, { dir, roots = defaultRoots() } = {}) {
  if (typeof path !== 'string' || !path || /^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return { reason: 'not a file path' };
  const abs = path.startsWith('~/') ? join(homedir(), path.slice(2)) : resolve(dir || '/', path);
  let real;
  try { real = realpathSync(abs); } catch (e) { return { reason: 'file not found' }; }
  if (!roots.some(r => { try { return inside(real, realpathSync(r)); } catch (e) { return false; } })) return { reason: 'outside the notes folder and the board repo' };
  if (!TEXT_EXT.has(extname(real).toLowerCase())) return { reason: 'not a markdown or text file' };
  let fd;
  try {
    fd = openSync(real, 'r');
    const st = fstatSync(fd);
    if (!st.isFile()) return { reason: 'not a file' };
    const buf = Buffer.alloc(Math.min(st.size, MAX_SNAPSHOT_BYTES));
    const n = readSync(fd, buf, 0, buf.length, 0);
    const slice = buf.subarray(0, n);
    if (slice.includes(0)) return { reason: 'not a text file' };
    // a cut can land inside a multi-byte character; drop the broken tail
    const text = slice.toString('utf8').replace(/�+$/, '');
    return { text, bytes: st.size, truncated: st.size > MAX_SNAPSHOT_BYTES };
  } catch (e) { return { reason: 'file could not be read' }; } finally { if (fd !== undefined) try { closeSync(fd); } catch (e) { /* already closed */ } }
}

// Adds `snapshot` ({ text, bytes, truncated, at }) to each link block whose file reads as text. When the file no longer reads,
// the snapshot already stored for the same path in the previous card is carried over; otherwise the block gets `snapshotNote` (the reason).
export function snapshotLinks(blocks, { dir, roots, prior, now = () => new Date().toISOString() } = {}) {
  const old = new Map();
  for (const b of Array.isArray(prior) ? prior : []) if (isObj(b) && b.type === 'link' && isObj(b.snapshot)) old.set(b.path, b.snapshot);
  return blocks.map(b => {
    if (!isObj(b) || b.type !== 'link') return b;
    const { snapshot: _s, snapshotNote: _n, ...rest } = b;
    const r = readPlanFile(rest.path, { dir, roots });
    if (r.text !== undefined) return { ...rest, snapshot: { text: r.text, bytes: r.bytes, truncated: r.truncated, at: old.get(rest.path)?.text === r.text ? old.get(rest.path).at : now() } };
    if (old.has(rest.path)) return { ...rest, snapshot: old.get(rest.path) };
    return { ...rest, snapshotNote: r.reason };
  });
}
