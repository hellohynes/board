// Adds or removes the board's Stop hook entry in a Claude settings.json (bin/hook-install.mjs is the command line). The edit is a minimal text splice into
// hooks.Stop: nothing else in the file is re-serialized, so formatting, key order and every other hook stay exactly as they were. The entry is found by its
// URL path (/api/hooks/stop), which makes install idempotent and remove exact. The result is parsed and compared with the expected value before it is returned.
import { isDeepStrictEqual } from 'node:util';

export const HOOK_PATH = '/api/hooks/stop';
export const hookCommand = (port = 4177) => `curl -s -m 2 -X POST -H "X-Hc-Terminal: \${HC_TERMINAL_ID:-}" --data-binary @- http://127.0.0.1:${port}${HOOK_PATH} || true`;
export const hookEntry = (port = 4177) => ({ hooks: [{ type: 'command', command: hookCommand(port), timeout: 3 }] });
export const isOurs = el => !!(el && Array.isArray(el.hooks) && el.hooks.length && el.hooks.every(h => h && typeof h.command === 'string' && h.command.includes(HOOK_PATH)));
const hasOurs = el => !!(el && Array.isArray(el.hooks) && el.hooks.some(h => h && typeof h.command === 'string' && h.command.includes(HOOK_PATH)));

// ---- a small JSON scanner: spans of values, so an edit can touch only the text it means to
const ws = (t, i) => { while (i < t.length && /\s/.test(t[i])) i += 1; return i; };
function valueEnd(t, i) {
  const c = t[i];
  if (c === '"') { i += 1; while (t[i] !== '"') i += t[i] === '\\' ? 2 : 1; return i + 1; }
  if (c === '{' || c === '[') {
    const close = c === '{' ? '}' : ']';
    i = ws(t, i + 1);
    if (t[i] === close) return i + 1;
    for (;;) {
      if (c === '{') { i = ws(t, valueEnd(t, i)); i = ws(t, i + 1); }
      i = ws(t, valueEnd(t, i));
      if (t[i] === ',') { i = ws(t, i + 1); continue; }
      return i + 1;
    }
  }
  while (i < t.length && !/[\s,\]}]/.test(t[i])) i += 1;
  return i;
}
// The members of the object (or elements of the array) that starts at `start`: [{ key?, start, end, vStart }]
function items(t, start) {
  const obj = t[start] === '{', out = [];
  let i = ws(t, start + 1);
  if (t[i] === (obj ? '}' : ']')) return out;
  for (;;) {
    const s = i; let key, vStart = i;
    if (obj) { const e = valueEnd(t, i); key = JSON.parse(t.slice(i, e)); i = ws(t, ws(t, e) + 1); vStart = i; }
    const end = valueEnd(t, i);
    out.push({ key, start: s, end, vStart });
    i = ws(t, end);
    if (t[i] === ',') { i = ws(t, i + 1); continue; }
    return out;
  }
}
const lineIndent = (t, pos) => /^[ \t]*/.exec(t.slice(t.lastIndexOf('\n', pos - 1) + 1))[0];

// Appends `item` (a JSON text, or key + value for an object) as the last member of the container at [start, end), copying the container's own spacing.
function append(t, container, member) {
  const { start, end } = container, obj = t[start] === '{';
  const text = (unit, pad) => (obj ? `${JSON.stringify(member.key)}: ` : '') + JSON.stringify(member.value, null, unit).split('\n').join('\n' + pad);
  const list = items(t, start);
  if (!t.slice(start, end).includes('\n')) { // one line: [a, b] -> [a, b, new]
    const one = (obj ? `${JSON.stringify(member.key)}: ` : '') + JSON.stringify(member.value);
    return list.length ? t.slice(0, list.at(-1).end) + ', ' + one + t.slice(list.at(-1).end) : t.slice(0, start + 1) + one + t.slice(end - 1);
  }
  const base = lineIndent(t, start);
  if (!list.length) {
    const unit = base.includes('\t') ? '\t' : '  ', pad = base + unit;
    return t.slice(0, start + 1) + '\n' + pad + text(unit, pad) + '\n' + base + t.slice(end - 1);
  }
  const last = list.at(-1), lead = /\s*$/.exec(t.slice(0, last.start))[0], pad = lead.slice(lead.lastIndexOf('\n') + 1);
  const unit = pad.length > base.length ? (pad.includes('\t') ? '\t' : ' '.repeat(pad.length - base.length)) : '  ';
  return t.slice(0, last.end) + ',' + lead + text(unit, pad) + t.slice(last.end);
}

