// One plain line per archived card under "## Where it stands" in the card's stream file, so a stream summary keeps telling what got done.
// The write goes through the memory script's compare-and-swap (sha, then update with that sha): exit code 3 means another agent wrote first.
// The file is an input the board does not own: the database copy follows when the caller ingests the file again (lib/streamingest.mjs).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { run } from './hc.mjs';

const HEADING = /^##\s+where it stands\s*$/i;
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

// "Done 2026-12-10: <card title>; <reason>", local date.
export function doneLine({ title, reason, now = new Date() }) {
  const date = now.toLocaleDateString('en-CA');
  const why = cut(oneLine(reason) || 'archived', 160);
  return `Done ${date}: ${cut(oneLine(title) || 'a card', 120)}; ${why}`;
}

// The line goes after the last non-blank line of the section, or in a new section at the end when the file has none.
export function insertLine(text, line) {
  const lines = text.split('\n');
  const at = lines.findIndex(l => HEADING.test(l.trim()));
  if (at < 0) return text.replace(/\n*$/, '\n') + `\n## Where it stands\n${line}\n`;
  let end = lines.length;
  for (let i = at + 1; i < lines.length; i += 1) if (/^#{1,2}\s/.test(lines[i])) { end = i; break; }
  let last = at;
  for (let i = at + 1; i < end; i += 1) if (lines[i].trim()) last = i;
  lines.splice(last + 1, 0, line);
  return lines.join('\n');
}

// Which stream file a card's stream is: the file the database ingested for it, else the stream's slug, else its id. null when no such file exists.
// The file must exist: the line is written into it through the memory script.
export function streamFileName(db, streamId, streamsDir) {
  if (!streamId) return null;
  const ingested = db.prepare('SELECT file_name FROM effort_streams WHERE stream_id = ?').get(streamId);
  const row = db.prepare('SELECT data FROM streams WHERE id = ?').get(streamId);
  let slug = null; try { slug = row && row.data ? JSON.parse(row.data).slug : null; } catch { /* a stream row with unreadable data falls back to its id */ }
  for (const name of [ingested && ingested.file_name.replace(/\.md$/, ''), slug, streamId]) if (name && /^[\w.-]+$/.test(name) && existsSync(join(streamsDir, `${name}.md`))) return name;
  return null;
}

// Returns { ok, line } when written, { skipped } when there is nothing to do, { error } when it could not be written.
// `bin` is the memory script (injectable); MEMORY_DIR points it at the folder the stream file lives in.
export async function appendStreamLine({ streamsDir, name, line, bin, runner = run }) {
  const file = join(streamsDir, `${name}.md`), rel = `streams/${name}.md`;
  const env = { MEMORY_DIR: dirname(streamsDir) };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let text; try { text = readFileSync(file, 'utf8'); } catch { return { skipped: 'no stream file' }; }
    if (text.split('\n').some(l => l.trim() === line)) return { skipped: 'the line is already there' };
    const sha = await runner(bin, ['sha', rel], { env });
    if (!sha.ok) return { error: `could not read the stream file's sha: ${sha.error}` };
    const r = await runner(bin, ['update', rel, sha.stdout.trim()], { env, input: insertLine(text, line) });
    if (r.ok) return { ok: true, line };
    if (r.code !== 3) return { error: `could not write the stream line: ${r.error}` };
    // exit 3: another agent wrote first; read the file again and apply the line to the new text
  }
  return { error: 'the stream file kept changing; the line was not written' };
}
