// A small checker for the subset of JSON Schema that board.schema.json uses:
// type, enum, required, properties, additionalProperties, items, pattern, minLength, minimum, format date-time, $ref to #/$defs.
// Plus the cross-checks a schema cannot say: unique ids, a card's stream exists.
import { readFileSync } from 'node:fs';

const schema = JSON.parse(readFileSync(new URL('../board.schema.json', import.meta.url), 'utf8'));
const isDateTime = s => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s) && !Number.isNaN(Date.parse(s));

function typeOf(v) { return v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v; }
function typeOk(v, t) { const k = typeOf(v); return t === k || (t === 'number' && k === 'integer'); }

function check(value, sch, path, errs) {
  if (sch.$ref) { const name = sch.$ref.replace('#/$defs/', ''); const base = schema.$defs[name]; if (!base) { errs.push(`${path}: unknown schema ${sch.$ref}`); return; } check(value, base, path, errs); const { $ref, ...extra } = sch; if (Object.keys(extra).length) check(value, extra, path, errs); return; }
  if (sch.type) {
    const types = [].concat(sch.type);
    if (!types.some(t => typeOk(value, t))) { errs.push(`${path}: must be ${types.join(' or ')}, got ${typeOf(value)}`); return; }
  }
  if (sch.enum && !sch.enum.includes(value)) errs.push(`${path}: must be one of ${sch.enum.join(', ')}`);
  if (typeof value === 'string') {
    if (sch.minLength && value.length < sch.minLength) errs.push(`${path}: must not be empty`);
    if (sch.pattern && !new RegExp(sch.pattern).test(value)) errs.push(`${path}: "${value.slice(0, 40)}" does not match ${sch.pattern}`);
    if (sch.format === 'date-time' && !isDateTime(value)) errs.push(`${path}: must be an ISO date-time`);
  }
  if (typeof value === 'number' && sch.minimum !== undefined && value < sch.minimum) errs.push(`${path}: must be at least ${sch.minimum}`);
  if (Array.isArray(value) && sch.items) value.forEach((v, i) => check(v, sch.items, `${path}[${i}]`, errs));
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const r of sch.required || []) if (!(r in value)) errs.push(`${path}: missing "${r}"`);
    const props = sch.properties || {};
    for (const [k, v] of Object.entries(value)) {
      if (props[k]) check(v, props[k], `${path}.${k}`, errs);
      else if (sch.additionalProperties === false) errs.push(`${path}: unknown field "${k}"`);
      else if (sch.additionalProperties && typeof sch.additionalProperties === 'object') check(v, sch.additionalProperties, `${path}.${k}`, errs);
    }
  }
}

export function validateAgainst(value, defName) { const errs = []; check(value, { $ref: `#/$defs/${defName}` }, '$', errs); return errs; }

export function validateBoard(board) {
  const errs = validateAgainst(board, 'boardFile');
  if (errs.length) return errs;
  const streams = new Set(), cards = new Set();
  board.streams.forEach((s, i) => { if (streams.has(s.id)) errs.push(`$.streams[${i}].id: duplicate "${s.id}"`); streams.add(s.id); });
  board.cards.forEach((c, i) => {
    if (cards.has(c.id)) errs.push(`$.cards[${i}].id: duplicate "${c.id}"`); cards.add(c.id);
    if (!streams.has(c.stream)) errs.push(`$.cards[${i}].stream: no stream "${c.stream}"`);
    if (!c.updatedAt && !c.age) errs.push(`$.cards[${i}]: needs updatedAt or age`);
    if ((c.col === 'waiting' || (c.col === 'blocked' && c.status !== 'Blocked')) && c.drawer && c.drawer.options && c.drawer.recommended && !c.drawer.options.some(o => o.id === c.drawer.recommended)) errs.push(`$.cards[${i}].drawer.recommended: no option "${c.drawer.recommended}"`);
  });
  return errs;
}

// Parse and validate board.json text. Returns { board } or { error } (a short message naming the first problems).
export function parseBoard(text) {
  let board;
  try { board = JSON.parse(text); } catch (e) { return { error: 'board.json is not valid JSON: ' + e.message }; }
  const errs = validateBoard(board);
  if (errs.length) return { error: 'board.json does not match board.schema.json: ' + errs.slice(0, 4).join('; ') + (errs.length > 4 ? ` (and ${errs.length - 4} more)` : '') };
  return { board };
}
