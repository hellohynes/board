// The command box: a fixed grammar, no model. planCommand turns one line into a plan (a one-line preview of what would run, a list to choose from, a search result,
// or "send this to the chief"); runCommand runs the plan as a person through lib/ops.mjs. Nothing is guessed: a name that matches several things is a list to pick
// from, a name that matches nothing is said so, and a line that does not parse (or starts with "ask") goes to the owning chief as chat with nothing changed.
//
//   find 17194                                      search efforts and items
//   new effort "Town lighting"                      search first, then create
//   move pr 17299 to town                           move an item to an effort
//   split board into "Town" and "Board"             opens the split on that effort (you choose the items)
//   merge C-4F2A into C-7QK3                        two efforts or two items
//   park board because waiting on the year review   (a reason is optional)
//   unpark board | archive callout (close is the same as archive)
//   restore callout                                 pull an archived effort or item back (reopen is the same)
//   rename board to "Board app" | area town dialpad
//   done C-9MRT | attach DLT-3511 to skills | tag board dialtone
import { looksLikeCode } from './cardcodes.mjs';
import { findEfforts, findMatches, normalizePr, resolveEffort, resolveItem, survivorOf } from './matches.mjs';
import { isTicketKey, ticketKey } from './itemkeys.mjs';
import { runOp } from './ops.mjs';

// Words, with "double quoted phrases" kept whole.
export function tokenize(text) {
  const out = [], re = /"([^"]*)"|“([^”]*)”|(\S+)/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) out.push({ text: m[1] ?? m[2] ?? m[3], quoted: m[3] === undefined });
  return out;
}
const lower = t => String(t.text).toLowerCase();
// Everything from index i on as one phrase: quoted tokens as they are, words joined with spaces.
const rest = (toks, i) => toks.slice(i).map(t => t.text).join(' ').trim();
// Split tokens at the first unquoted word (one of `words`): [before, word, after] or null.
function splitAt(toks, words, from = 0) {
  for (let i = from; i < toks.length; i += 1) if (!toks[i].quoted && words.includes(lower(toks[i]))) return [toks.slice(from, i), lower(toks[i]), toks.slice(i + 1)];
  return null;
}
const phrase = toks => toks.map(t => t.text).join(' ').trim();

// ---- parse: the line into a verb and its parts, nothing looked up yet ----
export function parseCommand(text) {
  const raw = String(text || '').trim();
  if (!raw) return { verb: null };
  const toks = tokenize(raw), verb = lower(toks[0]);
  const bare = word => ({ verb: word, ref: phrase(toks.slice(1)) });
  switch (verb) {
    case 'ask': return { verb: null, ask: true };
    case 'find': case 'search': return { verb: 'find', q: rest(toks, 1) };
    case 'new': return { verb: 'new', title: rest(toks, toks[1] && !toks[1].quoted && lower(toks[1]) === 'effort' ? 2 : 1) };
    case 'move': {
      const s = splitAt(toks, ['to'], 1);
      if (!s || !s[2].length) return { verb: null };
      let ref = s[0];
      const kind = ref[0] && ['pr', 'ticket', 'item'].includes(lower(ref[0])) ? lower(ref[0]) : null;
      if (kind) ref = ref.slice(1);
      return { verb: 'move', kind, ref: phrase(ref), to: phrase(s[2]) };
    }
    case 'split': {
      const s = splitAt(toks, ['into'], 1);
      if (!s) return { verb: null };
      const titles = [];
      let cur = [];
      for (const t of s[2]) { if (!t.quoted && lower(t) === 'and') { titles.push(phrase(cur)); cur = []; } else cur.push(t); }
      titles.push(phrase(cur));
      return { verb: 'split', ref: phrase(s[0]), titles: titles.filter(Boolean) };
    }
    case 'merge': {
      const s = splitAt(toks, ['into'], 1);
      return s && s[0].length && s[2].length ? { verb: 'merge', ref: phrase(s[0]), into: phrase(s[2]) } : { verb: null };
    }
    case 'park': case 'archive': case 'close': {
      const s = splitAt(toks, ['because'], 1);
      const ref = phrase(s ? s[0] : toks.slice(1));
      return ref ? { verb: verb === 'close' ? 'archive' : verb, ref, reason: s ? phrase(s[2]) : '' } : { verb: null };
    }
    case 'unpark': return bare(verb).ref ? bare(verb) : { verb: null };
    case 'restore': case 'reopen': return bare('restore').ref ? bare('restore') : { verb: null };
    case 'done': return bare('done').ref ? bare('done') : { verb: null };
    case 'rename': {
      const s = splitAt(toks, ['to'], 1);
      return s && s[0].length && s[2].length ? { verb: 'rename', ref: phrase(s[0]), title: phrase(s[2]) } : { verb: null };
    }
    case 'area': {
      if (toks.length < 3) return { verb: null };
      return { verb: 'area', ref: phrase(toks.slice(1, -1)), area: lower(toks[toks.length - 1]) };
    }
    case 'attach': {
      const s = splitAt(toks, ['to'], 1);
      return s && s[0].length && s[2].length ? { verb: 'attach', what: phrase(s[0]), to: phrase(s[2]) } : { verb: null };
    }
    case 'tag': {
      if (toks.length < 3) return { verb: null };
      return { verb: 'tag', ref: phrase(toks.slice(1, -1)), tag: lower(toks[toks.length - 1]) };
    }
    default: return { verb: null };
  }
}

