// buildBriefing: the pure function from the board's state, the fetched inputs, the holding list and the topic map to the
// briefing object in CONTRACT section 4. No network and no file access: the same inputs and the same "now" give the same output.
import { makeContext } from './context.mjs';
import { needsYou } from './sections/needs.mjs';
import { schedule } from './sections/schedule.mjs';
import { people } from './sections/people.mjs';
import { milestones } from './sections/milestones.mjs';
import { pushing } from './sections/pushing.mjs';
import { holdingSection } from './sections/holding.mjs';
import { lastTwoWeeks } from './sections/lastweeks.mjs';
import { yearSection } from './year.mjs';
import { headline } from './headline.mjs';
import { summaryInput } from './summary.mjs';
import { sourceHealth } from './freshness.mjs';
import { isConnected, notConnectedLabels, sourceTable } from './inputs.mjs';
import { LIMITS, TZ } from './util.mjs';

const EMPTY = { needs_you: 'Nothing needs you right now', schedule: 'Nothing to prepare', people: 'Nobody is waiting on you', milestones: 'No milestones in the next 14 days', pushing: 'Nothing you touched in the last 5 days', holding: 'Nothing held', last_two_weeks: 'Nothing merged or closed in the last two weeks' };
const TITLES = { needs_you: 'Needs you', schedule: 'Schedule', people: 'People', milestones: 'Milestones in the next 14 days', pushing: "What I'm pushing on", holding: 'Holding for me', last_two_weeks: 'Last two weeks' };
// `own`: the section always has data (the board, the holding file). `any`: usable when at least one of these is connected.
// `labels`: every external source it reads, so "Not connected: ..." names what is missing.
const SPEC = {
  needs_you: { own: true, labels: ['github'] },
  schedule: { any: ['calendar'], labels: ['calendar', 'transcripts', 'slack', 'drive', 'confluence'] },
  people: { any: ['slack', 'github', 'linear', 'jira', 'drive', 'confluence'], labels: ['slack', 'github', 'linear', 'jira', 'drive', 'confluence'] },
  milestones: { any: ['linear', 'jira'], labels: ['linear', 'jira'] },
  pushing: { own: true, labels: ['github', 'slack', 'transcripts'] },
  holding: { own: true, labels: [] },
  last_two_weeks: { any: ['github', 'linear', 'jira'], labels: ['github', 'linear', 'jira'] },
};

function wrap(id, ctx, part) {
  const spec = SPEC[id];
  const usable = spec.own || spec.any.some(s => isConnected(ctx.inputs, s));
  const missing = notConnectedLabels(ctx.inputs, spec.labels);
  const base = { id, title: TITLES[id], notConnected: missing, emptyLine: null, rows: [], more: 0, grid: null };
  if (!usable) return { ...base, status: 'not_connected' };
  const rows = part.rows || [];
  return { ...base, status: rows.length ? 'ok' : 'empty', emptyLine: rows.length ? null : EMPTY[id], rows, more: part.more || 0, grid: part.grid || null };
}

// The briefing and, apart from it, the facts the written summary may use (lib/briefing/summary.mjs). The briefing object is the contract and
// has no key for them; only the server's summary writer reads them.
export const buildBriefing = args => buildBriefingParts(args).briefing;
export function buildBriefingParts({ state, inputs = {}, holding = [], topicMap = { generatedAt: null, topics: [] }, now = new Date(), tz = TZ, events = [], cardEvents = [], slackTeams = {}, runs = {}, read = {}, meetingKeywords = [] }) {
  const ctx = makeContext({ state, inputs, holding, topicMap, now, tz, events, meetingKeywords });
  const health = sourceHealth(inputs, runs, ctx.now.getTime());
  const needs = needsYou(ctx), sched = schedule(ctx), ppl = people(ctx, { slackTeams, read, health, skipPrs: new Set((ctx.data('github').reviewThreads || []).filter(t => !t.isResolved && !t.authorIsBot).map(t => `${t.repo}#${t.number}`.toLowerCase())) });
  const mile = milestones(ctx), push = pushing(ctx), hold = holdingSection(ctx), weeks = lastTwoWeeks(ctx);
  const sections = [wrap('needs_you', ctx, needs), wrap('schedule', ctx, sched), wrap('people', ctx, ppl), wrap('milestones', ctx, mile), wrap('pushing', ctx, push), wrap('holding', ctx, hold), wrap('last_two_weeks', ctx, weeks)];
  const needsSection = sections[0];
  const briefing = {
    generatedAt: ctx.now.toISOString(), tz, version: 1,
    headline: headline(ctx, { needs: needsSection, efforts: needs.efforts, meetings: ctx.meetings.all }),
    user: { firstName: ctx.userFirstName },
    sections,
    lastTwoWeeks: { orgs: weeks.orgs },
    year: yearSection(ctx),
    holding: hold.items,
    topicMap,
    sourceTable: sourceTable(inputs, runs),
    health,
    limits: { ...LIMITS },
  };
  return { briefing, summaryInput: summaryInput(ctx, { cardEvents }) };
}
