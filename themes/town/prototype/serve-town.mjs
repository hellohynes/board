// Runs an isolated copy of the board server from the town-view worktree, for review of /town.
// Temp data folders, no background jobs, no sweeper, no live derive. Port from argv (default 4191).
import { mkdtempSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
process.env.BOARD_NO_SWEEP = '1'; process.env.BOARD_NO_REFS = '1';
const { startBoard } = await import('/Users/hynes/.board/worktrees/board/town-view/server.mjs');
const root = mkdtempSync(join(tmpdir(), 'town-view-'));
for (const d of ['s', 'st']) mkdirSync(join(root, d));
await startBoard({ port: Number(process.argv[2] || 4191), dir: root, sessions: join(root, 's'), streamsDir: join(root, 'st'), chief: 'tchief', adaChief: 'tada',
  noDerive: true, noBuild: true, noScribe: true, watch: false, refWatch: false, linearKey: null, userEventLogins: [] });
console.log(`pid ${process.pid} data ${root}`);