// ---- name resolution: through the same search every writer uses ----
const effortHit = (db, id) => { const e = db.prepare('SELECT id, title, state, merged_into FROM efforts WHERE id = ?').get(id); return e ? { kind: 'effort', id: e.merged_into ? survivorOf(db, 'efforts', e.id) : e.id, title: e.title, state: e.state } : null; };
const eLabel = e => ({ id: e.id, label: e.title, sub: e.state === 'open' ? 'effort' : `effort, ${e.state}` });

// -> { one: {kind, id, title, state?} } | { many: [{id, label, sub, kind}] } | { none: true }. kinds: 'effort', 'item' (or both, with `kinds`).
function resolveRef(db, text, { kinds = ['effort'], pr = false } = {}) {
  const ref = String(text || '').trim();
  if (!ref) return { none: true };
  const found = [];
  if (kinds.includes('effort')) {
    const id = resolveEffort(db, ref);
    if (id) { const h = effortHit(db, id); if (h) return { one: h }; }
  }
  if (kinds.includes('item')) {
    const id = resolveItem(db, ref);
    if (id) {
      const survivor = survivorOf(db, 'tasks', id), t = db.prepare('SELECT id, title, effort_id, archived_at FROM tasks WHERE id = ?').get(survivor);
      if (t) return { one: { kind: 'item', id: t.id, title: t.title, effortId: t.effort_id } };
    }
    // A PR number or URL, or a ticket key, names the items that carry it.
    const prRef = pr || /^#?\d+$/.test(ref) || /github\.com\/.+\/pull\/\d+/.test(ref) || /^[\w.-]+\/[\w.-]+#\d+$/.test(ref);
    const key = prRef ? normalizePr(db, /^#?\d+$/.test(ref) ? ref.replace('#', '') : ref) : null;
    const hits = key ? findMatches(db, { pr: key }).exact : isTicketKey(ref.toUpperCase()) ? findMatches(db, { ticket: ticketKey(ref) }).exact : [];
    const live = hits.filter(h => h.type === 'item' && !h.survivor && h.state !== 'archived'), pool = live.length ? live : hits; // archived copies only when nothing else matches
    for (const h of pool) if (h.type === 'item' && !h.survivor) found.push({ kind: 'item', id: h.id, title: h.title, effortId: h.effortId, sub: `${h.kind || 'item'}${h.effortTitle ? ' on ' + h.effortTitle : ''}` });
    if (prRef && !key && /^#?\d+$/.test(ref)) {
      // A bare number matches the PR on whichever repo carries it.
      const n = ref.replace('#', '');
      for (const r of db.prepare("SELECT DISTINCT item_id FROM item_keys WHERE kind = 'pr' AND key LIKE ?").all('%#' + n)) {
        const t = db.prepare('SELECT id, title, effort_id, merged_into FROM tasks WHERE id = ?').get(r.item_id);
        if (t && !t.merged_into && !found.some(f => f.id === t.id)) found.push({ kind: 'item', id: t.id, title: t.title, effortId: t.effort_id, sub: 'pr' });
      }
    }
  }
  if (kinds.includes('effort') && !looksLikeCode(ref)) for (const e of findEfforts(db, ref, { limit: 6 })) found.push({ kind: 'effort', id: e.id, title: e.title, state: e.state });
  const seen = new Set(), list = found.filter(f => !seen.has(f.kind + f.id) && seen.add(f.kind + f.id));
  if (list.length === 1) return { one: list[0] };
  if (list.length) return { many: list.slice(0, 8).map(f => ({ kind: f.kind, id: f.id, label: f.title, sub: f.sub || (f.kind === 'effort' ? (f.state === 'open' ? 'effort' : `effort, ${f.state}`) : 'item') })) };
  return { none: true };
}

// ---- plan ----
const refCode = (db, kind, id) => { const r = db.prepare('SELECT code FROM card_codes WHERE card_id = ?').get(kind === 'effort' ? 'effort:' + id : id); return r ? r.code : id; };
const q = s => (/\s/.test(s) ? `"${s}"` : s);

// The plan for one line. kind: 'find' | 'op' | 'choose' | 'dialog' | 'chief' | 'error'. A plan that is an op carries `op` and `args` and a one-line `preview`.
export function planCommand(db, text) {
  const raw = String(text || '').trim();
  const p = parseCommand(raw);
  if (!p.verb) return { kind: 'chief', text: raw, preview: p.ask || !raw ? 'Send this to the chief. Nothing changes on the board.' : 'That is not a command the box knows. Send it to the chief instead? Nothing changes on the board.' };
  const err = error => ({ kind: 'error', error });
  // Several names: a list where each choice is the whole line again with that name's short code in its place.
  const choose = (what, many, rebuild) => ({ kind: 'choose', question: `Which ${what}?`, choices: many.map(m => ({ id: m.id, label: m.label, sub: m.sub, text: rebuild(refCode(db, m.kind, m.id)) })) });
  const one = (text2, opts, what, rebuild) => {
    const r = resolveRef(db, text2, opts);
    if (r.none) return { fail: err(`Nothing named "${text2}" (${/^[aeiou]/i.test(what) ? 'an' : 'a'} ${what}). Try find ${text2}.`) };
    if (r.many) return { fail: choose(what, r.many, rebuild) };
    return { it: r.one };
  };
  switch (p.verb) {
    case 'find': {
      if (!p.q) return err('find what? For example: find 17194');
      const m = isTicketKey(p.q.toUpperCase()) ? findMatches(db, { ticket: ticketKey(p.q) }) : findMatches(db, { title: p.q });
      const efforts = findEfforts(db, p.q, { limit: 8 }).map(e => ({ type: 'effort', id: e.id, title: e.title, state: e.state }));
      const items = [...m.exact, ...m.similar].filter(h => h.type === 'item').map(h => ({ type: 'item', id: h.id, title: h.title, effortId: h.effortId, effortTitle: h.effortTitle, state: h.state, how: h.how }));
      const numeric = /^#?\d+$/.test(p.q) ? resolveRef(db, p.q, { kinds: ['item'], pr: true }) : null;
      const extra = numeric && numeric.one ? [{ type: 'item', id: numeric.one.id, title: numeric.one.title, effortId: numeric.one.effortId, how: ['pr'] }] : numeric && numeric.many ? numeric.many.map(x => ({ type: 'item', id: x.id, title: x.label, how: ['pr'] })) : [];
      return { kind: 'find', q: p.q, efforts, items: [...extra, ...items].slice(0, 12), preview: `Search for "${p.q}"` };
    }
    case 'new': {
      if (!/[\p{L}\p{N}]/u.test(p.title)) return err('new effort "a title" needs a title.');
      const m = findMatches(db, { title: p.title });
      const hits = [...m.exact, ...m.similar];
      return { kind: 'op', op: 'create_effort', args: { title: p.title, create_new: true }, matches: hits.slice(0, 5).map(h => ({ type: h.type, id: h.id, title: h.title, state: h.state, how: h.how })), preview: `Create the effort "${p.title}"${hits.length ? ` (${hits.length} similar on the board: check them first; this still creates a new one)` : ''}` };
    }
    case 'move': {
      const a = one(p.ref, { kinds: ['item'], pr: p.kind === 'pr' }, p.kind || 'item', c => `move ${c} to ${q(p.to)}`);
      if (a.fail) return a.fail;
      const b = one(p.to, { kinds: ['effort'] }, 'effort', c => `move ${refCode(db, 'item', a.it.id)} to ${c}`);
      if (b.fail) return b.fail;
      const from = a.it.effortId ? (db.prepare('SELECT title FROM efforts WHERE id = ?').get(a.it.effortId) || {}).title : null;
      return { kind: 'op', op: 'move_item', args: { item: a.it.id, to: b.it.id }, preview: `Move "${a.it.title}" from ${from || 'no effort'} to ${b.it.title}` };
    }
    case 'split': {
      const a = one(p.ref, { kinds: ['effort'] }, 'effort', c => `split ${c} into ${p.titles.map(q).join(' and ')}`);
      if (a.fail) return a.fail;
      if (!p.titles.length) return err('split X into "New effort" needs the new effort\'s title.');
      return { kind: 'dialog', dialog: 'split', effort: a.it.id, titles: p.titles, preview: `Split ${a.it.title}: choose the items that move to "${p.titles[0]}"` };
    }
    case 'merge': {
      const a = one(p.ref, { kinds: ['effort', 'item'] }, 'card', c => `merge ${c} into ${q(p.into)}`);
      if (a.fail) return a.fail;
      const b = one(p.into, { kinds: [a.it.kind] }, a.it.kind, c => `merge ${refCode(db, a.it.kind, a.it.id)} into ${c}`);
      if (b.fail) return b.fail;
      if (a.it.id === b.it.id) return err('That is the same card on both sides.');
      return a.it.kind === 'effort'
        ? { kind: 'op', op: 'merge_efforts', args: { effort: a.it.id, into: b.it.id }, preview: `Merge the effort ${a.it.title} into ${b.it.title}: its items move, its code opens ${b.it.title}` }
        : { kind: 'op', op: 'merge_items', args: { item: a.it.id, into: b.it.id }, preview: `Merge the item "${a.it.title}" into "${b.it.title}": its code opens the survivor` };
    }
    case 'park': case 'archive': case 'unpark': {
      const a = one(p.ref, { kinds: ['effort'] }, 'effort', c => `${p.verb} ${c}${p.reason ? ' because ' + p.reason : ''}`);
      if (a.fail) return a.fail;
      const op = `${p.verb}_effort`, word = { park: 'Park', archive: 'Archive', unpark: 'Unpark' }[p.verb];
      return { kind: 'op', op, args: { effort: a.it.id, ...(p.reason ? { reason: p.reason } : {}) }, preview: `${word} ${a.it.title}${p.reason ? ': ' + p.reason : ''}` };
    }
    case 'restore': {
      const a = one(p.ref, { kinds: ['effort', 'item'] }, 'archived card', c => `restore ${c}`);
      if (a.fail) return a.fail;
      return a.it.kind === 'effort'
        ? { kind: 'op', op: 'restore_effort', args: { effort: a.it.id }, preview: `Restore ${a.it.title}: it is open again` }
        : { kind: 'op', op: 'restore_item', args: { item: a.it.id }, preview: `Restore "${a.it.title}"` };
    }
    case 'done': {
      const a = one(p.ref, { kinds: ['item'] }, 'item', c => `done ${c}`);
      if (a.fail) return a.fail;
      return { kind: 'op', op: 'mark_item_done', args: { item: a.it.id }, preview: `Mark "${a.it.title}" done` };
    }
    case 'rename': {
      const a = one(p.ref, { kinds: ['effort'] }, 'effort', c => `rename ${c} to ${q(p.title)}`);
      if (a.fail) return a.fail;
      return { kind: 'op', op: 'rename_effort', args: { effort: a.it.id, title: p.title }, preview: `Rename ${a.it.title} to "${p.title}"` };
    }
    case 'area': {
      const a = one(p.ref, { kinds: ['effort'] }, 'effort', c => `area ${c} ${p.area}`);
      if (a.fail) return a.fail;
      return { kind: 'op', op: 'set_area', args: { effort: a.it.id, area: p.area }, preview: `Set the area of ${a.it.title} to ${p.area}` };
    }
    case 'tag': {
      const a = one(p.ref, { kinds: ['effort'] }, 'effort', c => `tag ${c} ${p.tag}`);
      if (a.fail) return a.fail;
      return { kind: 'op', op: 'add_tag', args: { effort: a.it.id, tag: p.tag }, preview: `Tag ${a.it.title} with ${p.tag}` };
    }
    case 'attach': {
      const what = p.what.replace(/^(pr|ticket)\s+/i, ''), asPr = /^pr\s/i.test(p.what) || /^#?\d+$/.test(what) || /github\.com\/.+\/pull\/\d+/.test(what);
      const ticket = !asPr && isTicketKey(what.toUpperCase()) ? ticketKey(what) : null;
      const pr = asPr ? normalizePr(db, what.replace('#', '')) : null;
      if (!ticket && !pr) return err(asPr ? `"${what}" is not a PR the board can place (use owner/repo#number or the PR link).` : `"${what}" is not a ticket key or a PR. Try attach DLT-3511 to skills.`);
      const b = one(p.to, { kinds: ['effort', 'item'] }, 'effort or item', c => `attach ${q(p.what)} to ${c}`);
      if (b.fail) return b.fail;
      const key = ticket || pr;
      if (b.it.kind === 'item') return { kind: 'op', op: 'attach_key', args: { item: b.it.id, [ticket ? 'ticket' : 'pr']: key }, preview: `Attach ${key} to "${b.it.title}"` };
      return { kind: 'op', op: 'add_item', args: { effort: b.it.id, kind: ticket ? 'ticket' : 'pr', title: ticket ? key : `PR ${key}`, [ticket ? 'ticket' : 'pr']: key }, preview: `Add ${ticket ? 'the ticket' : 'PR'} ${key} to ${b.it.title}` };
    }
    default: return err('Unknown command.');
  }
}

// Runs a plan's operation as a person. `confirm` answers a "confirm" the operation asked for (an archive with open items, a merge across efforts).
// -> { ok, preview, ...result } or { ok: false, code, error } (a refusal, a choose or a confirm from the operation, in its own words).
export function runCommand(db, text, { confirm = false, actor = 'user', now } = {}) {
  const plan = planCommand(db, text);
  if (plan.kind !== 'op') return { ok: plan.kind !== 'error', ...plan };
  const r = runOp(db, { op: plan.op, args: { ...plan.args, ...(confirm ? { confirm: true } : {}), reason: plan.args.reason }, actor, actorKind: 'human', now });
  return { ...r, kind: 'result', preview: plan.preview };
}
