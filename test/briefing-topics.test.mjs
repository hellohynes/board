import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { openDb } from '../lib/db.mjs';
import { ingestEnvelope, searchSignals, parseSearch } from '../lib/briefing/store.mjs';
import { seedTopics, readSeed, validateSeed, validateModel, readModel, exportTopics, setRule, RulesError } from '../lib/briefing/rules.mjs';
import { refileAll } from '../lib/briefing/filing.mjs';
import { extractRefs } from '../lib/briefing/refs.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'brief-topics-'));
const INGEST = fileURLToPath(new URL('../bin/briefing-ingest.mjs', import.meta.url));
const run = args => spawnSync(process.execPath, [INGEST, ...args], { encoding: 'utf8' });

// A small world: five areas, projects that list a ticket, a PR, a branch, a stream and an alias.
export const SEED = {
  areas: [
    { id: 'dialtone', name: 'Dialtone', repos: ['dialpad/dialtone'], jiraProjects: ['DLT'], aliases: [], streams: [] },
    { id: 'ui-kits', name: 'UI Kits', repos: ['dialpad/dialpad-uikits'], jiraProjects: [], aliases: ['CallbarKit'], streams: [] },
    { id: 'dialpad', name: 'Dialpad', repos: ['dialpad/firespotter'], jiraProjects: ['DP'], aliases: [], streams: [] },
    { id: 'world-engine', name: 'World Engine', repos: [], jiraProjects: [], aliases: ['world-engine'], streams: [] },
    { id: 'beacon', name: 'Beacon', repos: [], jiraProjects: [], aliases: [], streams: [] },
  ],
  projects: [
    { id: 'resizable', name: 'Dialtone resizable', area: 'dialtone', streams: ['dialtone-resizable'], tickets: ['DLT-4050'], prs: [], branches: [], aliases: ['DtResizable'] },
    { id: 'tooltip', name: 'Dialtone tooltip', area: 'dialtone', streams: [], tickets: [], prs: ['dialpad/dialtone#1810'], branches: [], aliases: [] },
    { id: 'combobox', name: 'Dialtone combobox', area: 'dialtone', streams: [], tickets: [], prs: [], branches: ['jh/combobox-refresh'], aliases: [] },
    { id: 'edit-hours', name: 'Edit hours popover', area: 'dialpad', streams: [], tickets: [], prs: [], branches: [], aliases: [] },
    { id: 'data-model', name: 'Data Model', area: 'world-engine', streams: ['data-model'], tickets: ['DDT-2606'], prs: [], branches: [], aliases: [] },
  ],
};
const clone = v => JSON.parse(JSON.stringify(v));
const env = (source, kind, items, fetchedAt = '2026-12-09T15:00:00.000Z') => ({ source, status: 'connected', fetchedAt, orgs: ['dialpad'], data: { [kind]: items } });
function store(seed = SEED) {
  const dir = tmp(), db = openDb(join(dir, 'board.db'));
  seedTopics(db, seed);
  return { dir, db, file: join(dir, 'board.db') };
}
const filing = (db, title) => db.prepare('SELECT t.topic_id AS id, t.why FROM signal_topics t JOIN signals g ON g.id = t.signal_id WHERE g.title = ? ORDER BY t.score DESC, t.topic_id').all(title).map(r => ({ ...r }));
const refsOf = (db, title) => db.prepare('SELECT r.kind, r.value FROM signal_refs r JOIN signals g ON g.id = r.signal_id WHERE g.title = ? ORDER BY r.kind, r.value').all(title).map(r => [r.kind, r.value]);

