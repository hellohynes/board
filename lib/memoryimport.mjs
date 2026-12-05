// Import the shared memory notes (~/notes/memory) into the board's memory table: one row per note, with history.
// A note that changed since the last import is superseded, never overwritten: the old row keeps its text and a valid_to date.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { addMemory, supersedeMemory } from './db.mjs';

// The kind for each top folder; the index files at the root are skipped (they repeat the detail notes).
export const MEMORY_FOLDERS = { preferences: 'preference', learnings: 'learning', decisions: 'decision', projects: 'fact' };

export function parseMemoryNote(text) {
  const lines = String(text || '').split('\n');
  const metaIdx = lines.findIndex(l => /^_.+_\s*$/.test(l));
  const meta = metaIdx >= 0 ? lines[metaIdx].replace(/^_|_$/g, '') : '';
  const project = (meta.split('·')[0] || '').trim() || 'all';
  const title = (lines.find(l => /^#\s+/.test(l)) || '').replace(/^#+\s*/, '').trim();
  const body = lines.filter((l, i) => i !== metaIdx).join('\n').trim();
  return { title, project, meta, body };
}

export function importMemory(db, dir, now = new Date()) {
  const counts = { files: 0, added: 0, superseded: 0, unchanged: 0 };
  if (!dir || !existsSync(dir)) return counts;
  for (const [folder, kind] of Object.entries(MEMORY_FOLDERS)) {
    const root = join(dir, folder);
    if (!existsSync(root)) continue;
    // every markdown file under the folder, any depth
    const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.name.startsWith('.') ? [] : e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith('.md') ? [join(d, e.name)] : []));
    for (const file of walk(root).sort()) {
      const source = relative(dir, file), note = parseMemoryNote(readFileSync(file, 'utf8'));
      if (!note.body) continue;
      counts.files += 1;
      const tags = [folder.replace(/s$/, ''), note.project === 'all' ? null : note.project].filter(Boolean).join(','), scope = note.project === 'all' ? 'global' : 'project';
      const cur = db.prepare("SELECT id, text FROM memory WHERE source = ? AND status = 'active' ORDER BY id DESC LIMIT 1").get(source);
      if (cur && cur.text === note.body) { counts.unchanged += 1; continue; }
      if (cur) { supersedeMemory(db, { id: cur.id, text: note.body, kind, scope, tags, source }, now); counts.superseded += 1; }
      else { addMemory(db, { kind, scope, text: note.body, tags, source, confidence: 1 }, now); counts.added += 1; }
    }
  }
  return counts;
}
