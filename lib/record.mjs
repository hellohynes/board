// The inbox: every answer, comment and chat message is saved as inbox/<id>.json with its attachments in inbox/<id>/.
import { mkdirSync, writeFileSync, renameSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, basename, extname } from 'node:path';

export const MAX_ATTACHMENT = 25 * 1024 * 1024;

// A file name that is safe on disk and in a message: no path parts, no spaces or odd characters, bounded length.
export function safeName(name) {
  let n = basename(String(name || '').replace(/\\/g, '/')).normalize('NFKD').replace(/[^\w.\-]+/g, '_').replace(/^[._-]+/, '').replace(/_+/g, '_');
  const ext = extname(n).slice(0, 12);
  const stem = n.slice(0, n.length - ext.length).slice(0, 60);
  n = (stem || 'file') + ext;
  return n;
}
export function uniqueName(dir, name) {
  if (!existsSync(join(dir, name))) return name;
  const ext = extname(name), stem = name.slice(0, name.length - ext.length);
  for (let i = 2; i < 1000; i += 1) { const c = `${stem}-${i}${ext}`; if (!existsSync(join(dir, c))) return c; }
  return `${stem}-${Date.now()}${ext}`;
}
export function stamp(now = new Date()) { return now.toISOString().replace(/\.(\d{3})Z$/, '-$1').replace(/[-:]/g, '').replace(/^(\d{8})T(\d{6})(\d{3})$/, '$1-$2-$3'); }

// The id of a new record: time first, then the card or kind. `taken` lets the store writer avoid an id it already has.
export function nextRecordId(inboxDir, rec, now = new Date(), taken = () => false) {
  const slug = String((rec.card && rec.card.id) || rec.kind).replace(/^decision:/, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || rec.kind;
  let id = `${stamp(now)}-${slug}`;
  for (let i = 2; existsSync(join(inboxDir, id + '.json')) || taken(id); i += 1) id = `${stamp(now)}-${slug}-${i}`;
  return id;
}
// Writes the record file and moves the uploads beside it. uploads: [{ path, name, size, type }] (already-saved temp files).
export function writeRecord(inboxDir, rec, uploads = [], now = new Date()) {
  mkdirSync(inboxDir, { recursive: true });
  const id = nextRecordId(inboxDir, rec, now);
  const dir = join(inboxDir, id);
  const files = [];
  if (uploads.length) mkdirSync(dir, { recursive: true });
  for (const u of uploads) {
    if (u.size > MAX_ATTACHMENT) throw new Error(`${u.name} is over ${MAX_ATTACHMENT / 1048576} MB`);
    const name = uniqueName(dir, safeName(u.name));
    renameSync(u.path, join(dir, name));
    files.push({ name, path: join(dir, name), size: u.size, type: u.type || 'application/octet-stream' });
  }
  const record = { id, at: now.toISOString(), ...rec, files };
  const file = join(inboxDir, id + '.json');
  const tmp = file + '.tmp';
  writeFileSync(tmp, JSON.stringify(record, null, 1) + '\n'); renameSync(tmp, file);
  return { record, file };
}
export function updateDelivery(file, delivery) {
  const rec = JSON.parse(readFileSync(file, 'utf8'));
  rec.delivery = delivery;
  const tmp = file + '.tmp'; writeFileSync(tmp, JSON.stringify(rec, null, 1) + '\n'); renameSync(tmp, file);
  return rec;
}
export function readInbox(inboxDir, limit = 400) {
  if (!existsSync(inboxDir)) return [];
  return readdirSync(inboxDir).filter(f => f.endsWith('.json')).sort().slice(-limit).map(f => {
    try { return { ...JSON.parse(readFileSync(join(inboxDir, f), 'utf8')), _file: join(inboxDir, f) }; } catch (e) { return null; }
  }).filter(Boolean);
}
// What the page needs from a record (no absolute paths for the browser, files by URL).
export function summary(rec) {
  return {
    id: rec.id, clientId: rec.clientId, kind: rec.kind, at: rec.at, cardId: rec.card ? rec.card.id : null,
    option: rec.option || null, answers: rec.answers || null, text: rec.text || '', to: rec.to || null, delivery: rec.delivery || { status: 'pending' },
    files: (rec.files || []).map(f => ({ name: f.name, size: f.size, type: f.type, url: f.url || `/inbox/${encodeURIComponent(rec.id)}/${encodeURIComponent(f.name)}` })),
  };
}
export function statSize(p) { try { return statSync(p).size; } catch (e) { return 0; } }
