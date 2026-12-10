#!/usr/bin/env node
// Register this agent as the holder of a role on the running board, without MCP.
//   node bin/board-register.mjs --role chief:dialpad --address t1 [--name "Dialpad chief"] [--session <id>] [--url http://127.0.0.1:4177]
//   node bin/board-register.mjs --release --role lead:callout            (step down)
// Roles: chief:dialpad, chief:ada, lead:<stream id>. The latest claim wins; messages held for the role are delivered at once.
// BOARD_URL sets the default board address. Exit code 1 when the board refuses or cannot be reached.
const args = process.argv.slice(2);
const flag = name => { const i = args.indexOf('--' + name); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : undefined; };
const url = (flag('url') || process.env.BOARD_URL || 'http://127.0.0.1:4177').replace(/\/+$/, '');
const release = args.includes('--release');
const role = flag('role'), address = flag('address');
if (!role || (!release && !address)) { console.error('usage: board-register.mjs --role <chief:dialpad|chief:ada|lead:<stream>> --address <hc terminal> [--name ..] [--session ..] [--url ..]\n       board-register.mjs --release --role <role>'); process.exit(2); }
const body = release ? { role, address } : { role, address, name: flag('name'), session: flag('session') };
try {
  const r = await fetch(`${url}/api/agents/${release ? 'release' : 'register'}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: new URL(url).origin, 'x-board-request': '1' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) { console.error('not registered: ' + (j.error || 'HTTP ' + r.status)); process.exit(1); }
  console.log(release ? `released ${j.released.map(x => `${x.role} (${x.address})`).join(', ') || 'nothing'}`
    : `${j.role} is held by ${j.address}${j.previous ? ` (replaced ${j.previous})` : ''}; ${j.pending} held message(s), ${j.released} delivered${j.verified ? '' : '; hc could not confirm the terminal'}`);
} catch (e) { console.error('not registered: the board is not reachable at ' + url + ' (' + e.message + ')'); process.exit(1); }
