// The registry's service layer: what POST /api/agents/*, GET /api/agents and the board_register / board_agents MCP tools all call.
// It adds the two things lib/agents.mjs cannot do alone: ask hc whether a terminal exists (hcLs), and release the messages held for a
// role once a holder is registered (releaseHeld, supplied by the server, which owns delivery).
import { register, release, reassign, touch, listAgents, heldRolesInStore } from './agents.mjs';
import { hcLs as realHcLs } from './hc.mjs';

const none = () => Promise.resolve({ sent: 0, failed: 0, held: 0 });

export function createAgentsApi({ getDb, hcLs = realHcLs, heldRoles = null, releaseHeld = none } = {}) {
  const held = () => (heldRoles ? heldRoles() : heldRolesInStore(getDb()));
  // The addresses hc lists, or null when hc cannot say (unreachable or an empty answer): the claim is then accepted unverified.
  async function known() {
    const r = await hcLs();
    const list = r.ok ? r.terminals.map(t => t.address).filter(Boolean) : [];
    return list.length ? list : null;
  }
  const releasedAfter = async r => (r.ok ? { ...r, released: (await releaseHeld()).sent } : r);
  return {
    async register({ role, address, name, session } = {}) {
      return releasedAfter(register(getDb(), { role, address, name, session, known: await known(), held: held() }));
    },
    async reassign({ from, to } = {}) {
      const k = await known();
      if (k && typeof to === 'string' && !k.includes(to)) return { ok: false, error: `hc does not list a terminal ${to}` };
      return releasedAfter(reassign(getDb(), { from, to }));
    },
    async release({ role, address, note } = {}) { return release(getDb(), { role, address, note }); },
    async heartbeat({ role, address } = {}) { return touch(getDb(), { role, address }); },
    async list({ all = false } = {}) {
      const ls = await hcLs();
      const state = new Map(ls.ok ? ls.terminals.filter(t => t.address).map(t => [t.address, t.state === 'live']) : []);
      return { ok: true, agents: listAgents(getDb(), { all, held: held(), liveOf: a => (ls.ok ? (state.get(a) ?? false) : null) }) };
    },
  };
}

// The HTTP routes. Returns true when it handled the request. json and readBody belong to the server.
export function agentRoutes(api, { json, readBody, log = () => {} }) {
  const body = async req => { try { return { b: JSON.parse(await readBody(req)) }; } catch { return { error: 'bad request body' }; } };
  return async function handle(req, res, url) {
    const path = url.pathname;
    if (path === '/api/agents' && req.method === 'GET') { json(res, 200, await api.list({ all: url.searchParams.get('all') === '1' })); return true; }
    const m = req.method === 'POST' && /^\/api\/agents\/(register|release|reassign|heartbeat)$/.exec(path);
    if (!m) return false;
    const { b, error } = await body(req);
    if (error) { json(res, 400, { ok: false, error }); return true; }
    const r = await api[m[1]](b || {});
    if (r.ok && m[1] !== 'heartbeat') log('agents', m[1], JSON.stringify({ role: r.role, address: r.address, roles: r.roles, released: r.released }));
    json(res, r.ok ? 200 : 400, r);
    return true;
  };
}

const text = v => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const fail = message => ({ content: [{ type: 'text', text: 'error: ' + message }], isError: true });
// The MCP tools. register is the one write.
export async function agentTool(api, name, args = {}) {
  if (name === 'board_register') {
    const r = await api.register({ role: args.role, address: args.address, name: args.name, session: args.session });
    if (!r.ok) return fail(r.error);
    return text(`${r.role} is held by ${r.address}${r.previous ? ` (replaced ${r.previous})` : r.refreshed ? ' (already yours, refreshed)' : ''}${r.verified ? '' : ' (hc could not confirm the terminal)'}; ${r.pending} held message${r.pending === 1 ? '' : 's'} for it, ${r.released} delivered`);
  }
  const r = await api.list({ all: !!args.all });
  return text(`${r.agents.length} agents\n` + r.agents.map(a => `${a.role} · ${a.address} · ${a.status}${a.live === null ? '' : a.live ? ' · live' : ' · not live'} · ${a.name || '-'}${a.effort && !String(a.name || '').includes(a.effort) ? ' · effort ' + a.effort : ''} · seen ${String(a.lastSeenAt || '').slice(0, 16)}${a.reportsTo ? ' · reports to ' + a.reportsTo : ''}${a.held ? ` · ${a.held} held` : ''}`).join('\n'));
}
