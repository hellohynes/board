// Shared by the briefing tests: the fixture world (board state, inputs, holding) and a fixed "now" of 2026-12-09 10:00 in New York.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { loadInputsFrom } from '../lib/briefing/inputs.mjs';
import { buildTopicMap } from '../lib/briefing/topicmap.mjs';
import { buildBriefing } from '../lib/briefing/build.mjs';

export const FIX = fileURLToPath(new URL('./fixtures/briefing/', import.meta.url));
export const NOW = new Date('2026-12-09T15:00:00Z');
const read = f => JSON.parse(readFileSync(join(FIX, f), 'utf8'));
export const clone = v => JSON.parse(JSON.stringify(v));
export const fixtureState = () => read('state.json');
export const fixtureHolding = () => read('holding.json');
export const fixtureInputs = () => clone(loadInputsFrom(join(FIX, 'inputs')));
export function fixtureBuild({ state = fixtureState(), inputs = fixtureInputs(), holding = fixtureHolding(), now = NOW, topicMap = buildTopicMap(state, { now }), events = [], read = {}, runs = {}, meetingKeywords = [] } = {}) {
  return buildBriefing({ state, inputs, holding, topicMap, now, events, read, runs, meetingKeywords });
}
export const section = (b, id) => b.sections.find(s => s.id === id);
