// hc calls. Arguments go straight to execFile (no shell), so user text is never interpreted.
import { execFile } from 'node:child_process';

export function run(cmd, args, { env, timeout = 20000, input, cwd } = {}) {
  return new Promise(resolve => {
    const child = execFile(cmd, args, { env: env ? { ...process.env, ...env } : process.env, timeout, cwd, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? (err.code ?? 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') , error: err ? (err.killed ? 'timed out' : (String(stderr || err.message).split('\n').map(l => l.replace(/^Error:\s*/, '').replace(/^\s*-\s*/, '').trim()).filter(Boolean).join(' ').slice(0, 200))) : null });
    });
    if (input !== undefined) child.stdin.end(input);
  });
}

// One plain-text line: newlines become " ⏎ ", control characters go, long text is cut (the full text is in the record).
export function oneLine(text, max = 1500) {
  let s = String(text || '').replace(/\r\n|\r|\n/g, ' ⏎ ').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (s.length > max) s = s.slice(0, max - 1) + '…';
  return s;
}

export async function hcSend(target, text, runner = run) {
  const r = await runner(process.env.HC_BIN || 'hc', ['send', '--json', target, '--', text], { timeout: 30000 });
  return r.ok ? { ok: true } : { ok: false, error: r.error || 'hc send failed' };
}
export async function hcLs(runner = run) {
  const r = await runner(process.env.HC_BIN || 'hc', ['ls', '--json', '--all']);
  if (!r.ok) return { ok: false, error: r.error };
  try { return { ok: true, terminals: JSON.parse(r.stdout).terminals || [] }; } catch (e) { return { ok: false, error: 'hc ls gave unreadable output' }; }
}
export async function hcGet(addr, runner = run) {
  const r = await runner(process.env.HC_BIN || 'hc', ['get', addr, '--json']);
  if (!r.ok) return { ok: false, error: r.error };
  try { return { ok: true, term: JSON.parse(r.stdout) }; } catch (e) { return { ok: false, error: 'hc get gave unreadable output' }; }
}

// A terminal's screen and recent history as plain text (read-only; types nothing). -> { ok, text } or { ok: false, error }.
export async function hcRead(addr, runner = run, lines = 40) {
  const r = await runner(process.env.HC_BIN || 'hc', ['read', addr, '--lines', String(lines)]);
  return r.ok ? { ok: true, text: r.stdout } : { ok: false, error: r.error || 'hc read failed' };
}

// End one terminal (a review server a finished card left running).
export async function hcKill(addr, runner = run) {
  const r = await runner(process.env.HC_BIN || 'hc', ['kill', addr]);
  return r.ok ? { ok: true } : { ok: false, error: r.error || 'hc kill failed' };
}

// The one message sent to the chief of staff (or a lead). Built here so the format is in one place.
// Every line ends with the exact command that puts a reply on the page: without it the receiver has no way to know replies only show up through reply.mjs.
export const REPLY_CMD = 'node ~/notes/board/bin/reply.mjs';
export function replyHint(id) { return ` reply-on-board: ${REPLY_CMD} ${id.includes(' ') ? JSON.stringify(id) : id} "<your reply>"`; }
export function formatMessage(rec) {
  const files = (rec.files || []).map(f => f.path).join(' ');
  const tail = (files ? ` attachments=${files}` : '') + (rec.file ? ` record=${rec.file}` : '');
  if (rec.kind === 'answer' && rec.answers) { // a decision card: one message with every answer as JSON
    const id = String(rec.card.id).replace(/^decision:/, ''), json = JSON.stringify(rec.answers);
    return `BOARD ANSWER card=${id} title=${oneLine(rec.card.title, 160)} answers=${json.length <= 6000 ? json : '(too long, see record)'}${tail}${rec.answersFile ? ` answers-file=${rec.answersFile}` : ''}${replyHint(rec.card.id)}`;
  }
  if (rec.kind === 'answer') {
    const opt = rec.option ? ` option=${rec.option.id} (${oneLine(rec.option.label, 120)})` : '';
    return `BOARD ANSWER card=${rec.card.id} title=${oneLine(rec.card.title, 160)}${opt}${rec.text ? ` notes=${oneLine(rec.text)}` : ''}${tail}${replyHint(rec.card.id)}`;
  }
  if (rec.kind === 'comment') return `BOARD COMMENT card=${rec.card.id} title=${oneLine(rec.card.title, 160)} stream=${oneLine(rec.card.streamName || rec.card.stream, 80)} lead=${oneLine(rec.lead || '', 80)} text=${oneLine(rec.text)}${tail}${replyHint(rec.card.id)}`;
  if (rec.kind === 'ask') return oneLine(rec.text, 1500); // ask the chief about a card: text built by lib/askchief.mjs, no reply command (the answer is given in the terminal)
  if (rec.card && rec.effort) return `BOARD CHAT to=${oneLine(rec.to.label, 80)} new-effort card=${rec.card.id} title=${oneLine(rec.card.title, 160)} text=${oneLine(rec.text)}${tail}${replyHint(rec.card.id)}`; // New effort: replies go on its own card
  return `BOARD CHAT to=${oneLine(rec.to.label, 80)} ${oneLine(rec.text)}${tail}${replyHint('chat:' + (rec.to.id || 'chief'))}`;
}
