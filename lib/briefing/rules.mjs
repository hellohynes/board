// The two-level topic model's rules. Areas (broad) and projects (a piece of work inside one area) are rows of `topics` (kind area or
// project, parent = the project's area); what files a signal under them is rows of `topic_rules`. Both live in the board's database and
// are corrected there. briefing/topics.rules.json is only the seed (seedTopics) and the review copy (exportTopics); the stream importer
// never touches these tables.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SHARED_BRANCHES } from './refs.mjs';

export const SEED_FILE = fileURLToPath(new URL('../../briefing/topics.rules.json', import.meta.url));
// The rule kinds each level takes. An area can also hold streams that are not a project of their own.
export const KIND_RULES = { area: ['stream', 'repo', 'jira', 'alias'], project: ['stream', 'ticket', 'pr', 'branch', 'alias'] };
const SEED_LISTS = {
  area: [['streams', 'stream'], ['repos', 'repo'], ['jiraProjects', 'jira'], ['aliases', 'alias']],
  project: [['streams', 'stream'], ['tickets', 'ticket'], ['prs', 'pr'], ['branches', 'branch'], ['aliases', 'alias']],
};
const VALUE_FORMAT = {
  repo: [/^[\w.-]+\/[\w.-]+$/, 'org/repo'], jira: [/^[A-Z][A-Z0-9]+$/, 'a Jira project key such as DLT'], ticket: [/^[A-Z][A-Z0-9]+-\d+$/, 'a ticket key such as DLT-4007'],
  pr: [/^[\w.-]+\/[\w.-]+#\d+$/, 'org/repo#number'],
};
const ID_RE = /^[a-z0-9][a-z0-9-]*$/;

export class RulesError extends Error {
  constructor(problems) { super(problems.join('; ')); this.name = 'RulesError'; this.problems = problems; }
}

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
// One spelling per value, so the same fact is never two rows.
export function normalizeValue(kind, value) {
  const v = String(value ?? '').trim();
  if (kind === 'ticket' || kind === 'jira') return v.toUpperCase();
  if (kind === 'repo' || kind === 'pr') return v.toLowerCase();
  return v;
}

// ---- the model: [{ id, kind, name, parent, rules: [{ kind, value }] }], what both the seed file and the database are checked as ----
export function validateModel(model) {
  const p = [], byId = new Map(), streamOwner = new Map();
  for (const t of model.topics) {
    if (byId.has(t.id)) { p.push(`topic ${t.id} is listed twice`); continue; }
    byId.set(t.id, t);
  }
  for (const t of byId.values()) {
    if (!KIND_RULES[t.kind]) { p.push(`${t.id}: kind must be area or project`); continue; }
    if (!t.id.startsWith(`${t.kind}:`) || !ID_RE.test(t.id.slice(t.kind.length + 1))) p.push(`${t.id}: the id must be ${t.kind}:<lowercase-id>`);
    if (!String(t.name || '').trim()) p.push(`${t.id}: a name is required`);
    if (t.kind === 'area' && t.parent) p.push(`${t.id}: an area has no parent`);
    if (t.kind === 'project') {
      const parent = byId.get(t.parent);
      if (!t.parent || !parent || parent.kind !== 'area') p.push(`${t.id}: its area ${t.parent ? t.parent : '(none)'} does not exist`);
    }
    for (const r of t.rules) {
      if (!KIND_RULES[t.kind].includes(r.kind)) { p.push(`${t.id}: a ${t.kind} takes ${KIND_RULES[t.kind].join(', ')} rules, not ${r.kind}`); continue; }
      if (!r.value) { p.push(`${t.id}: an empty ${r.kind} rule`); continue; }
      const f = VALUE_FORMAT[r.kind];
      if (f && !f[0].test(r.value)) p.push(`${t.id}: ${r.kind} rule "${r.value}" must be ${f[1]}`);
      if (r.kind === 'branch' && SHARED_BRANCHES.has(r.value.toLowerCase())) p.push(`${t.id}: branch "${r.value}" is shared by every repo and can never match`);
      if (r.kind === 'stream') {
        if (streamOwner.has(r.value) && streamOwner.get(r.value) !== t.id) p.push(`stream ${r.value} is under both ${streamOwner.get(r.value)} and ${t.id}`);
        streamOwner.set(r.value, t.id);
      }
    }
  }
  return p;
}

export function readModel(db) {
  const topics = db.prepare("SELECT id, name, kind, parent FROM topics WHERE kind IN ('area', 'project') AND active = 1 ORDER BY rowid").all()
    .map(t => ({ ...t, rules: [] }));
  const byId = new Map(topics.map(t => [t.id, t]));
  for (const r of db.prepare('SELECT topic_id, kind, value FROM topic_rules ORDER BY rowid').all()) { const t = byId.get(r.topic_id); if (t) t.rules.push({ kind: r.kind, value: r.value }); }
  return { topics };
}

// ---- the seed file ----
export function seedToModel(seed) {
  const topics = [], problems = [];
  const list = (v, what) => { if (v == null) return []; if (!Array.isArray(v)) { problems.push(`${what} must be an array`); return []; } return v; };
  const take = (kind, entry, parent) => {
    if (!isObj(entry) || typeof entry.id !== 'string' || !entry.id) { problems.push(`a ${kind} needs an id`); return; }
    const rules = [];
    for (const [field, rk] of SEED_LISTS[kind]) {
      for (const v of list(entry[field], `${kind} ${entry.id}: ${field}`)) rules.push({ kind: rk, value: typeof v === 'string' ? normalizeValue(rk, v) : '' });
    }
    topics.push({ id: `${kind}:${entry.id}`, kind, name: typeof entry.name === 'string' ? entry.name.trim() : '', parent: parent === undefined ? null : parent, rules });
  };
  if (!isObj(seed)) return { model: { topics }, problems: ['the seed is not a JSON object'] };
  for (const a of list(seed.areas, 'areas')) take('area', a);
  for (const pr of list(seed.projects, 'projects')) take('project', pr, isObj(pr) && typeof pr.area === 'string' ? `area:${pr.area}` : null);
  return { model: { topics }, problems };
}
export function validateSeed(seed) {
  const { model, problems } = seedToModel(seed);
  return [...problems, ...validateModel(model)];
}
export const readSeed = (file = SEED_FILE) => JSON.parse(readFileSync(file, 'utf8'));

const tx = (db, fn) => {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch (e2) { /* none left */ } throw e; }
};