test('refs are pulled from a PR, a Jira ticket and a Slack message, and shared branches and look-alike keys are not refs', () => {
  const { db } = store();
  ingestEnvelope(db, env('github', 'mergedPrs', [{ org: 'dialpad', repo: 'dialpad/Dialtone', number: 1900, title: 'fix(vue): DLT-4050 trade space, UTF-8 safe', url: 'https://github.com/dialpad/dialtone/pull/1900', branch: 'jh/DLT-4051-trade', author: 'Sam Lee' }, { org: 'dialpad', repo: 'dialpad/dialtone', number: 1901, title: 'chore: on main', branch: 'main' }]));
  ingestEnvelope(db, env('jira', 'assigned', [{ org: 'dialpad', key: 'DLT-4007', title: 'Tooltip stays open', assignee: 'Ana Lee', text: 'blocked by DDT-12, see dialpad/design#77' }]));
  ingestEnvelope(db, env('slack', 'items', [{ org: 'dialpad', channel: '#x', text: 'ping about DLT-4007 and https://github.com/dialpad/dialtone/pull/1810', fromName: 'Sam Lee' }]));
  assert.deepEqual(refsOf(db, 'fix(vue): DLT-4050 trade space, UTF-8 safe'), [['branch', 'jh/DLT-4051-trade'], ['person', 'Sam Lee'], ['pr', 'dialpad/dialtone#1900'], ['repo', 'dialpad/dialtone'], ['ticket', 'DLT-4050'], ['ticket', 'DLT-4051']]);
  assert.deepEqual(refsOf(db, 'chore: on main').filter(([k]) => k === 'branch'), [], 'main is shared by every repo');
  assert.deepEqual(refsOf(db, 'Tooltip stays open'), [['person', 'Ana Lee'], ['pr', 'dialpad/design#77'], ['repo', 'dialpad/design'], ['ticket', 'DDT-12'], ['ticket', 'DLT-4007']]);
  const slack = db.prepare("SELECT g.id FROM signals g WHERE g.source = 'slack'").get().id;
  assert.deepEqual(db.prepare('SELECT kind, value FROM signal_refs WHERE signal_id = ? ORDER BY kind, value').all(slack).map(r => [r.kind, r.value]), [['person', 'Sam Lee'], ['pr', 'dialpad/dialtone#1810'], ['repo', 'dialpad/dialtone'], ['ticket', 'DLT-4007']]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM signal_topics WHERE topic_id LIKE 'repo:%' OR topic_id LIKE 'jira:%'").get().n, 0, 'a repo or a Jira key is a fact, not a bucket');
});

test('a ticket a project lists files the project (project-ref) and its area (area-via-project)', () => {
  const { db } = store();
  ingestEnvelope(db, env('slack', 'items', [{ org: 'dialpad', channel: '#x', text: 'DDT-2606 is ready for review', fromName: 'Sam' }, { org: 'dialpad', channel: '#x', text: 'DLT-4050 is ready for review', fromName: 'Sam' }]));
  const rows = db.prepare('SELECT g.text, t.topic_id AS id, t.why FROM signals g JOIN signal_topics t ON t.signal_id = g.id ORDER BY g.id, t.score DESC, t.topic_id').all().map(r => [r.text.slice(0, 3), r.id, r.why]);
  assert.deepEqual(rows, [['DDT', 'project:data-model', 'project-ref'], ['DDT', 'area:world-engine', 'area-via-project'], ['DLT', 'project:resizable', 'project-ref'], ['DLT', 'area:dialtone', 'area-jira']],
    'DLT is also the Dialtone area key, so that area is named by the stronger area-jira rule');
});

test('an area reached only through its repo files the area (area-repo) and no project', () => {
  const { db } = store();
  ingestEnvelope(db, env('github', 'mergedPrs', [{ org: 'dialpad', repo: 'dialpad/dialpad-uikits', number: 9, title: 'chore: bump deps' }]));
  assert.deepEqual(filing(db, 'chore: bump deps'), [{ id: 'area:ui-kits', why: 'area-repo' }]);
});

test('a project reached through a Jira-less ticket, a PR, a branch or an alias also files its area, with the rule that matched', () => {
  const { db } = store();
  ingestEnvelope(db, env('slack', 'items', [{ org: 'dialpad', channel: '#x', text: 'DLT-4050 only', fromName: 'A' }]));
  ingestEnvelope(db, env('github', 'mergedPrs', [
    { org: 'dialpad', repo: 'dialpad/dialtone', number: 1810, title: 'a pr the tooltip project lists' },
    { org: 'dialpad', repo: 'someone/else', number: 4, title: 'a branch the combobox project lists', branch: 'jh/combobox-refresh' },
    { org: 'dialpad', repo: 'someone/else', number: 5, title: 'chore: the Data Model spec' },
    { org: 'dialpad', repo: 'someone/else', number: 6, title: 'feat(beacon, world-engine): shared texts' },
  ]));
  assert.deepEqual(filing(db, 'a pr the tooltip project lists'), [{ id: 'project:tooltip', why: 'project-ref' }, { id: 'area:dialtone', why: 'area-repo' }]);
  assert.deepEqual(filing(db, 'a branch the combobox project lists'), [{ id: 'project:combobox', why: 'project-ref' }, { id: 'area:dialtone', why: 'area-via-project' }]);
  assert.deepEqual(filing(db, 'chore: the Data Model spec'), [{ id: 'project:data-model', why: 'project-alias' }, { id: 'area:world-engine', why: 'area-via-project' }]);
  assert.deepEqual(filing(db, 'feat(beacon, world-engine): shared texts'), [{ id: 'area:beacon', why: 'area-alias' }, { id: 'area:world-engine', why: 'area-alias' }], 'a commit scope names an area even as one plain word');
});

test('generic words, shared branches and a loose mention file nothing', () => {
  const { db } = store();
  ingestEnvelope(db, env('slack', 'items', [
    { org: 'dialpad', channel: '#x', text: 'resizable tooltip combobox beacon dialtone world data and model, edit and hours, kits', fromName: 'A' },
    { org: 'dialpad', channel: '#x', text: 'the beacon team and the engine for the world', fromName: 'B' },
  ]));
  ingestEnvelope(db, env('github', 'mergedPrs', [{ org: 'dialpad', repo: 'someone/else', number: 8, title: 'chore: sync', branch: 'staging' }]));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM signal_topics').get().n, 0);
});

test('there is no cap: a signal that names four projects gets all four and their areas', () => {
  const { db } = store();
  ingestEnvelope(db, env('github', 'mergedPrs', [{ org: 'dialpad', repo: 'someone/else', number: 1810, title: 'DLT-4050 with dialpad/dialtone#1810 and the Edit hours popover and the Data Model', branch: 'jh/combobox-refresh' }]));
  const got = filing(db, 'DLT-4050 with dialpad/dialtone#1810 and the Edit hours popover and the Data Model');
  const ids = got.map(r => r.id);
  for (const id of ['project:resizable', 'project:tooltip', 'project:combobox', 'project:edit-hours', 'project:data-model', 'area:dialtone', 'area:dialpad', 'area:world-engine']) assert.ok(ids.includes(id), id);
  assert.ok(got.length > 4);
  assert.deepEqual(got.filter(r => r.id === 'area:dialpad'), [{ id: 'area:dialpad', why: 'area-via-project' }]);
});

test('the validator rejects a project whose area does not exist, a stream under two projects, a shared branch and a bad value', () => {
  const bad = clone(SEED);
  bad.projects[0].area = 'nowhere';
  assert.ok(validateSeed(bad).some(p => /project:resizable: its area area:nowhere does not exist/.test(p)));
  const twice = clone(SEED);
  twice.projects[1].streams = ['dialtone-resizable'];
  assert.ok(validateSeed(twice).some(p => /stream dialtone-resizable is under both project:resizable and project:tooltip/.test(p)));
  const shared = clone(SEED); shared.projects[2].branches = ['main']; shared.projects[0].tickets = ['4050'];
  const problems = validateSeed(shared);
  assert.ok(problems.some(p => /branch "main" is shared/.test(p)) && problems.some(p => /ticket rule "4050"/.test(p)));
  assert.deepEqual(validateSeed(SEED), []);
  // The same checks run on the rows of the database.
  const { db } = store();
  db.prepare("UPDATE topics SET parent = 'area:ghost' WHERE id = 'project:tooltip'").run();
  db.prepare("INSERT INTO topic_rules (topic_id, kind, value) VALUES ('project:tooltip', 'stream', 'dialtone-resizable')").run();
  const rows = validateModel(readModel(db));
  assert.ok(rows.some(p => /project:tooltip: its area area:ghost does not exist/.test(p)) && rows.some(p => /stream dialtone-resizable is under both/.test(p)));
  assert.throws(() => seedTopics(openDb(':memory:'), bad), RulesError);
});

test('the committed seed is valid and every stream it lists is listed once', () => {
  const seed = readSeed();
  assert.deepEqual(validateSeed(seed), []);
  const names = seed.areas.map(a => a.name);
  for (const n of ['Dialtone', 'Beacon', 'Studio', 'Dialpad', 'Dialpad Meetings', 'UI Kits', 'World Engine', 'Callouts', 'Ada Byron', 'Config Agent', 'Board', 'Company skills', 'Project skills', 'Dialtone MCP', 'Personal skills']) assert.ok(names.includes(n), n);
  assert.ok(!names.includes('Firespotter'));
});

test('seeding is idempotent, keeps what a person changed and never touches weights; export gives the seed back', () => {
  const { db } = store();
  db.prepare("UPDATE topics SET weight = 3 WHERE id = 'area:dialtone'").run();
  setRule(db, { topic: 'project:resizable', kind: 'ticket', value: 'dlt-9999' });
  setRule(db, { topic: 'project:resizable', kind: 'stream', value: 'dialtone-resizable', remove: true });
  setRule(db, { topic: 'project:tooltip', kind: 'stream', value: 'dialtone-resizable' }); // a human moved the stream
  const again = seedTopics(db, SEED);
  assert.deepEqual([again.topics, again.rules, again.skipped], [0, 0, ['dialtone-resizable']], 'a stream the database maps elsewhere is not pulled back');
  assert.equal(db.prepare("SELECT weight FROM topics WHERE id = 'area:dialtone'").get().weight, 3);
  const out = exportTopics(db);
  assert.deepEqual(out.projects.find(p => p.id === 'tooltip').streams, ['dialtone-resizable']);
  assert.ok(out.projects.find(p => p.id === 'resizable').tickets.includes('DLT-9999'));
  assert.equal(out.areas.length, SEED.areas.length);
  assert.throws(() => setRule(db, { topic: 'project:resizable', kind: 'stream', value: 'dialtone-resizable' }), /under both/);
  assert.throws(() => setRule(db, { topic: 'area:dialtone', kind: 'ticket', value: 'DLT-1' }), /takes stream, repo, jira, alias/);
  assert.throws(() => setRule(db, { topic: 'project:nope', kind: 'alias', value: 'x y' }), /no area or project/);
});

test('a stream the rules map brings in its tasks, PRs and branches from the board', () => {
  const { db } = store();
  db.prepare("INSERT INTO streams (id, name, grp, data) VALUES ('data-model', 'Prototype data model', 'Dialpad', '{}')").run();
  db.prepare("INSERT INTO tasks (id, stream_id, title, ref, branch) VALUES ('t1', 'data-model', 'card', 'DDT-2700', 'jh/dm-spec')").run();
  db.prepare("INSERT INTO prs (task_id, repo, n) VALUES ('t1', 'dialpad/design', 551)").run();
  ingestEnvelope(db, env('slack', 'items', [{ org: 'dialpad', channel: '#x', text: 'about DDT-2700', fromName: 'A' }, { org: 'dialpad', channel: '#y', text: 'dialpad/design#551 landed', fromName: 'A' }]));
  const rows = db.prepare("SELECT g.text, t.topic_id AS id, t.why FROM signals g JOIN signal_topics t ON t.signal_id = g.id ORDER BY g.id, t.score DESC").all().map(r => [r.text.slice(0, 5), r.id, r.why]);
  assert.deepEqual(rows, [['about', 'project:data-model', 'project-ref'], ['about', 'area:world-engine', 'area-via-project'], ['dialp', 'project:data-model', 'project-ref'], ['dialp', 'area:world-engine', 'area-via-project']]);
});

test('--refile files every signal again, removes the old repo: and jira: rows, rebuilds refs, and a second run changes nothing', () => {
  const { db, file } = store();
  ingestEnvelope(db, env('github', 'mergedPrs', [{ org: 'dialpad', repo: 'dialpad/dialtone', number: 1900, title: 'fix(vue): DLT-4050 trade space', url: 'https://github.com/dialpad/dialtone/pull/1900', author: 'Sam' }, { org: 'dialpad', repo: 'dialpad/dialtone', number: 1901, title: 'chore: unrelated' }]));
  ingestEnvelope(db, env('github', 'mergedPrs', [{ org: 'dialpad', repo: 'someone/else', number: 5, title: 'chore: nothing here' }], '2026-12-09T16:00:00.000Z')); // the first two are now history
  db.exec("INSERT INTO topics (id, name, kind, source) VALUES ('repo:dialpad/dialtone', 'dialpad/dialtone', 'repo', 'derived'), ('jira:DLT', 'DLT', 'ticket', 'derived')");
  db.exec("INSERT INTO signal_topics (signal_id, topic_id, score, why) VALUES (1, 'repo:dialpad/dialtone', 0.3, 'pr'), (1, 'jira:DLT', 0.3, 'ticket'), (3, 'stream:old', 5, NULL)");
  db.exec('DELETE FROM signal_refs');
  const snap = () => ({ t: db.prepare('SELECT signal_id, topic_id, score, why FROM signal_topics ORDER BY 1, 2').all().map(r => ({ ...r })), r: db.prepare('SELECT * FROM signal_refs ORDER BY 1, 2, 3').all().map(r => ({ ...r })) });
  const r = refileAll(db);
  assert.deepEqual([r.signals, r.filed, r.unfiled], [3, 2, 1]);
  assert.deepEqual(r.removed, { old: 3, repo: 1, jira: 1 });
  assert.ok(r.refs.ticket >= 1 && r.refs.pr >= 3 && r.refs.person === 1);
  assert.equal(r.areas.length, SEED.areas.length);
  const once = snap();
  assert.ok(once.t.every(x => /^(area|project):/.test(x.topic_id)), 'only area and project rows are left');
  assert.deepEqual(refileAll(db).removed, { old: 0, repo: 0, jira: 0 });
  assert.deepEqual(snap(), once);
  const cli = run(['--db', file, '--refile']);
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /signals 3, filed 2, unfiled 1/); assert.match(cli.stdout, /rows per area:/); assert.match(cli.stdout, /refs: ticket \d+, pr \d+/); assert.match(cli.stdout, /old-model rows removed: 0/);
});

