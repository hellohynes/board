// Small cards for agent terminals. Which column a card is in is decided in lib/placement.mjs; this file only says which terminals are agents.
import { placeAgentTerminal } from './placement.mjs';
export const AGENT_NAME = /^(lead|worker|builder|prep|review|researcher)-/;
const SIX_HOURS = 6 * 3600e3;

// Terminals that get their own small card: named like an agent, live, and not done for more than six hours.
// terminals: [{ address, name, state, status, title, since (ms), cwd }]
export function selectAgents(terminals, now = Date.now()) {
  return terminals.filter(t => (AGENT_NAME.test(t.name || '') || t.registered) && t.state === 'live' && !(t.status === 'done' && t.since && now - t.since > SIX_HOURS));
}

function streamFor(t, streams) {
  if (t.registered && t.effort && streams.some(s => s.id === t.effort)) return t.effort; // registered with start_effort: the effort it named
  const lead = streams.find(s => s.lead && s.lead.terminal === t.address); if (lead) return lead.id;
  const rest = (t.name || '').replace(AGENT_NAME, '');
  for (const s of [...streams].sort((a, b) => b.id.length - a.id.length)) for (const key of [s.id, s.slug]) if (key && (rest === key || rest.startsWith(key + '-'))) return s.id;
  return 'other';
}

export function agentCards(terminals, handCards, streams, now = Date.now()) {
  const taken = new Set(handCards.map(c => c.terminal).filter(Boolean));
  return selectAgents(terminals, now).filter(t => !taken.has(t.address)).map(t => {
    const stream = streamFor(t, streams);
    // A paused effort is never Blocked: its terminal card is Parked.
    const paused = ((streams || []).find(s => s.id === stream) || {}).window === 'paused';
    const { col, status } = placeAgentTerminal(t, paused);
    return { id: `agent:${t.address}`, auto: 'agent', col, status, title: t.name || t.address, stream, ref: '', branch: '', prs: [],
      need: '', line: t.title || '', updatedAt: t.since ? new Date(t.since).toISOString() : null, terminal: t.address, comments: [], drawer: { summary: '', changed: t.title || '', cwd: t.cwd || '' } };
  });
}