// Puts the seed into the database. Idempotent. A topic that is not there is added; one that is there keeps what a person set (its name
// and parent change only while its source is still 'seed'); weights are never touched; rows are never deleted. A stream the database
// already maps somewhere is left where it is. -> { topics: n added, rules: n added, skipped: [stream ids kept where they were] }
export function seedTopics(db, seed, { now = new Date() } = {}) {
  const problems = validateSeed(seed);
  if (problems.length) throw new RulesError(problems);
  const { model } = seedToModel(seed), at = new Date(now).toISOString();
  return tx(db, () => {
    const had = new Set(db.prepare('SELECT id FROM topics').all().map(r => r.id));
    const up = db.prepare(`INSERT INTO topics (id, name, kind, weight, source, active, created_at, updated_at, parent) VALUES (?, ?, ?, 1, 'seed', 1, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, kind = excluded.kind, parent = excluded.parent, active = 1, updated_at = excluded.updated_at
      WHERE topics.source = 'seed' AND (topics.name IS NOT excluded.name OR topics.kind IS NOT excluded.kind OR topics.parent IS NOT excluded.parent OR topics.active <> 1)`);
    const mapped = new Set(db.prepare("SELECT value FROM topic_rules WHERE kind = 'stream'").all().map(r => r.value));
    const ins = db.prepare('INSERT OR IGNORE INTO topic_rules (topic_id, kind, value) VALUES (?, ?, ?)');
    let topics = 0, rules = 0; const skipped = [];
    for (const t of model.topics) { up.run(t.id, t.name, t.kind, at, at, t.parent); if (!had.has(t.id)) topics += 1; }
    for (const t of model.topics) {
      for (const r of t.rules) {
        const exists = db.prepare('SELECT 1 FROM topic_rules WHERE topic_id = ? AND kind = ? AND value = ?').get(t.id, r.kind, r.value);
        if (exists) continue;
        if (r.kind === 'stream' && mapped.has(r.value)) { skipped.push(r.value); continue; }
        ins.run(t.id, r.kind, r.value); rules += 1; if (r.kind === 'stream') mapped.add(r.value);
      }
    }
    const after = validateModel(readModel(db));
    if (after.length) throw new RulesError(after);
    return { topics, rules, skipped };
  });
}

