// The event ledger: events.jsonl, append-only, one JSON line per fact the chief or a lead reports. The scribe turns facts into card text.
import { openSync, writeSync, closeSync, readFileSync, existsSync, fstatSync, readSync } from 'node:fs';
import { validateAgainst } from './validate.mjs';
import { secretIn } from './guard.mjs';

export const KINDS = ['pr', 'ticket', 'agent', 'decision', 'note', 'blocked', 'done'];
export const MAX_FACTS = 600;

export function validateEvent(ev) {
  const errs = validateAgainst(ev, 'event');
  if (errs.length) return errs;
  if (ev.facts.length > MAX_FACTS) errs.push(`facts is over ${MAX_FACTS} characters: say it in one or two sentences`);
  if (/[\r\n]/.test(ev.facts)) errs.push('facts must be one line');
  const secret = secretIn(JSON.stringify(ev)); if (secret) errs.push(`the event contains ${secret}`);
  return errs;
}
export function makeEvent(card, kind, facts, refs = {}, now = new Date()) {
  const clean = {}; for (const [k, v] of Object.entries(refs)) if (v !== undefined && v !== null && v !== '') clean[k] = String(v);
  const ev = { at: now.toISOString(), card: String(card || ''), kind, facts: String(facts ?? '').trim() };
  if (Object.keys(clean).length) ev.refs = clean;
  return ev;
}
// One write() of one line to an O_APPEND file: concurrent appenders cannot interleave inside a line. Returns { event } or { error }.
export function appendEvent(file, ev) {
  const errs = validateEvent(ev); if (errs.length) return { error: errs.join('; ') };
  const line = JSON.stringify(ev) + '\n';
  const fd = openSync(file, 'a+');
  try {
    let prefix = '';
    const size = fstatSync(fd).size;
    if (size > 0) { const b = Buffer.alloc(1); readSync(fd, b, 0, 1, size - 1); if (b[0] !== 10) prefix = '\n'; } // a hand-edited file without a final newline
    writeSync(fd, prefix + line);
  } finally { closeSync(fd); }
  return { event: ev };
}
// Tolerant read: a bad line is reported and skipped, the rest still count.
export function readEvents(file) {
  if (!existsSync(file)) return { events: [], errors: [] };
  const events = [], errors = [];
  readFileSync(file, 'utf8').split('\n').forEach((l, i) => {
    if (!l.trim()) return;
    let ev; try { ev = JSON.parse(l); } catch (e) { errors.push(`events.jsonl line ${i + 1} is not valid JSON`); return; }
    const errs = validateEvent(ev); if (errs.length) errors.push(`events.jsonl line ${i + 1}: ${errs[0]}`); else events.push(ev);
  });
  return { events, errors };
}