test('a failure while filing is logged and never fails the ingest', () => {
  const { db } = store(), logged = [];
  db.exec('DROP TABLE signal_topics');
  const r = ingestEnvelope(db, env('github', 'mergedPrs', [{ org: 'dialpad', repo: 'dialpad/dialtone', number: 1, title: 'x' }]), { log: (...a) => logged.push(a.join(' ')) });
  assert.equal(r.rows, 1); assert.equal(db.prepare('SELECT COUNT(*) AS n FROM signals').get().n, 1);
  assert.equal(logged.length, 1); assert.match(logged[0], /signal filing failed/);
});

test('--seed-topics and --export-topics work from the command line', () => {
  const dir = tmp(), db = join(dir, 'board.db'), seed = join(dir, 'seed.json'), out = join(dir, 'out.json'), md = join(dir, 'map.md');
  writeFileSync(seed, JSON.stringify(SEED));
  const a = run(['--db', db, '--seed-topics', '--seed', seed]);
  assert.equal(a.status, 0, a.stderr); assert.match(a.stdout, /seeded topics: 10 added, \d+ rules added/);
  assert.match(run(['--db', db, '--seed-topics', '--seed', seed]).stdout, /0 added, 0 rules added/);
  assert.equal(run(['--db', db, '--export-topics', '--out', out, '--markdown', md]).status, 0);
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).areas.map(x => x.id), SEED.areas.map(x => x.id));
  assert.match(readFileSync(md, 'utf8'), /^# Topic model[\s\S]*review copy: do not edit it/);
  const badSeed = join(dir, 'bad.json'); writeFileSync(badSeed, JSON.stringify({ areas: [], projects: [{ id: 'p', name: 'P', area: 'none' }] }));
  const bad = run(['--db', db, '--seed-topics', '--seed', badSeed]);
  assert.equal(bad.status, 1); assert.match(bad.stderr, /topic rules refused: .*does not exist/);
});

