import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildTopicMap, resolveTopic, topicName, mergeOverrides, writeTopicMap } from '../lib/briefing/topicmap.mjs';
import { fixtureState, NOW } from './briefing-helpers.mjs';

test('names are my name for the work: org prefix gone, proper nouns kept, lower case otherwise', () => {
  assert.equal(topicName('Ada config agent', { ada: true }), 'config agent');
  assert.equal(topicName('Ada react19', { ada: true }), 'react19');
  assert.equal(topicName('Dialtone kpis'), 'Dialtone kpis');
  assert.equal(topicName('NotifyKit sidebar'), 'NotifyKit sidebar');
  assert.equal(topicName('Notification kit'), 'notification kit');
  assert.equal(topicName('Ryte (paused)'), 'Ryte');
  assert.equal(topicName('ask-ada-surface'), 'ask ada surface');
  assert.equal(topicName('Local Setup Guide'), 'local setup guide');
});

test('the map holds each stream once with its tickets, PRs, branches, terminals and cards; personal streams are left out', () => {
  const map = buildTopicMap(fixtureState(), { now: NOW });
  assert.deepEqual(map.topics.map(t => t.id), ['ada-config-agent', 'notification-kit', 'dialtone-resizable', 'ada-react19']);
  const cfg = map.topics[0];
  assert.equal(cfg.name, 'config agent'); assert.equal(cfg.org, 'ada'); assert.equal(cfg.streamId, 'ada-config-agent');
  assert.deepEqual(cfg.tickets, ['AGI-7561']);
  assert.deepEqual(cfg.prs, ['adasupport/monorepo#15256']);
  assert.deepEqual(cfg.branches, ['jh/AGI-7561-ga-announcement']);
  assert.deepEqual(cfg.terminals, ['t1jm', 'lead-config']);
  assert.deepEqual(cfg.cards, ['decision:2026-12-09/chat-organization-r7', 'cfg-task-1']);
  assert.ok(cfg.aliases.includes('Ada config agent') && cfg.aliases.includes('ada-config-agent'));
  assert.equal(map.topics.find(t => t.id === 'notification-kit').org, 'dialpad');
  assert.ok(!map.topics.some(t => t.id === 'board' || t.id === 'other'));
});

test('resolveTopic finds the topic from a card, ticket, PR, branch, terminal or words; an unknown handle is null', () => {
  const map = buildTopicMap(fixtureState(), { now: NOW });
  const id = q => (resolveTopic(map, q) || {}).id;
  assert.equal(id({ cardId: 'cfg-task-1' }), 'ada-config-agent');
  assert.equal(id({ ticket: 'agi-7561' }), 'ada-config-agent');
  assert.equal(id({ pr: 'dialpad/dialtone#1800' }), 'dialtone-resizable');
  assert.equal(id({ pr: 'https://github.com/dialpad/dialtone/pull/1800' }), 'dialtone-resizable');
  assert.equal(id({ branch: 'chore/NO-JIRA-resizable-neighbor' }), 'dialtone-resizable');
  assert.equal(id({ branch: 'jh/AGI-7561-something-new' }), 'ada-config-agent', 'a branch naming a known ticket resolves by the ticket');
  assert.equal(id({ terminal: 'lead-config' }), 'ada-config-agent');
  assert.equal(id({ text: 'Config Agent Sync' }), 'ada-config-agent');
  assert.equal(id({ text: 'thoughts on AGI-7561 launch' }), 'ada-config-agent');
  assert.equal(id({ text: 'the notification kit adapter' }), 'notification-kit');
  assert.equal(id({ text: 'lunch with a friend' }), undefined);
  assert.equal(resolveTopic(map, { cardId: 'nope', pr: 'x/y#1' }), null);
});

test('overrides win: a name replaces the name, lists are added to, an unknown id adds a topic; the generated map is not changed', () => {
  const gen = buildTopicMap(fixtureState(), { now: NOW });
  const merged = mergeOverrides(gen, { topics: [
    { id: 'notification-kit', name: 'NotifyKit', aliases: ['Noto adapter'], tickets: ['DP-220992'] },
    { id: 'hiring', name: 'hiring loop', aliases: ['interviews'] },
  ] });
  const nk = merged.topics.find(t => t.id === 'notification-kit');
  assert.equal(nk.name, 'NotifyKit'); assert.equal(nk.source, 'override');
  assert.ok(nk.aliases.includes('Noto adapter') && nk.aliases.includes('notification kit'), 'the old name keeps resolving');
  assert.equal(resolveTopic(merged, { ticket: 'DP-220992' }).id, 'notification-kit');
  assert.equal(resolveTopic(merged, { text: 'the Noto adapter' }).id, 'notification-kit');
  assert.equal(resolveTopic(merged, { text: 'plan the interviews' }).name, 'hiring loop');
  assert.equal(gen.topics.find(t => t.id === 'notification-kit').name, 'notification kit');
});

test('the generated map is written atomically to the file asked for', () => {
  const dir = mkdtempSync(join(tmpdir(), 'brief-map-')), file = join(dir, 'briefing-topic-map.json');
  const map = buildTopicMap(fixtureState(), { now: NOW });
  writeTopicMap(file, map);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), JSON.parse(JSON.stringify(map)));
});

test('a PR title finds its effort by its ticket (also as an alias), or by the one effort its scope names', () => {
  const map = buildTopicMap(fixtureState(), { now: NOW });
  const id = title => (resolveTopic(map, { text: title, title }) || {}).id;
  assert.equal(id('fix(resizable-panels): lay out the handle'), 'dialtone-resizable', 'the scope names the effort');
  assert.equal(id('fix(vue): lay out the handle'), undefined, 'a scope no effort owns resolves to nothing');
  const merged = mergeOverrides(map, { topics: [{ id: 'dialtone-resizable', aliases: ['DLT-4008'] }] });
  assert.equal(resolveTopic(merged, { text: 'fix(combobox): DLT-4008 lay out chips' }).id, 'dialtone-resizable', 'an alias that is a ticket key catches PR titles holding it');
});

test('agent accounts are a list in the overrides; the Ada auto-review accounts are agents by default', () => {
  const defaults = ['konomith', 'danilredko-ada', 'avukadin'];
  const map = buildTopicMap(fixtureState(), { now: NOW });
  assert.deepEqual(mergeOverrides(map, null).agentLogins, defaults);
  assert.deepEqual(mergeOverrides(map, { topics: [] }).agentLogins, defaults);
  assert.deepEqual(mergeOverrides(map, { agentLogins: ['konomith', 'my-bot'], topics: [{ id: 'x', name: 'x thing' }] }).agentLogins, ['konomith', 'my-bot']);
});
