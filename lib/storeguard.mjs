// Which store a script writes to. The board folder is BOARD_DIR, else the folder the script lives in (never the working folder), and the store is
// board.db there (or BOARD_DB). With no store the script refuses, so a fact, reply or round is never written into a stray file copy while the
// script prints success: that is what ran from a worktree or a repo folder before. BOARD_STORE=files is the one explicit way to write the old
// file copies without a store (the file-mode tests use it).
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function storeFor(here, env = process.env) {
  const dir = resolve(env.BOARD_DIR || here);
  const dbFile = resolve(env.BOARD_DB || join(dir, 'board.db'));
  return { dir, dbFile, files: env.BOARD_STORE === 'files', exists: existsSync(dbFile) };
}

export function refusal(script, { dir, dbFile }) {
  return `${script}: there is no board store at ${dbFile}, so nothing was written. Run the script from the board folder (node ~/notes/board/bin/${script}), `
    + `or set BOARD_DIR to the board folder (looked in ${dir}). BOARD_STORE=files is the only way to write the file copies without a store.`;
}

// -> { dir, dbFile, files }. Exits 3 with the message when there is no store and BOARD_STORE=files was not set.
export function requireStore(here, script, env = process.env) {
  const s = storeFor(here, env);
  if (!s.files && !s.exists) { console.error(refusal(script, s)); process.exit(3); }
  return s;
}