// The database state as a seed file (areas, then projects, in the order they were added).
export function exportTopics(db) {
  const { topics } = readModel(db), pick = (t, k) => t.rules.filter(r => r.kind === k).map(r => r.value);
  const strip = t => t.id.slice(t.kind.length + 1);
  return {
    areas: topics.filter(t => t.kind === 'area').map(t => ({ id: strip(t), name: t.name, repos: pick(t, 'repo'), jiraProjects: pick(t, 'jira'), aliases: pick(t, 'alias'), streams: pick(t, 'stream') })),
    projects: topics.filter(t => t.kind === 'project').map(t => ({ id: strip(t), name: t.name, area: t.parent.slice('area:'.length), streams: pick(t, 'stream'), tickets: pick(t, 'ticket'), prs: pick(t, 'pr'), branches: pick(t, 'branch'), aliases: pick(t, 'alias') })),
  };
}

// A review copy for a person, generated from the database: where every stream sits.
export function exportMarkdown(db) {
  const { topics } = readModel(db), byId = new Map(topics.map(t => [t.id, t]));
  const names = new Map(db.prepare('SELECT id, name FROM streams').all().map(r => [r.id, r.name]));
  const esc = s => String(s ?? '').replace(/\|/g, '\\|');
  const rows = [];
  for (const t of topics) for (const r of t.rules) if (r.kind === 'stream') {
    const area = t.kind === 'project' ? byId.get(t.parent) : t;
    rows.push({ stream: r.value, name: names.get(r.value) || '(not in the streams table)', area: area ? area.name : '?', project: t.kind === 'project' ? t.name : '-' });
  }
  rows.sort((a, b) => a.area.localeCompare(b.area) || a.project.localeCompare(b.project) || a.stream.localeCompare(b.stream));
  const out = [
    '# Topic model: where each stream sits',
    '',
    "Generated from the board's database by `node bin/briefing-ingest.mjs --export-topics --markdown <path>`. This is a review copy: do not edit it. Correct a mapping in the database (`POST /api/topics/rule`, or `--seed-topics` from an edited `briefing/topics.rules.json`), then export again.",
    '',
    `## Streams (${rows.length})`, '', '| Stream id | Stream name | Area | Project |', '| --- | --- | --- | --- |',
    ...rows.map(r => `| ${esc(r.stream)} | ${esc(r.name)} | ${esc(r.area)} | ${esc(r.project)} |`),
    '', '## Areas', '', '| Area | Repos | Jira projects | Aliases |', '| --- | --- | --- | --- |',
    ...topics.filter(t => t.kind === 'area').map(t => { const l = k => t.rules.filter(r => r.kind === k).map(r => r.value).join(', ') || '-'; return `| ${esc(t.name)} | ${esc(l('repo'))} | ${esc(l('jira'))} | ${esc(l('alias'))} |`; }),
    '', '## Projects', '', '| Project | Area | Tickets | PRs | Branches | Aliases |', '| --- | --- | --- | --- | --- | --- |',
    ...topics.filter(t => t.kind === 'project').map(t => { const l = k => t.rules.filter(r => r.kind === k).map(r => r.value).join(', ') || '-'; return `| ${esc(t.name)} | ${esc(byId.get(t.parent) ? byId.get(t.parent).name : '?')} | ${esc(l('ticket'))} | ${esc(l('pr'))} | ${esc(l('branch'))} | ${esc(l('alias'))} |`; }),
    '',
  ];
  return out.join('\n');
}

