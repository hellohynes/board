// Sort and per-field filters for the Efforts and Items tables. Pure: rows in, rows out, so the rules are testable with plain objects.
// `cols` maps a row key to { type: 'text' | 'number' | 'list' }; a list (tags) sorts by its joined text and filters by one of its entries.
export const NONE = '(none)';

// A header click goes ascending, then descending, then off; another column starts ascending.
export function nextSort(sort, key) {
  if (!sort || sort.key !== key) return { key, dir: 'asc' };
  return sort.dir === 'asc' ? { key, dir: 'desc' } : null;
}

export const ariaSort = (sort, key) => (sort && sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');

const entries = (v, type) => (type === 'list' ? (v || []) : [v]).map(x => (x == null ? '' : String(x))).filter(x => x !== '');
const isEmpty = (v, type) => (type === 'number' ? v == null || Number.isNaN(Number(v)) : !entries(v, type).length);
const text = (v, type) => entries(v, type).join(' ');

// An empty value goes last in both directions (an unknown is not the smallest); ties keep the given order so a push with no change moves no row
// (a DOM move would drop keyboard focus).
export function sortRows(rows, sort, cols) {
  if (!sort) return rows.slice();
  const type = (cols[sort.key] || {}).type || 'text', dir = sort.dir === 'desc' ? -1 : 1;
  const value = r => r[sort.key];
  return rows.map((r, i) => ({ r, i })).sort((a, b) => {
    const x = value(a.r), y = value(b.r), xe = isEmpty(x, type), ye = isEmpty(y, type);
    if (xe || ye) return xe && ye ? a.i - b.i : xe ? 1 : -1;
    const d = type === 'number' ? Number(x) - Number(y) : text(x, type).localeCompare(text(y, type), undefined, { sensitivity: 'base', numeric: true });
    return d ? dir * d : a.i - b.i;
  }).map(x => x.r);
}

// Every non-empty filter must match (and). A value matches the whole entry, not part of it; NONE asks for rows with no value.
export function filterRows(rows, filters, cols) {
  const active = Object.entries(filters || {}).filter(([, v]) => v !== '' && v != null);
  if (!active.length) return rows.slice();
  return rows.filter(r => active.every(([key, want]) => {
    const type = (cols[key] || {}).type || 'text', have = entries(r[key], type);
    return want === NONE ? !have.length : have.includes(want);
  }));
}

// The choices for one filter: the distinct values in the rows, A to Z, with NONE last only when some row has none.
export function filterOptions(rows, key, cols) {
  const type = (cols[key] || {}).type || 'text', seen = new Set();
  let none = false;
  for (const r of rows) { const have = entries(r[key], type); if (!have.length) none = true; for (const v of have) seen.add(v); }
  const values = [...seen].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
  return [...values, ...(none ? [NONE] : [])].map(value => ({ value, label: value }));
}

export const applyControls = (rows, { filters, sort, cols }) => sortRows(filterRows(rows, filters, cols), sort, cols);
