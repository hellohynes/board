// One safe way to turn what a person or agent typed into an FTS5 query. Every FTS5 MATCH in the board goes through ftsQuery: raw text there
// throws on a ticket key (DLT-4053 reads as column "4053"), a hash or a slash (#1918, feature/foo) and on unbalanced quotes.
//
// Plain words become a safe FTS5 query: every word is quoted (so `*`, quotes, colons and punctuation are only text) and matches as
// a prefix; a "quoted phrase" stays a phrase. A bare AND, OR, NOT or NEAR is dropped (words always combine as AND).
// A PR written pr1918, pr-1918 or #1918 is the number 1918, the way the log writes it ("PR #1918", "repo#1918").
// -> '' when nothing searchable is left (the callers then return no rows).
export function ftsQuery(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(/"([^"]*)"|([^\s"]+)/g)) {
    if (m[2] !== undefined && /^(AND|OR|NOT|NEAR)$/.test(m[2])) continue;
    const pr = m[2] !== undefined && /^(?:pr-?|#)(\d+)$/i.exec(m[2]);
    if (pr) { out.push(`"${pr[1]}"*`); continue; }
    const words = (m[1] ?? m[2]).match(/[\p{L}\p{N}]+/gu) || [];
    if (!words.length) continue;
    out.push(m[1] !== undefined && words.length > 1 ? `"${words.join(' ')}"` : words.map(w => `"${w}"*`).join(' '));
  }
  return out.join(' ');
}