test('parseSearch pulls typed filters out of the text and leaves everything else alone', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  assert.deepEqual(parseSearch('tooltip ticket:dlt-4007 from:"Ana Lee" in:slack since:7d', { now }), {
    text: 'tooltip', filters: { refs: [{ kind: 'ticket', value: 'DLT-4007' }, { kind: 'person', value: 'Ana Lee' }], source: 'slack', topic: null, since: '2026-12-03T12:00:00.000Z' } });
  assert.deepEqual(parseSearch('pr:dialpad/Dialtone#1900 pr:https://github.com/dialpad/dialtone/pull/12 repo:Dialpad/Design branch:jh/x person:sam in:"UI Kits" since:2026-12-01', { now }).filters,
    { refs: [{ kind: 'pr', value: 'dialpad/dialtone#1900' }, { kind: 'pr', value: 'dialpad/dialtone#12' }, { kind: 'repo', value: 'dialpad/design' }, { kind: 'branch', value: 'jh/x' }, { kind: 'person', value: 'sam' }], source: null, topic: 'UI Kits', since: '2026-12-01' });
  assert.deepEqual(parseSearch('"config agent" notes', { now }), { text: '"config agent" notes', filters: { refs: [], source: null, topic: null, since: null } }, 'a quoted phrase stays text');
  assert.equal(parseSearch('ticket: pr:oops since:soon xfrom:a a:b foo', { now }).text, 'ticket: pr:oops since:soon xfrom:a a:b foo', 'a filter that cannot be read is text');
  assert.equal(parseSearch('', { now }).text, ''); assert.equal(parseSearch(undefined, { now }).filters.refs.length, 0);
  assert.equal(parseSearch('since:24h', { now }).filters.since, '2026-12-09T12:00:00.000Z'); assert.equal(parseSearch('since:2w', { now }).filters.since, '2026-11-26T12:00:00.000Z');
});

