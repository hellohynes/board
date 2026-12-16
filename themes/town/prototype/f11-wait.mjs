// The f11 waiter (town plan, step 5): wait until the machine is calm, then run the D3 frame run once.
// Calm = the 1-minute load average under 8 continuously for 3 minutes; gives up after 90 minutes and says "not run".
// Starts its own server on the given port (default 4192), runs check-f11.mjs with F11_LAYOUT=d3 and stops the server.
// Usage: node f11-wait.mjs [port] [out.json]        Exit: 0 ran and passed, 1 ran and failed the bar, 3 not run
import { loadavg } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
const port = process.argv[2] || '4192', out = process.argv[3] || new URL('./check-f11-d3-results.json', import.meta.url).pathname;
const LIMIT = 8, CALM_MS = 3 * 60_000, GIVE_UP_MS = 90 * 60_000, POLL_MS = 10_000;
const t0 = Date.now(); let calmSince = null, low = Infinity, last = 0;
for (;;) {
  last = loadavg()[0]; low = Math.min(low, last);
  if (last < LIMIT) { calmSince ??= Date.now(); if (Date.now() - calmSince >= CALM_MS) break; } else calmSince = null;
  if (Date.now() - t0 >= GIVE_UP_MS) { console.log(`not run: the load average never stayed under ${LIMIT} for 3 minutes in 90 (lowest ${low.toFixed(2)}, last ${last.toFixed(2)})`); process.exit(3); }
  await sleep(POLL_MS);
}
console.log(`calm after ${((Date.now() - t0) / 60000).toFixed(1)} min (load ${last.toFixed(2)}): running f11 on d3`);
const server = spawn('node', ['serve-town.mjs', port], { cwd: new URL('.', import.meta.url).pathname, stdio: 'ignore' });
let status = 1;
try {
  await sleep(2500);
  const run = spawnSync('node', ['check-f11.mjs', port, out, 'd3-p3'], { cwd: new URL('.', import.meta.url).pathname, env: { ...process.env, F11_LAYOUT: 'd3' }, encoding: 'utf8', timeout: 340_000 });
  console.log((run.stdout || '').trim().split('\n').slice(-12).join('\n')); if (run.stderr) console.log(run.stderr.trim().split('\n').slice(-5).join('\n'));
  status = run.status ?? 1;
} finally { server.kill(); }
process.exit(status);
