// The one-time move to "the database is the source" (step 3a), safe to run again. Used by the server at start and by `node bin/db.mjs adopt`.
//  - the board.json envelope (version, decisionStreams, linearProjects ...) is read once into the database, if it has none;
//  - every decision folder is ingested: a folder the database has no record of becomes a card (with the sends of its board-answers.json),
//    a known folder whose decisions.json is not the file we last wrote is taken as new input, answers already stored are kept;
//  - every mirror is marked out of date, so the next flush writes only the files whose content differs from what is there.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getEnvelope, seedEnvelope } from './envelope.mjs';
import { ingestDecisionFolders } from './decisiondocs.mjs';
import { touchAll } from './mirrors.mjs';

export function adoptMirrors(db, { dir, sessionsDir, roots } = {}) {
  let envelope = false;
  if (!getEnvelope(db)) { try { envelope = seedEnvelope(db, JSON.parse(readFileSync(join(dir, 'board.json'), 'utf8'))); } catch { /* no board.json to read: an empty envelope is made on the first export */ } }
  const decisions = ingestDecisionFolders(db, sessionsDir, { roots });
  touchAll(db);
  return { envelope, decisions };
}