// -> { text, change: 'added' | 'present' | 'removed' | 'absent' }, or throws an Error saying why nothing can be done.
export function edit(text, { port = 4177, remove = false } = {}) {
  let json;
  try { json = JSON.parse(text); } catch (e) { throw new Error(`the file is not valid JSON: ${e.message}`); }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('the file is not a JSON object');
  if (json.hooks !== undefined && (typeof json.hooks !== 'object' || json.hooks === null || Array.isArray(json.hooks))) throw new Error('"hooks" is not an object');
  if (json.hooks && json.hooks.Stop !== undefined && !Array.isArray(json.hooks.Stop)) throw new Error('"hooks.Stop" is not a list');
  const stop = (json.hooks && json.hooks.Stop) || [];
  const present = stop.some(hasOurs);
  if (remove ? !present : present) return { text, change: remove ? 'absent' : 'present' };

  const expected = structuredClone(json);
  let out;
  if (remove) {
    if (stop.some(el => hasOurs(el) && !isOurs(el))) throw new Error('a Stop entry mixes the board hook with other hooks; remove it by hand');
    const top = items(text, ws(text, 0)), hooks = top.find(m => m.key === 'hooks'), list = items(text, hooks.vStart), st = list.find(m => m.key === 'Stop'), els = items(text, st.vStart);
    const k = els.findIndex(e => isOurs(JSON.parse(text.slice(e.start, e.end))));
    const cut = els.length === 1 ? [els[0].start, els[0].end] : k === els.length - 1 ? [els[k - 1].end, els[k].end] : [els[k].start, els[k + 1].start];
    out = text.slice(0, cut[0]) + text.slice(cut[1]);
    expected.hooks.Stop = expected.hooks.Stop.filter(el => !isOurs(el));
  } else {
    const entry = hookEntry(port), root = ws(text, 0), top = items(text, root);
    const span = (m, s) => ({ start: m.vStart, end: valueEnd(s, m.vStart) });
    const hooks = top.find(m => m.key === 'hooks');
    if (!hooks) out = append(text, { start: root, end: valueEnd(text, root) }, { key: 'hooks', value: { Stop: [entry] } });
    else {
      const stopM = items(text, hooks.vStart).find(m => m.key === 'Stop');
      out = stopM ? append(text, span(stopM, text), { value: entry }) : append(text, span(hooks, text), { key: 'Stop', value: [entry] });
    }
    expected.hooks = expected.hooks || {}; expected.hooks.Stop = [...(expected.hooks.Stop || []), entry];
  }
  let back; try { back = JSON.parse(out); } catch (e) { throw new Error(`the edit would leave invalid JSON (${e.message}); nothing written`); }
  if (!isDeepStrictEqual(back, expected)) throw new Error('the edit would change more than the hook entry; nothing written');
  return { text: out, change: remove ? 'removed' : 'added' };
}

// A unified diff of two texts that differ in one region (a splice): one hunk with 3 lines of context.
export function unifiedDiff(a, b, { from = 'a', to = 'b', context = 3 } = {}) {
  if (a === b) return '';
  const x = a.split('\n'), y = b.split('\n');
  let p = 0; while (p < x.length && p < y.length && x[p] === y[p]) p += 1;
  let s = 0; while (s < x.length - p && s < y.length - p && x[x.length - 1 - s] === y[y.length - 1 - s]) s += 1;
  const from0 = Math.max(0, p - context), toX = Math.min(x.length, x.length - s + context), toY = Math.min(y.length, y.length - s + context);
  const body = [];
  for (let i = from0; i < p; i += 1) body.push(' ' + x[i]);
  for (let i = p; i < x.length - s; i += 1) body.push('-' + x[i]);
  for (let i = p; i < y.length - s; i += 1) body.push('+' + y[i]);
  for (let i = x.length - s; i < toX; i += 1) body.push(' ' + x[i]);
  const rng = (st, n) => `${n === 0 ? st : st + 1}${n === 1 ? '' : ',' + n}`;
  return `--- ${from}\n+++ ${to}\n@@ -${rng(from0, toX - from0)} +${rng(from0, toY - from0)} @@\n${body.join('\n')}\n`;
}