test('search filters by ref (all must hold), with or without text, and a hit carries its refs and topics with kind, parent and why', () => {
  const { db } = store();
  ingestEnvelope(db, env('github', 'mergedPrs', [
    { org: 'dialpad', repo: 'dialpad/dialtone', number: 1900, title: 'fix(vue): DLT-4050 trade space', url: 'https://github.com/dialpad/dialtone/pull/1900', author: 'Sam Lee', at: '2026-12-09T10:00:00Z' },
    { org: 'dialpad', repo: 'dialpad/dialtone', number: 1901, title: 'fix(vue): DLT-4051 trade more space', author: 'Ana Lee', at: '2026-12-09T11:00:00Z' }]));
  const byTicket = searchSignals(db, 'trade', { refs: [{ kind: 'ticket', value: 'DLT-4050' }] });
  assert.deepEqual(byTicket.map(r => r.title), ['fix(vue): DLT-4050 trade space']);
  assert.deepEqual(byTicket[0].topics, [{ id: 'project:resizable', name: 'Dialtone resizable', kind: 'project', parent: 'area:dialtone', why: 'project-ref' }, { id: 'area:dialtone', name: 'Dialtone', kind: 'area', parent: null, why: 'area-repo' }]);
  assert.ok(byTicket[0].refs.some(r => r.kind === 'pr' && r.value === 'dialpad/dialtone#1900'));
  assert.deepEqual(searchSignals(db, '', { refs: [{ kind: 'repo', value: 'dialpad/dialtone' }] }).map(r => r.title), ['fix(vue): DLT-4051 trade more space', 'fix(vue): DLT-4050 trade space'], 'no text: newest first');
  assert.deepEqual(searchSignals(db, '', { refs: [{ kind: 'repo', value: 'dialpad/dialtone' }, { kind: 'person', value: 'ana lee' }] }).map(r => r.title), ['fix(vue): DLT-4051 trade more space'], 'every ref must hold, names ignore case');
  assert.deepEqual(searchSignals(db, '', {}), []);
  assert.deepEqual(extractRefs({ title: 'x', payload: '{bad' }), []);
});