// Adds or removes one rule on an existing area or project. A stream already under another topic must be removed from it first.
// -> { topic, kind, value, changed }
export function setRule(db, { topic, kind, value, remove = false }) {
  const t = db.prepare("SELECT id, kind FROM topics WHERE id = ? AND kind IN ('area', 'project') AND active = 1").get(String(topic || ''));
  if (!t) throw new RulesError([`no area or project ${JSON.stringify(topic)}`]);
  if (!KIND_RULES[t.kind].includes(kind)) throw new RulesError([`a ${t.kind} takes ${KIND_RULES[t.kind].join(', ')} rules, not ${JSON.stringify(kind)}`]);
  const v = normalizeValue(kind, value);
  return tx(db, () => {
    const r = remove
      ? db.prepare('DELETE FROM topic_rules WHERE topic_id = ? AND kind = ? AND value = ?').run(t.id, kind, v)
      : db.prepare('INSERT OR IGNORE INTO topic_rules (topic_id, kind, value) VALUES (?, ?, ?)').run(t.id, kind, v);
    const problems = validateModel(readModel(db));
    if (problems.length) throw new RulesError(problems);
    return { topic: t.id, kind, value: v, changed: Number(r.changes) > 0 };
  });
}

// ---- compiling the database rules for filing ----
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A phrase counts anywhere in a text only when it is specific: two or more words, hyphenated, snake_case or CamelCase. One plain
// word ("beacon", "board") counts only as a conventional-commit scope: feat(beacon): ...
const specific = p => /[\s_-]/.test(p) || /[a-z][A-Z]/.test(p);
export const scopesOf = title => {
  const m = /^\s*[a-z]+\(([^)]+)\)!?:/i.exec(String(title || ''));
  return new Set(m ? m[1].toLowerCase().split(/[\s,]+/).filter(Boolean) : []);
};

// streamRefs: Map(stream id -> { tickets, prs, branches }) from the board's tasks (lib/briefing/filing.mjs streamRefsFromDb).
export function compileRules(db, { streamRefs = new Map() } = {}) {
  const topics = [];
  for (const t of readModel(db).topics) {
    const c = { id: t.id, kind: t.kind, name: t.name, parent: t.parent, tickets: new Set(), prs: new Set(), branches: new Set(), repos: new Set(), jira: new Set(), streamTickets: new Set(), streamPrs: new Set(), streamBranches: new Set(), phrases: [] };
    const aliases = [t.name, t.id.slice(t.kind.length + 1)];
    for (const r of t.rules) {
      if (r.kind === 'ticket') c.tickets.add(r.value.toUpperCase());
      else if (r.kind === 'pr') c.prs.add(r.value.toLowerCase());
      else if (r.kind === 'branch') c.branches.add(r.value.toLowerCase());
      else if (r.kind === 'repo') c.repos.add(r.value.toLowerCase());
      else if (r.kind === 'jira') c.jira.add(r.value.toUpperCase());
      else if (r.kind === 'alias') aliases.push(r.value);
      else if (r.kind === 'stream') {
        const s = streamRefs.get(r.value);
        if (s) { for (const x of s.tickets || []) c.streamTickets.add(x.toUpperCase()); for (const x of s.prs || []) c.streamPrs.add(x.toLowerCase()); for (const x of s.branches || []) if (!SHARED_BRANCHES.has(x.toLowerCase())) c.streamBranches.add(x.toLowerCase()); }
      }
    }
    const seen = new Set();
    for (const a of aliases) {
      const phrase = String(a || '').trim();
      if (phrase.length < 3 || seen.has(phrase.toLowerCase())) continue;
      seen.add(phrase.toLowerCase());
      c.phrases.push({ key: phrase.toLowerCase(), re: specific(phrase) ? new RegExp(`(?<![\\w-])${esc(phrase)}(?![\\w-])`, 'i') : null });
    }
    topics.push(c);
  }
  return { topics };
}
