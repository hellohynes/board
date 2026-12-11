// Parsing for the stream markdown in ~/notes/memory/streams/*.md. The board reads these files only as input (lib/streamingest.mjs puts them in the
// database); it never writes them except through the memory script (lib/streamline.mjs). File mode (no store) and bin/streams-audit.mjs read them directly.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const STATUSES = new Set(['active', 'blocked', 'paused', 'done']);

// "key: value" lines between the two --- lines. Values may be plain, "double quoted" (with \" and \\) or 'single quoted'.
export function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!m) return null;
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (!kv) return { error: `cannot read frontmatter line "${line.slice(0, 40)}"` };
    let v = kv[2].trim();
    if (v.startsWith('"')) { try { v = JSON.parse(v); } catch (e) { return { error: `bad quoted value for ${kv[1]}` }; } }
    else if (v.startsWith("'") && v.endsWith("'") && v.length > 1) v = v.slice(1, -1).replace(/''/g, "'");
    meta[kv[1]] = v;
  }
  return { meta, body: text.slice(m[0].length) };
}

// The first non-empty line under "## <heading>" (list markers kept: it is Markdown), cut to max characters.
export function firstLineOf(body, heading, max = 400) {
  const lines = body.split(/\r?\n/); let i = lines.findIndex(l => l.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (i < 0) return '';
  for (i += 1; i < lines.length && !/^#{1,2}\s/.test(lines[i]); i += 1) { const t = lines[i].trim(); if (t) return t.length > max ? t.slice(0, max - 1) + '…' : t; }
  return '';
}

// The lines under "## <heading>" (case-insensitive) up to the next # or ## heading, blank lines dropped, list markers stripped.
// null when the section does not exist, so "missing" and "empty" stay different.
export function sectionLines(body, heading) {
  const lines = body.split(/\r?\n/), i = lines.findIndex(l => l.trim().toLowerCase() === `## ${heading}`.toLowerCase());
  if (i < 0) return null;
  const out = [];
  for (let j = i + 1; j < lines.length && !/^#{1,2}\s/.test(lines[j]); j += 1) { const t = lines[j].trim().replace(/^(?:[-*+]|\d+[.)])\s+/, '').trim(); if (t) out.push(t); }
  return out;
}

export const NEXT_MAX = 140;

// The "Done <date>: ..." lines the board appends under Where it stands when a card is archived (lib/streamline.mjs), newest last, up to the last five.
// The summary shows only the section's first line, so these ride along as their own field.
export function doneLines(body) {
  return (sectionLines(body, 'Where it stands') || []).filter(l => /^Done \d{4}-\d{2}-\d{2}: /.test(l)).slice(-5);
}

// Queue lines are "<KEY or no ticket> | <title> | <kind> | <blocked by or needs>"; a line without a pipe is a reason ("Stream complete").
function parseQueue(lines) {
  const queue = []; let queueNote = '';
  for (const l of lines || []) {
    if (!l.includes('|')) { if (!queueNote) queueNote = l; continue; }
    const [key = '', title = '', kind = '', ...rest] = l.split('|').map(x => x.trim());
    queue.push({ key: /^no ticket$/i.test(key) ? '' : key, title, kind: kind.toLowerCase(), needs: rest.join(' | ') });
  }
  return { queue, queueNote };
}

// The whole file as a record: every frontmatter key as written, and each "## heading" section with its raw text (blank edges trimmed),
// in file order. Text before the first heading is kept under the heading ''.
export function streamRecord(meta, body) {
  const sections = []; let cur = null;
  for (const line of body.split(/\r?\n/)) {
    const h = /^##\s+(.*?)\s*$/.exec(line);
    if (h) { cur = { heading: h[1], lines: [] }; sections.push(cur); continue; }
    if (!cur) { cur = { heading: '', lines: [] }; sections.push(cur); }
    cur.lines.push(line);
  }
  return { frontmatter: { ...meta }, sections: sections.map(x => ({ heading: x.heading, text: x.lines.join('\n').trim() })).filter(x => x.heading || x.text) };
}

export function parseStreamFile(text, fileName = '') {
  const fm = parseFrontmatter(text);
  if (!fm) return { skip: 'no frontmatter' };
  if (fm.error) return { error: `${fileName}: ${fm.error}` };
  const { meta, body } = fm;
  if (meta.type !== 'stream') return { skip: 'not a stream' };
  if (!meta.name) return { error: `${fileName}: no name` };
  if (!STATUSES.has(meta.status)) return { error: `${fileName}: status must be active, blocked, paused or done` };
  const nowL = sectionLines(body, 'Now'), queueL = sectionLines(body, 'Queue'), next = meta.next || '';
  const { queue, queueNote } = parseQueue(queueL);
  // The effort fields are optional frontmatter; a stream that does not say them keeps whatever the store has.
  const effort = {}; for (const k of ['area', 'tier', 'serves', 'window']) if (meta[k]) effort[k] = meta[k];
  return { record: streamRecord(meta, body), stream: { name: meta.name, description: meta.description || '', project: meta.project || '', date: /^\d{4}-\d{2}-\d{2}$/.test(meta.date || '') ? meta.date : '', status: meta.status, next, ...effort,
    stand: firstLineOf(body, 'Where it stands'), done: doneLines(body), tickets: firstLineOf(body, 'Ticket order'),
    now: nowL || [], queue, queueNote, waiting: sectionLines(body, 'Waiting on') || [], migrated: !!(nowL && queueL),
    missing: [!next && 'Next', !nowL && 'Now', !queueL && 'Queue'].filter(Boolean), nextTooLong: next.length > NEXT_MAX } };
}

// Every .md file in the folder, read once: the sha256 of its bytes (the same hash `remember sha` prints) and what parseStreamFile makes of it.
// -> { entries: [{ file, hash, parsed }], unreadable: [file], error }. `error` is set when the folder itself cannot be read.
export function readStreamDir(dir) {
  const entries = [], unreadable = [];
  let files = []; try { files = readdirSync(dir).filter(f => f.endsWith('.md')).sort(); } catch (e) { return { entries, unreadable, error: `stream files cannot be read: ${e.code || e.message}` }; }
  for (const f of files) {
    let buf; try { buf = readFileSync(join(dir, f)); } catch (e) { unreadable.push(f); continue; }
    entries.push({ file: f, hash: createHash('sha256').update(buf).digest('hex'), parsed: parseStreamFile(buf.toString('utf8'), f) });
  }
  return { entries, unreadable };
}

export function loadStreamFiles(dir, now = Date.now()) {
  const streams = [], errors = [];
  const { entries, unreadable, error } = readStreamDir(dir);
  if (error) return { streams, errors: [error] };
  for (const f of unreadable) errors.push(`${f}: cannot be read`);
  for (const { parsed: r } of entries) {
    if (r.stream) { const s = r.stream; s.staleDays = staleDays(s.date, now); streams.push(s); } else if (r.error) errors.push(r.error);
  }
  return { streams, errors };
}

// Whole days since the stream file's date; null with no date. Worked out when read, so a stored stream does not freeze its age.
export const staleDays = (date, now = Date.now()) => (date ? Math.max(0, Math.floor((now - Date.parse(date + 'T12:00:00Z')) / 864e5)) : null);

const pretty = n => { const s = n.replace(/-/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); };
// board.json stream (id, name, group, lead, optional slug) <-> stream file (name). A board stream matches a file when
// its slug or id equals the file name, or the file name starts with "<id>-" (only if that is unambiguous).
export function mergeStreams(boardStreams, files) {
  const used = new Set(), out = [];
  const find = bs => {
    const direct = files.find(f => f.name === bs.slug || f.name === bs.id);
    if (direct) return direct;
    const pre = files.filter(f => f.name.startsWith(bs.id + '-') && !boardStreams.some(o => o.id === f.name));
    return pre.length === 1 ? pre[0] : null;
  };
  const matched = new Map(boardStreams.map(bs => [bs.id, find(bs)]));
  for (const f of files) {
    const bs = boardStreams.find(b => matched.get(b.id) === f);
    if (bs) used.add(bs.id);
    // board.json wins over the stream file for an effort field, the way it does for the lead.
    const effort = {}; for (const k of ['area', 'tier', 'serves', 'window']) { const v = (bs && bs[k]) ?? f[k]; if (v != null && v !== '') effort[k] = v; }
    out.push({ id: bs ? bs.id : f.name, slug: f.name, group: bs ? bs.group : f.project === 'ryte' ? 'Personal' : 'Dialpad', name: bs ? bs.name : pretty(f.name), ...(bs && bs.lead ? { lead: bs.lead } : {}), ...effort,
      status: f.status, description: f.description, next: f.next, date: f.date, staleDays: f.staleDays, stand: f.stand, done: f.done, tickets: f.tickets,
      now: f.now, queue: f.queue, queueNote: f.queueNote, waiting: f.waiting, migrated: f.migrated, missing: f.missing, nextTooLong: f.nextTooLong });
  }
  for (const bs of boardStreams) if (!used.has(bs.id)) out.push({ ...bs, noFile: true });
  return out;
}

export function dirSignature(dir) { try { return readdirSync(dir).map(f => { try { return f + statSync(join(dir, f)).mtimeMs; } catch (e) { return f; } }).join('|'); } catch (e) { return ''; }
}
