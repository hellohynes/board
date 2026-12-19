// Board server: serves the page, watches board.json, derives live.json, pushes updates over SSE, and takes answers back.
// Bound to 127.0.0.1 only. Config by environment: BOARD_PORT (4177), BOARD_DIR, BOARD_CHIEF (hc address, default t1) and BOARD_ADA_CHIEF (default t19b), which only seed the agent registry (lib/agents.mjs: it decides who holds each chief role),
// BOARD_SESSIONS (default ~/notes/sessions: where decision folders are scanned), BOARD_STREAMS (default ~/notes/memory/streams), BOARD_NO_DERIVE=1 (tests: no gh/jira/hc calls),
// BOARD_NO_SCRIBE=1 (do not run the card scribe in this process), opts.holding (the holding list file, default ~/notes/holding/holding.json), opts.briefingSections (the sections GET /api/briefing sends, in order; null sends all seven; default schedule, needs_you, people; BOARD_BRIEFING_SECTIONS, a comma list or "all", sets it in production), opts.briefingRefresh (a function called with { dir, db } every opts.briefingRefreshMs, default 15 minutes, to refetch the briefing inputs into the store; default off), opts.connectorRun (runConnectors: refreshes the stale connector-only sources in the background when the Now panel opens and on POST /api/briefing/refresh; default off, BOARD_CONNECTOR_REFRESH=0 keeps it off in production), opts.connectorDirect (true: calendar and confluence are read from their APIs on open, with no model run; the headless run is only the fallback when the login is the problem), opts.directPoll + opts.directPollSources (a function ({ db, dir, only }) and [{ source, everyMs, firstMs }]: a cheap background read of the direct sources, one timer per source, never overlapping itself or a headless run of the same source, no model; production turns it off with BOARD_DIRECT_POLL=0), opts.connectorRefresh (the same sources on a timer opts.connectorRefreshMs, default 5 minutes, first after opts.connectorRefreshFirstMs; default off, production turns it on only with BOARD_CONNECTOR_INTERVALS or BOARD_CONNECTOR_REFRESH=timer), BOARD_NO_BUILD=1 (do not rebuild the page on start), BOARD_STORE=sqlite (read from the SQLite store at BOARD_DB, default <BOARD_DIR>/board.db).
// In store mode (board.db beside the board, or BOARD_STORE=sqlite) the database is the only source: every write goes to it first and board.json, replies.json,
// archive.json, events.jsonl, cards/, inbox/ and each decision folder's answer files are read-only copies written from it (lib/mirrors.mjs). Without a store
// (BOARD_STORE=files, or no board.db) the files are the source, as before. Decision folders and stream markdown written by outside tools are read as input, once, by content hash.
// The page is the Vue app in next/, built to next/dist and served from /; `npm run build` rebuilds it.
import http from 'node:http';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, renameSync, watch, createWriteStream, mkdirSync, existsSync, statSync, createReadStream, unlinkSync, readdirSync } from 'node:fs';
import { join, resolve, extname, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { loadStreamFiles, mergeStreams } from './lib/streams.mjs';
import { agentCards } from './lib/columns.mjs';
import { applyColumns, applyPauseOrHold, finalizeColumn } from './lib/placement.mjs';
import { scanDecisions, validateAnswers, writeBoardAnswers, hiddenHandCards, sendContext } from './lib/decisions.mjs';
import { parseBoard } from './lib/validate.mjs';
import { loadReplies, mergeReplies, applyResponding } from './lib/responding.mjs';
import { applyAnswered, openQuestions as openRequired } from './lib/answered.mjs';
import { loadCardFiles, mergeCardFiles } from './lib/cardfiles.mjs';
import { loadArchive, applyArchive, setArchived } from './lib/archive.mjs';
import { openDb, openReadOnly, searchEvents, addEvent } from './lib/db.mjs';
import { readEvents, makeEvent, appendEvent, CARD_EVENT_KINDS, isFeedKind } from './lib/events.mjs';
import { moreInfoOnly, isInfoOption, isNoteOnly } from './lib/questions.mjs';
import { defaultStages, listStages, upsertStage, removeStage } from './lib/stages.mjs';
import { importBoard } from './lib/importer.mjs';
import { ingestStreamFiles } from './lib/streamingest.mjs';
import { adoptMirrors } from './lib/adopt.mjs';
import { townEffortResponse, townEffortsFromDb } from './lib/townapi.mjs';
import { ingestDecisionFolders, recordSend } from './lib/decisiondocs.mjs';
import { createMirrors, flushMirrors } from './lib/mirrors.mjs';
import { getEnvelope } from './lib/envelope.mjs';
import { writeLiveCache } from './lib/livecache.mjs';
import { dbStreams, dbCards, dbOwnCards, dbReplies, dbArchive, dbInbox } from './lib/dbsource.mjs';
import { scribeStatus, loadConfig, killSwitch } from './lib/scribestate.mjs';
import { tick } from './lib/scribe.mjs';
import { sweepPrs } from './lib/prsweep.mjs';
import { callModel } from './lib/model.mjs';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';
import { toNodeHandler, localhostHostValidation, localhostOriginValidation } from '@modelcontextprotocol/node';
import { boardMcpServer } from './lib/mcp.mjs';
import { buildReferencePage } from './bin/agent-reference.mjs';
import { codeBook, resolveCardRef, looksLikeCode } from './lib/cardcodes.mjs';
import { buildAskMessage } from './lib/askchief.mjs';
import { checkRequest } from './lib/origin.mjs';
import { writeRecord, updateDelivery, readInbox, summary, safeName, MAX_ATTACHMENT } from './lib/record.mjs';
import { createInboxRecord, updateInboxDelivery, holdStalePending, setArchivedInStore, setTaskPaused, setTaskLater, setTaskHold, setTaskEffort, setTasksEffort } from './lib/storewrites.mjs';
import { cardTimes, withCardTimes } from './lib/cardtimes.mjs';
import { trackColSince } from './lib/colsince.mjs';
import { runDoneArchive } from './lib/donearchive.mjs';
import { listDocuments, getDocument } from './lib/documents.mjs';
import { deriveItems, listItems, releaseItems, setItemState, setLook, getLook, getSeenAt } from './lib/items.mjs';
import { supersededCards } from './lib/supersede.mjs';
import { collapseEfforts } from './lib/collapse.mjs';
import { loadPrLinks, withLinkedPrs } from './lib/prlinks.mjs';
import { buildOrganize, effortAreaMap } from './lib/organize.mjs';
import { buildEfforts, cardQueue, combinedQueue, effortOptions, reviewSession, unassignedCards } from './lib/efforts.mjs';
import { effortLinks, hasEfforts, readPlacement } from './lib/effortlink.mjs';
import { loadAliases } from './lib/effortalias.mjs';
import { isUmbrellaCard, umbrellaOutOfReview } from './lib/umbrella.mjs';
import { otherSuggestions } from './lib/other.mjs';
import { isReviewCard } from './lib/review.mjs';
import { hcSend, hcGet, hcLs, formatMessage, run as execRun } from './lib/hc.mjs';
import { stopHookReply } from './lib/inboxhook.mjs';
import { offeredOf, OFFER_GRACE_MS } from './lib/contract.mjs';
import { raiseStuckCards, STUCK_AFTER_MS } from './lib/stuckmail.mjs';
import { sweepStuckStarts, STUCK_START_MS } from './lib/stuckstart.mjs';
import { sweepReportInbox } from './lib/reportinbox.mjs';
import { logCall } from './lib/calllog.mjs';
import { createRefWatch, createRepoFinder, REF_SCAN_MS } from './lib/ref-watch.mjs';
import { routeFor, effortRouteFor, atPrompt, DIALPAD_LABEL, ADA_LABEL } from './lib/route.mjs';
import { createDeriver, RECONCILE_INTERVAL } from './lib/derive.mjs';
import { updateBranchFromPr, liveGate, prRefOf, queuePrKeys } from './lib/branches.mjs';
import { LATENCY_FILE, appendEntry, readEntries, summarize } from './lib/gh-latency.mjs';
import { recordLatency } from './lib/notification-log.mjs';
import { linearKey, createLinearClient, ticketIdsIn, projectEffortMap } from './lib/linear.mjs';
import { applyShadow, ticketEffortMapFromStore } from './lib/linearshadow.mjs';
import { effortTitle, effortCardId, writeEffortCard, EFFORT_STREAM, EFFORT_STREAM_NAME } from './lib/effort.mjs';
import { buildBriefingParts } from './lib/briefing/build.mjs';
import { readKeywordFile } from './lib/briefing/meetingtopics.mjs';
import { parseSlackTeams } from './lib/briefing/deeplink.mjs';
import { buildTopicMap, mergeOverrides, writeTopicMap } from './lib/briefing/topicmap.mjs';
import { sourceTable, missing, SOURCE_NAMES } from './lib/briefing/inputs.mjs';
import { readInputs, inputsRev, searchSignals, readConnectorRuns } from './lib/briefing/store.mjs';
import { selectOnOpen } from './lib/briefing/connectors/index.mjs';
import { REF_KINDS } from './lib/briefing/refs.mjs';
import { displayBriefing, parseSections } from './lib/briefing/enabled.mjs';
import { createSummaryWriter } from './lib/briefing/writer.mjs';
import { markRead, readMarks } from './lib/briefing/read.mjs';
import { readModel, setRule, RulesError } from './lib/briefing/rules.mjs';
import { refileAll } from './lib/briefing/filing.mjs';
import { readHolding, addHolding, markDone, routeInput, defaultHoldingPath } from './lib/briefing/holding.mjs';
import { holderOf, addressesOf, reportsTo, resolve as resolveHolder, register as registerHolder, expireStale } from './lib/agents.mjs';
import { workerStatusByCard } from './lib/workerstatus.mjs';
import { seedAgents } from './lib/agentschema.mjs';
import { createAgentsApi, agentRoutes } from './lib/agentroutes.mjs';
import { createRules } from './lib/rules.mjs';
import { createSpawner } from './lib/spawn.mjs';
import { readSpawnSettings, saveSpawnSettings } from './lib/spawnsettings.mjs';
import { createSweeper } from './lib/sweeper.mjs';
import { runOp, runBatch, listOps } from './lib/ops.mjs';
import { backupIfDue, backupsDirOf } from './lib/backup.mjs';
import { addIdeaAndAsk, ideasByEffort } from './lib/ideas.mjs';
import { findMatches, findEfforts, resolveEffort, survivorOf } from './lib/matches.mjs';
import { applyModelToCards, modelInUse, modelPayload } from './lib/modelstate.mjs';
import { rollupFromCards, saveEffortCols } from './lib/rollup.mjs';
import { planCommand, runCommand } from './lib/command.mjs';
import { writeFileAtomic } from './lib/atomic.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));

// The page is built from next/ into next/dist. Rebuild on start when the build is missing or older than the sources, so a restart picks up page changes.
// A failed rebuild keeps serving the last build; with no build at all, say what to run.
function newestMtime(path) {
  let st; try { st = statSync(path); } catch { return 0; }
  if (!st.isDirectory()) return st.mtimeMs;
  return readdirSync(path).reduce((m, f) => Math.max(m, newestMtime(join(path, f))), st.mtimeMs);
}
function ensurePage(next, dist, build) {
  const index = join(dist, 'index.html');
  const builtAt = existsSync(index) ? statSync(index).mtimeMs : 0;
  const stale = !builtAt || ['src', 'index.html', 'vite.config.js', 'package.json'].some(f => newestMtime(join(next, f)) > builtAt);
  if (stale && build) {
    try { execFileSync(process.execPath, [join(next, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: next, stdio: 'inherit' }); }
    catch (e) { console.error(`board: page build failed (${e.message}); ${builtAt ? 'serving the previous build' : 'nothing to serve'}`); }
  }
  if (!existsSync(index) && build) throw new Error(`board: the page is not built (${dist} is missing). Run: cd ${next} && npm install && npm run build`);
}
export async function startBoard(opts = {}) {
  const PORT = Number(opts.port ?? process.env.BOARD_PORT ?? 4177);
  const DIR = resolve(opts.dir ?? process.env.BOARD_DIR ?? HERE);
  const CHIEF = opts.chief ?? process.env.BOARD_CHIEF ?? 't1';
  const ADA_CHIEF = opts.adaChief ?? process.env.BOARD_ADA_CHIEF ?? 't19b';
  const NO_DERIVE = opts.noDerive ?? process.env.BOARD_NO_DERIVE === '1';
  const SESSIONS = resolve(opts.sessions ?? process.env.BOARD_SESSIONS ?? join(homedir(), 'notes', 'sessions'));
  const STREAMS_DIR = resolve(opts.streamsDir ?? process.env.BOARD_STREAMS ?? join(homedir(), 'notes', 'memory', 'streams'));
  const NEXT = join(HERE, 'next'), APP = join(NEXT, 'dist'), TOWN = join(HERE, 'town'), INBOX = join(DIR, 'inbox'), UPLOADS = join(INBOX, '.uploads');
  const BOARD_FILE = join(DIR, 'board.json'), LIVE_FILE = join(DIR, 'live.json');
  mkdirSync(UPLOADS, { recursive: true });
  ensurePage(NEXT, APP, !opts.noBuild && process.env.BOARD_NO_BUILD !== '1');

  const clients = new Set();
  const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

  // ---- the store (board.db beside the board, or BOARD_STORE=sqlite): the database is the source of truth.
  // A brand-new store is filled from the files once; after that every write goes to the store first and the files are copies written from it.
  // Decision folders and stream markdown are still read as input (see ingestInputs). A missing store or one that cannot be opened is logged
  // and the server reads the files, as it does without a store: the board is never blanked.
  const STORE = opts.store ?? process.env.BOARD_STORE ?? (existsSync(join(DIR, 'board.db')) ? 'sqlite' : undefined);
  const DB_FILE = resolve(opts.db ?? process.env.BOARD_DB ?? join(DIR, 'board.db'));
  let db = null, storeMode = 'files';
  if (STORE === 'sqlite') {
    if (!existsSync(DB_FILE)) log(`store ${DB_FILE} not found: reading the files`);
    else {
      try {
        db = openDb(DB_FILE);
        const hasRows = db.prepare('SELECT (SELECT COUNT(*) FROM tasks) + (SELECT COUNT(*) FROM inbox) + (SELECT COUNT(*) FROM replies) + (SELECT COUNT(*) FROM archive) AS n').get().n > 0;
        if (!hasRows) importBoard(db, { dir: DIR, streamsDir: STREAMS_DIR, sessionsDir: SESSIONS, docs: true });
        else ingestStreamFiles(db, { streamsDir: STREAMS_DIR, log });
        adoptMirrors(db, { dir: DIR, sessionsDir: SESSIONS }); // envelope, decision folders, and every mirror marked for a check
        deriveItems(db);
        storeMode = 'db';
        log(`store ${DB_FILE}: the database is the source; the files are copies`);
      } catch (e) {
        log('store cannot be read, reading the files:', e.message);
        try { if (db) db.close(); } catch (e2) { /* already closed */ }
        db = null; storeMode = 'files';
      }
    }
  }
  const useDb = () => storeMode === 'db' && db;
  // The copies of the store (board.json, replies.json, ... and each decision folder's answer files): written after the store, debounced here.
  // Where an agent is about to read one (an answer is typed into a terminal), flushNow writes it first.
  const mirrors = useDb() ? createMirrors({ db, dir: DIR, log }) : null;
  const flushNow = () => { if (mirrors) mirrors.flush(); };
  if (mirrors) { const r = flushMirrors(db, { dir: DIR, verify: true }); for (const f of r.failed) log(`mirror ${f.kind} not written: ${f.error}`); } // a hand-edited copy is put back
  if (useDb()) { const cut = holdStalePending(db); if (cut.length) log('held', cut.length, 'send(s) a restart had cut off:', cut.join(', ')); } // a send still pending at start has no hc call behind it: the sweep sends it again
  const inboxFromDb = () => dbInbox(db).map(r => ({ ...r, _file: join(INBOX, r.id + '.json') }));

  // ---- the agent registry (lib/agents.mjs): cards point at roles; a role resolves to its current live holder when a send is typed.
  // Store mode keeps it in the store. Without a store it lives in memory, seeded from the chief addresses (a restart forgets claims).
  const regDb = db || openDb(':memory:');
  const codes = codeBook(regDb); // short card codes (C-4F2A), kept in the store; in file mode they live as long as the process
  seedAgents(regDb); // chiefs from the env defaults on an empty registry, a lead for every stream with a stored lead terminal
  for (const [role, address] of [['chief:dialpad', opts.chief], ['chief:ada', opts.adaChief]]) { // an explicit chief address (opts) takes the role; the env only seeds
    const h = holderOf(regDb, role); if (address && (!h || h.address !== address)) registerHolder(regDb, { role, address, name: 'set at start' });
  }
  const holderAddress = role => (holderOf(regDb, role) || {}).address;
  const effortRoute = e => effortRouteFor(e, { leadHeld: !!holderOf(regDb, 'lead:' + e.id), chiefRole: reportsTo(regDb, 'lead:' + e.id) });
  const chiefCtx = () => ({ chief: holderAddress('chief:dialpad') || CHIEF, adaChief: holderAddress('chief:ada') || ADA_CHIEF, adaChiefs: addressesOf(regDb, 'chief:ada') });
  const isHeld = r => !!(r.delivery && r.delivery.status === 'held');
  const agentsApi = createAgentsApi({ getDb: () => regDb, heldRoles: () => S.inbox.filter(isHeld).map(r => r.delivery.role || r.role).filter(Boolean), releaseHeld: () => releaseHeld() });

  // ---- MCP over Streamable HTTP at /mcp: the board's tools and skills, with the SDK's localhost Host/Origin checks in front.
  // Reads (board_query included) always use their own read-only connection, as stdio MCP does: the query tool's word check alone lets
  // "WITH ... DELETE" through. In store mode the board's connection is the writer (call log, write tools); otherwise the store is opened just for MCP.
  let skills = null;
  try { skills = await loadSkills(join(HERE, 'skills'), { onWarning: w => log('skills:', w.path, w.message) }); }
  catch (e) { log('skills not loaded:', e.message); }
  let mcpDb = null, mcpRw = db;
  const mcpOwn = [];
  if (existsSync(DB_FILE)) {
    try {
      mcpDb = openReadOnly(DB_FILE); mcpOwn.push(mcpDb);
      if (!mcpRw) { mcpRw = openDb(DB_FILE); mcpOwn.push(mcpRw); }
    } catch (e) { log('MCP store cannot be read:', e.message); for (const c of mcpOwn.splice(0)) { try { c.close(); } catch (e2) { /* already closed */ } } mcpDb = null; mcpRw = db; }
  }
  if (!mcpDb) mcpRw = null; // no readable store: MCP says so instead of answering from a writer
  // Board-started agents (lib/spawn.mjs): headless claude workers the board launches, watches and wakes. opts.spawn replaces its parts in tests (home, herdrRoot, env, pollMs, killAfterMs).
  const spawner = createSpawner({ getDb: () => (useDb() ? db : null), dir: DIR, sessions: SESSIONS, log, mcpUrl: () => (boundPort ? `http://127.0.0.1:${boundPort}/mcp` : null), onChange: () => { if (useDb()) { deriveItems(db); afterWrite(reloadAll); } }, ...(opts.spawn || {}) });
  const mcpHandler = createMcpHandler(() => boardMcpServer({ db: mcpDb, rw: mcpRw, dir: DIR, sessions: SESSIONS, store: useDb(), skills, agents: agentsApi, spawner, log, onWrite: () => { if (useDb()) { deriveItems(db); afterWrite(reloadAll); } } }));
  const mcpNode = toNodeHandler(mcpHandler);
  const mcpHost = localhostHostValidation(), mcpOrigin = localhostOriginValidation();

  const REPLIES_FILE = join(DIR, 'replies.json'), CARDS_DIR = join(DIR, 'cards');
  mkdirSync(CARDS_DIR, { recursive: true });
  const S = { board: null, error: null, boardAt: null, inbox: useDb() ? inboxFromDb() : readInbox(INBOX).map(r => ({ ...r })) , derived: null, decisions: { cards: [], errors: [] }, streamFiles: { streams: [], errors: [] }, replies: {}, repliesError: null, archive: {}, archiveError: null, cardFiles: { cards: new Map(), errors: [] }, scribe: null };
  let refsState = null; // the local ref watcher's last scan: { ok, at, repos, error }
  let lastReconcileAt = null; // the last completed full reconcile, for board health and freshness
  // replies.json (the chief's replies on cards that are not in board.json): a broken file keeps the last good replies and shows a banner
  function reloadReplies() {
    const before = JSON.stringify([S.replies, S.repliesError]);
    if (useDb()) { S.replies = dbReplies(db); S.repliesError = null; return JSON.stringify([S.replies, S.repliesError]) !== before; }
    const r = loadReplies(REPLIES_FILE);
    if (r.error) S.repliesError = r.error; else { S.replies = r.replies; S.repliesError = null; }
    return JSON.stringify([S.replies, S.repliesError]) !== before;
  }
  reloadReplies();
  // archive.json (cards you are not moving forward with): same rule, a broken file keeps the last good map and shows a banner
  const ARCHIVE_FILE = join(DIR, 'archive.json');
  function reloadArchive() {
    const before = JSON.stringify([S.archive, S.archiveError]);
    if (useDb()) { S.archive = dbArchive(db); S.archiveError = null; return JSON.stringify([S.archive, S.archiveError]) !== before; }
    const r = loadArchive(ARCHIVE_FILE);
    if (r.error) S.archiveError = r.error; else { S.archive = r.cards; S.archiveError = null; }
    return JSON.stringify([S.archive, S.archiveError]) !== before;
  }
  reloadArchive();
  // cards/ (one file per card: written by the scribe or by hand) and the scribe's own status (scribe-state.json, scribe.off)
  function reloadCardFiles() {
    const before = JSON.stringify([...S.cardFiles.cards], null, 0) + JSON.stringify(S.cardFiles.errors);
    if (useDb()) S.cardFiles = { cards: new Map(dbOwnCards(db).map(c => [c.id, c])), errors: [] };
    else S.cardFiles = loadCardFiles(CARDS_DIR, S.cardFiles.cards);
    return JSON.stringify([...S.cardFiles.cards], null, 0) + JSON.stringify(S.cardFiles.errors) !== before;
  }
  function reloadScribe() { const before = JSON.stringify(S.scribe); S.scribe = scribeStatus(DIR); return JSON.stringify(S.scribe) !== before; }
  function reloadInbox() { S.inbox = useDb() ? inboxFromDb() : readInbox(INBOX).map(r => ({ ...r })); }
  reloadCardFiles(); reloadScribe();

  // ---- board.json (in store mode: the envelope metadata, the streams and the cards all come from the store)
  function loadBoard() {
    if (useDb()) {
      const env = getEnvelope(db) || {}, meta = { version: env.version, asOf: env.asOf, decisionStreams: env.decisionStreams };
      try { S.board = { ...meta, streams: [], cards: dbCards(db, 'board.json') }; S.error = null; S.boardAt = new Date().toISOString(); }
      catch (e) { S.error = 'the store cannot be read: ' + e.message; }
      return;
    }
    let text;
    try { text = readFileSync(BOARD_FILE, 'utf8'); } catch (e) { S.error = 'board.json cannot be read: ' + e.message; return; }
    const r = parseBoard(text);
    if (r.error) { S.error = r.error; return; }
    S.board = r.board; S.error = null; S.boardAt = new Date().toISOString();
  }
  loadBoard();
  // ---- streams: in store mode the stored copy of each stream file (ingested by lib/streamingest.mjs, the lead and terminal kept from the store); in file mode the files themselves
  function reloadStreams() {
    const before = JSON.stringify(S.streamFiles);
    S.streamFiles = useDb() ? { streams: dbStreams(db), errors: [] } : loadStreamFiles(STREAMS_DIR);
    return JSON.stringify(S.streamFiles) !== before;
  }
  reloadStreams();
  // In store mode the streams are already merged (the store keeps each stream as its file had it), so use them as they are.
  const baseStreams = () => useDb() ? (S.streamFiles.streams || []) : (S.board ? (S.streamFiles.streams.length ? mergeStreams(S.board.streams, S.streamFiles.streams) : S.board.streams) : []);
  // ---- decision cards (auto cards built from the session decision folders)
  let ingestErrors = []; // decision folders an outside tool wrote that cannot be read: shown as warnings, the card keeps what the store has
  function rescanDecisions() {
    const before = JSON.stringify(S.decisions);
    S.decisions = useDb() ? { cards: dbCards(db, 'decision'), errors: ingestErrors } : scanDecisions(SESSIONS, { streams: baseStreams(), mapping: S.board && S.board.decisionStreams, prior: id => S.decisions.cards.find(c => c.id === id) });
    return JSON.stringify(S.decisions) !== before;
  }
  rescanDecisions();
  const OTHER = { id: 'other', group: 'Dialpad', name: 'Other', description: 'Cards and agents that match no stream.', noFile: true };
  let boardBuilds = 0; // how many times the merged board was built: a bulk request must cost one
  function mergedBoard() {
    if (!S.board) return null;
    boardBuilds += 1;
    const streams = baseStreams().slice();
    if (S.decisions.cards.some(c => c.stream === 'other') && !streams.some(s => s.id === 'other')) streams.push(OTHER);
    const ids = new Set(streams.map(s => s.id));
    let own = mergeCardFiles(S.board.cards, [...S.cardFiles.cards.values()]).map(c => (ids.has(c.stream) ? c : { ...c, stream: 'other' }));
    if (own.some(c => c.stream === 'other') && !streams.some(s => s.id === 'other')) streams.push(OTHER);
    const hidden = hiddenHandCards(own, S.decisions.cards);
    const live = S.derived || {};
    // A card on a paused effort is never Blocked: the paused window is handed to the column rules.
    const pausedStreams = new Set(streams.filter(s => s.window === 'paused').map(s => s.id));
    const links = loadPrLinks(useDb() ? { db } : { dir: DIR });
    const hand = applyColumns(withLinkedPrs(own.filter(c => !hidden.has(c.id)), links, live), live, Date.now(), { pausedStreams });
    const agents = agentCards(live.terminals || [], own, streams);
    if (agents.some(c => c.stream === 'other') && !streams.some(s => s.id === 'other')) streams.push(OTHER);
    // replies first (they are part of a card's thread), then Responding from the inbox: a card is Responding while the user's newest comment or answer is newer than the newest reply
    const withLive = cs => cs.map(c => (c.prs && c.prs.length ? { ...c, prs: c.prs.map(p => { const v = p.repo && live.prs && live.prs[`${p.repo}#${p.n}`]; return v && v.state !== p.state ? { ...p, state: v.state } : p; }) } : c)); // a stored PR state never outranks live
    const streamNames = new Map(streams.map(s => [s.id, s.name || s.id]));
    const cards = applyArchive(withLive(applyAnswered(applyResponding(mergeReplies([...hand, ...S.decisions.cards, ...agents], S.replies), S.inbox), S.inbox, live)), S.archive)
      .map(finalizeColumn) // every card is in a stage by now; this is the net for the ones no rule touched (a decision card, a card file with an old column id)
      .map(c => umbrellaOutOfReview(c, isUmbrellaCard(c, (c.prs || []).length, c.stream, c.stream ? streamNames.get(c.stream) : null)));
    // A paused card is held out of its column (and so out of the counts and the waiting total) without losing its stage:
    // resuming only clears the pause and it is drawn in its stage again. The page groups these under Paused.
    // A held card works the same way in its own On hold column, right after Paused, until its time passes (lib/placement.mjs, read time).
    const nowMs = Date.now();
    const shown = cards.map(c => applyPauseOrHold(c, nowMs));
    // A newer round of the same work supersedes an older open card (lib/supersede.mjs): only the newest round is shown.
    // The superseded list rides along so the state read can write each one's single resolution event.
    const superseded = supersededCards(shown.map(c => ({ id: c.id, stream: c.stream, title: c.title, at: (c.decision && c.decision.updatedAt) || c.updatedAt, archived: !!c.archived, done: c.col === 'done' })));
    const supIds = new Set(superseded.map(s => s.id));
    const rctx = { streams, parents: live.parents || {}, ...chiefCtx() };
    // `review` is the card-level answer to "does this ask me to look at something" (lib/review.mjs), on every card.
    const streamName = new Map(streams.map(s => [s.id, s.name || s.id]));
    const times = useDb() ? cardTimes(db) : new Map();
    // One card per effort (lib/collapse.mjs): an older round stays in the payload, flagged collapsedInto, so its id and short code still open; the page keeps it out of the lanes.
    // A superseded card that is not a decision round is still dropped, as before.
    const timed = withLinkedPrs(collapseEfforts(shown), links, live).filter(c => c.collapsedInto || !supIds.has(c.id)).map(c => withCardTimes(c, times.get(c.id)));
    // Columns are only trusted once live data has loaded: before that, PR and terminal evidence is missing and cards sit in their stored column.
    const modeled = useDb() && modelInUse(db) ? applyModelToCards(db, timed, (links => id => links.get(id))(hasEfforts(db) ? effortLinks(db) : new Map())) : timed; // merged items are hidden; items of an archived effort are off the columns; a parked effort's sit in Parked
    const since = useDb() && S.derived ? trackColSince(db, modeled) : new Map();
    return { ...S.board, streams, superseded, cards: modeled.map(c => { const r = routeFor(c, rctx); return { ...c, ...(since.has(c.id) ? { colSince: since.get(c.id) } : {}), review: isReviewCard(c), umbrella: isUmbrellaCard(c, (c.prs || []).length, c.stream, c.stream ? streamName.get(c.stream) : null), route: { owner: r.owner, role: r.role, label: r.label, note: r.note } }; }) };
  }
  const allCards = () => { const b = mergedBoard(); return b ? b.cards : []; };
  // live PR / Jira / agent state is derived for every card that is not auto-built: board.json cards and cards/ files
  // Linear is read from the keychain key (never a file); with no key the source is simply unavailable.
  const linearClient = opts.linearClient ?? (NO_DERIVE ? null : (() => { const key = opts.linearKey ?? linearKey(); return key ? createLinearClient({ key }) : null; })());
  // A refetched PR (a notification or a local push) folds into the branch ledger right away:
  // importBranches writes one branch_stage event only when the stage changed, then the queue
  // items are re-derived. The live map already has the PR, so the cards move on the next push.
  const onPullRequest = ({ repo, number, branch, value, source }) => {
    if (!useDb()) return;
    try {
      const r = updateBranchFromPr(db, { repo, branch, number, value, source: source || 'notifications' });
      if (r.events) log(`branch_stage: ${repo} ${branch || '#' + number} (${r.events} event)`);
      if (r.updated) deriveItems(db);
    } catch (e) { log('branch update failed:', e.message); }
  };
  // ---- the rule engine (lib/rules.mjs): a merged PR archives its card, cleanup follows through the guard, a stream line records it.
  // opts.rules replaces its parts in tests (the memory script, the worktrees folder, the guard, hc).
  const rules = createRules({
    getDb: () => (useDb() ? db : null), streamsDir: STREAMS_DIR, extraWorktreeRoots: () => (useDb() ? [readSpawnSettings(db, { env: opts.spawn && opts.spawn.env || process.env, home: opts.spawn && opts.spawn.home || homedir() }).worktreeRoot] : []), reingestStreams: () => { try { ingestStreamFiles(db, { streamsDir: STREAMS_DIR, log }); reloadStreams(); } catch (e) { log('stream files not read:', e.message); } }, log, getLive: () => S.derived, getCards: () => { const b = mergedBoard(); return b ? b.cards : []; },
    onChange: () => { if (!useDb()) return; deriveItems(db); afterWrite(reloadArchive); },
    ...(opts.rules || {}),
  });
  // ---- the worktree and branch sweeper (lib/sweeper.mjs): a cached, read-only scan (on demand and every 10 minutes) and the per-item Remove, which goes through the guard.
  // opts.sweeper replaces its parts in tests (scanOpts: repos, gh, hc, git; guard). No timer with noDerive.
  const sweeper = useDb() ? createSweeper({ db, log, scanOpts: { env: opts.spawn && opts.spawn.env || process.env, home: opts.spawn && opts.spawn.home || homedir(), ...(opts.sweeper && opts.sweeper.scanOpts || {}) }, ...(opts.sweeper && opts.sweeper.guard ? { guard: opts.sweeper.guard } : {}) }) : null;
  if (sweeper && !NO_DERIVE) sweeper.start();
  const deriver = createDeriver({
    getBoard: () => S.board && { ...S.board, cards: mergeCardFiles(S.board.cards, [...S.cardFiles.cards.values()]) },
    linearClient,
    // The reconcile fetches the PRs behind the queue's rows first (see createDeriver).
    // Terminals that registered through start_effort (a worktree-reporting worker or a lead) get a card whatever their name is; the chiefs do not.
    getRegisteredTerminals: () => {
      if (!useDb()) return new Map();
      const m = new Map();
      for (const r of db.prepare("SELECT address, substr(role, 6) AS effort FROM agents WHERE status = 'active' AND role LIKE 'lead:%' AND COALESCE(note, '') <> 'seeded'").all()) m.set(r.address, r.effort);
      for (const r of db.prepare('SELECT terminal, effort_id FROM effort_worktrees WHERE terminal IS NOT NULL ORDER BY created_at').all()) m.set(r.terminal, r.effort_id);
      return m;
    },
    getPriorityPrs: () => { try { const st = statePayload(); return queuePrKeys({ queue: st.queue || [], items: st.items || [], cards: (st.board && st.board.cards) || [] }); } catch (e) { return []; } },
    loadFinalPrs: () => (useDb() ? db.prepare('SELECT key, state, value FROM pr_final').all().map(r => ({ key: r.key, state: r.state, value: (() => { try { return JSON.parse(r.value || '{}'); } catch { return {}; } })() })) : []),
    // A PR reaching merged for the first time is the rule engine's trigger. The branch name is kept from the earlier record when the new one has none.
    saveFinalPr: (key, value) => {
      if (!useDb()) return;
      const was = db.prepare('SELECT state, value FROM pr_final WHERE key = ?').get(key);
      let prevBranch = null; try { prevBranch = was && JSON.parse(was.value || '{}').branch; } catch (e) { /* an unreadable old record has no branch to keep */ }
      const stored = !value.branch && prevBranch ? { ...value, branch: prevBranch } : value;
      db.prepare('INSERT INTO pr_final (key, state, value, at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET state = excluded.state, value = excluded.value, at = excluded.at').run(key, value.state, JSON.stringify(stored), new Date().toISOString());
      rules.onFinalPr(key, value.state, was ? was.state : null);
    },
    getLinkedPrs: () => { try { return [...loadPrLinks(useDb() ? { db } : { dir: DIR }).values()].flat(); } catch { return []; } },
    getBranchPrs: () => (useDb() ? db.prepare('SELECT data FROM branches').all().map(r => { try { return prRefOf((JSON.parse(r.data || '{}').pr) || {}); } catch { return null; } }).filter(Boolean) : []),
    getBranchTicketIds: () => (useDb() ? db.prepare('SELECT branch, data FROM branches').all().flatMap(r => ticketIdsIn([r.branch, r.data])) : []),
    runner: opts.runner, fetchImpl: opts.fetchImpl, notificationsToken: opts.notificationsToken, onPullRequest,
    // One line per PR change the board learns about, for GET /api/gh-latency. A write failure never stops a refetch.
    // In store mode the notification/reconcile changes also go into notification_log for the 24-hour measurement;
    // file mode keeps the JSONL only.
    onLatency: (entry, meta) => {
      try { appendEntry(join(DIR, LATENCY_FILE), entry); } catch (e) { log('latency log failed:', e.message); }
      if (useDb()) { try { recordLatency(db, entry, meta || {}); } catch (e) { log('notification log failed:', e.message); } }
    },
    watch: opts.watch, userEventLogins: opts.userEventLogins,
  });
  // The board.json envelope (linearProjects ...): a store setting in store mode, the file's own keys otherwise.
  const boardMeta = () => { if (useDb()) return getEnvelope(db) || {}; try { return JSON.parse(readFileSync(BOARD_FILE, 'utf8')); } catch { return {}; } };
  // Shadow pass: record Linear changes as events, joined to an effort. It never reaches the page: no broadcast.
  function shadowPass() {
    if (!useDb() || !linearClient || !S.derived) return null;
    const issues = S.derived.linear || {};
    if (!Object.keys(issues).length) return null;
    try {
      const r = applyShadow(db, { issues, ticketEffort: ticketEffortMapFromStore(db, { live: S.derived }), projectEffort: opts.projectEffort || projectEffortMap(boardMeta()) });
      if (r.written) log(`linear shadow: ${r.written} event(s) written, ${r.joined} joined`);
      return r;
    } catch (e) { log('linear shadow failed:', e.message); return null; }
  }

  // The two clocks the header and board health read: the last notification poll and the last full reconcile.
  // The user-events source for board health: the last poll, and what is wrong per account.
  function userEventsSync() {
    const u = (S.derived && S.derived.sources && S.derived.sources.userEvents) || {};
    return { userEventsAt: u.at || null, userEventsOk: u.ok !== false, userEventsError: u.error || null, userEventsUnavailable: !!u.unavailable };
  }
  // The local ref watcher for board health: only present while the watcher runs; an error says which repos it could not read.
  function refsSync() {
    return refsState ? { refsAt: refsState.at || null, refsOk: refsState.ok !== false, refsError: refsState.error || null } : {};
  }
  function syncObject() {
    const n = (S.derived && S.derived.sources && S.derived.sources.notifications) || {};
    return { notificationsAt: n.at || null, notificationsOk: n.ok !== false, notificationsError: n.error || null, notificationsUnavailable: !!n.unavailable, reconcileAt: lastReconcileAt, ...userEventsSync(), ...refsSync() };
  }
  function liveObject() {
    const base = S.derived || { generatedAt: new Date().toISOString(), sources: { github: { ok: true }, jira: { ok: true }, hc: { ok: true } }, prs: {}, jira: {}, agents: {} };
    // The ref watcher is the board's own source, so its state is added here and survives a derive snapshot swap.
    return { ...base, ...(refsState ? { sources: { ...base.sources, refs: refsState } } : {}), inbox: S.inbox.map(summary), sync: syncObject() };
  }
  // The footer's "board updated": newest of board.json load, the newest event, and the scribe's last card write
  // (board.json alone is rarely edited now, so it showed the server start time and looked stale).
  function lastActivityAt() {
    let t = Date.parse(S.boardAt) || 0;
    if (useDb()) { try { t = Math.max(t, Date.parse(db.prepare('SELECT MAX(at) AS at FROM events WHERE shadow = 0').get().at) || 0); } catch (e) { /* no events yet */ } }
    else try { t = Math.max(t, statSync(join(DIR, 'events.jsonl')).mtimeMs); } catch (e) { /* no ledger yet */ }
    const sc = S.scribe && Date.parse(S.scribe.lastCallAt); if (sc) t = Math.max(t, sc);
    return t ? new Date(t).toISOString() : S.boardAt;
  }
  // replies to "New chat" messages live in replies.json under "chat:<recipient id>" (chat:chief, chat:<stream id>); the page shows them in the chat thread
  const chatReplies = () => Object.fromEntries(Object.entries(S.replies).filter(([k]) => k.startsWith('chat:')));
  // The rule engine adds each card's cleanup jobs, rule moves and flags (lib/rules.mjs); the payload builder itself is statePayloadBase.
  function statePayload() { return rules.decorate(statePayloadBase()); }
  function statePayloadBase() {
    const board = codes.withCodes(mergedBoard());
    // Reading the state is where a stale or superseded decision card is noticed: one card_resolved event, then never again.
    if (board) { noteStaleResolutions(board.cards); noteSupersededResolutions(board.superseded); }
    const efforted = useDb() && hasEfforts(db);
    const placement = efforted ? readPlacement(db) : null; // read once: the efforts list, the card links and the Unassigned list all come from it
    const efforts = useDb() ? buildEfforts(db, { placement }) : [];
    // Each card says which effort holds it (null when none does). `stream` is unchanged; a decision card folded from several rounds keeps its own `effort` object.
    const links = placement ? effortLinks(db, placement) : new Map();
    // `area` is the Organize area of the card's effort (its stream when the stream names an effort and no link is stored), null when neither is known.
    let areaOf = new Map();
    if (efforted) { try { areaOf = effortAreaMap(db, opts.organizeFile); } catch (e) { log('card areas failed:', e.message); } }
    const withEffort = board && { ...board, cards: board.cards.map(c => { const effortId = links.get(c.id) || null; return { ...c, effortId, area: areaOf.get(effortId) || areaOf.get(c.stream) || null }; }) };
    // One card per effort, rolled up from its items (lib/rollup.mjs). The page reads `cards` until it draws these; effort_cols caches each card's column and since.
    let effortCards = [];
    if (withEffort && efforted) { try { effortCards = rollupFromCards(db, withEffort.cards); saveEffortCols(db, effortCards); } catch (e) { log('effort roll-up failed:', e.message); } }
    // An effort's drawer has a comment form like a card's: where it goes (route) and its thread (replies stored under effort:<id>, as reply.mjs writes them).
    // Ideas are listed apart from the item groups (they are not items and never count toward a next step).
    const ideas = useDb() ? ideasByEffort(db) : new Map();
    effortCards = effortCards.map(ec => ({ ...ec, route: effortRoute(ec), comments: S.replies['effort:' + ec.id] || [], ideas: ideas.get(ec.id) || [] }));
    // Branch items are checked against live PR state every time the state is built: a merged or closed PR drops out.
    const gated = useDb() ? liveGate(listItems(db, { limit: 200 }), (S.derived && S.derived.prs) || {}) : null;
    // An item the live check could not verify carries the time its ledger rows were last updated, so the page can say "as of".
    const stampAsOf = it => {
      const refs = it.payload && it.payload.uncheckedRefs;
      if (!refs || !refs.length) return it;
      const q = db.prepare('SELECT MAX(updated_at) AS t FROM branches WHERE repo = ? AND branch = ?');
      const times = refs.map(r => (q.get(r.repo, r.branch) || {}).t).filter(Boolean).sort();
      return { ...it, payload: { ...it.payload, asOf: times[times.length - 1] || null } };
    };
    const items = gated ? gated.items.map(stampAsOf) : [];
    // The combined queue: cards and branch items in one rank order. Branch items reach the panel
    // through `items`; `queue` is the single ranked view of both. A parked or resolved branch item
    // is not queued (a due snooze reads as new again in toItem).
    const queue = useDb() ? combinedQueue(efforts, items.filter(i => i.source === 'branch' && i.group !== 'parked' && i.group !== 'resolved')) : [];
    return { board: withEffort, workerStatus: useDb() ? workerStatusByCard(db) : {}, stages: useDb() ? listStages(db) : defaultStages(), items, queueCheck: gated ? { dropped: gated.dropped, unchecked: gated.unchecked, at: new Date().toISOString() } : null, efforts, effortCards, cardQueue: cardQueue(efforts), reviewSession: reviewSession(efforts), queue, otherSuggestions: useDb() && !efforted ? otherSuggestions(db) : [], unassigned: efforted ? unassignedCards(db, placement) : [], effortOptions: efforted ? effortOptions(db) : [], model: useDb() ? modelPayload(db) : { efforts: [], tags: [] }, effortAliases: efforted ? Object.fromEntries(loadAliases(db)) : {}, look: useDb() ? getLook(db) : null, seenAt: useDb() ? getSeenAt(db) : null, error: S.error, warnings: [...S.decisions.errors, ...S.streamFiles.errors, ...(S.repliesError ? [S.repliesError] : []), ...(S.archiveError ? [S.archiveError] : []), ...S.cardFiles.errors, ...(S.scribe ? S.scribe.warnings : [])], boardAt: lastActivityAt(), scribe: S.scribe && { ...S.scribe, warnings: undefined }, live: liveObject(), chatReplies: chatReplies(), serverTime: new Date().toISOString() };
  }
  // The page's search box over the log: FTS5 with prefix matching in store mode, a plain term match on events.jsonl otherwise.
  // Terms are quoted for FTS5, so user text can never be read as query syntax.
  function searchPayload(raw, limit = 8) {
    // "pr1856", "pr-1856" and "#1856" are the number the log writes as "PR 1856" or "#1856": search for the number.
    const terms = String(raw || '').toLowerCase().split(/\s+/).filter(Boolean).map(t => t.replace(/^(?:pr-?|#)(\d+)$/, '$1')).slice(0, 8);
    if (!terms.length) return { events: [] };
    const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
    if (useDb()) {
      try {
        return { events: searchEvents(db, terms.join(' '), Math.min(Math.max(limit, 1), 50)).map(e => ({ seq: e.seq, at: e.at, kind: e.kind, taskId: e.task_id, streamId: e.stream_id, snippet: e.snippet })) };
      } catch (e) { return { events: [], error: 'search failed: ' + e.message }; }
    }
    const { events } = readEvents(join(DIR, 'events.jsonl'));
    return { events: events.filter(e => terms.every(t => (String(e.facts) + ' ' + e.kind + ' ' + e.card).toLowerCase().includes(t))).slice(-limit).reverse().map(e => ({ at: e.at, kind: e.kind, taskId: e.card, snippet: clip(e.facts, 160) })) };
  }
  // Store mode keeps the derived state in one cache row (the scribe reads it there); file mode keeps live.json for the file-mode scribe.
  function persistLive() { if (useDb()) { try { writeLiveCache(db, liveObject()); } catch (e) { log('live cache write failed:', e.message); } return; } try { writeFileAtomic(LIVE_FILE, JSON.stringify(liveObject(), null, 1) + '\n'); } catch (e) { log('live.json write failed:', e.message); } }
  let stateRev = 0; // moves on every state push: the briefing cache is keyed on it
  function broadcast() {
    stateRev += 1;
    summaryOnEvent();
    const data = JSON.stringify(statePayload());
    for (const res of clients) res.write(`event: state\ndata: ${data}\n\n`);
  }

  // ---- the two inputs that still come from files (store mode): decision folders and stream markdown.
  // A folder an outside tool writes becomes a card once, or its changed decisions.json is taken as new input (answers already stored are kept);
  // everything else in the files is a copy of the store and is never read back. Debounced, like the watchers; a failure is logged and the store stays as it is.
  let storeTimer = null, storeAfter = null;
  function ingestInputs() {
    try { ingestStreamFiles(db, { streamsDir: STREAMS_DIR, log }); } catch (e) { log('stream files not read:', e.message); }
    try { ingestErrors = ingestDecisionFolders(db, SESSIONS).errors; } catch (e) { log('decision folders not read:', e.message); }
    deriveItems(db);
  }
  function syncStore(after) {
    if (!useDb()) { if (after) after(); return; }
    clearTimeout(storeTimer);
    if (after) storeAfter = after;
    storeTimer = setTimeout(() => {
      const cb = storeAfter; storeAfter = null;
      ingestInputs();
      if (cb) cb();
    }, 200);
  }
  // An in-process write is already in the store in store mode: just reload the slice and broadcast. In file mode the
  // in-memory state was updated by the write itself, so the same reload is harmless.
  function afterWrite(reload = () => {}) { reload(); broadcast(); if (mirrors) mirrors.poke(); }

  // ---- card lifecycle events (card_opened, card_answered, card_needs_info, card_resolved) ----
  // They are ordinary events: in store mode one row in `events`, in file mode one line in events.jsonl.
  // They carry the card id and its stream, like any event (addEvent/makeEvent map card -> task_id, stream -> stream_id).
  const oneLine = s => String(s || '').replace(/\s+/g, ' ').trim();
  function cardEvents(cardId) {
    if (useDb()) return db.prepare(`SELECT kind, refs FROM events WHERE task_id = ? AND kind IN (${CARD_EVENT_KINDS.map(() => '?').join(', ')}) ORDER BY seq`).all(cardId, ...CARD_EVENT_KINDS);
    return readEvents(join(DIR, 'events.jsonl')).events.filter(e => e.card === cardId && CARD_EVENT_KINDS.includes(e.kind));
  }
  function writeCardEvent(card, kind, facts, actor = null) {
    const text = oneLine(facts).slice(0, 600);
    if (!text) return null;
    if (useDb()) return addEvent(db, { at: new Date().toISOString(), actor, card: card.id, stream: card.stream, kind, facts: text }, 'board');
    const r = appendEvent(join(DIR, 'events.jsonl'), makeEvent(card.id, kind, text, card.stream ? { stream: card.stream } : {}));
    return r.event ? r.event : null;
  }
  // One card_opened per open: while card_opened is the card's newest lifecycle event, a second post is
  // the same open (nothing happened on the card in between), so it is ignored.
  function noteCardOpened(card) {
    const log = cardEvents(card.id), last = log[log.length - 1];
    if (last && last.kind === 'card_opened') return null;
    return writeCardEvent(card, 'card_opened', `Opened the drawer on ${card.title || card.id}`);
  }
  function hasCardEvent(cardId, kind) { return cardEvents(cardId).some(e => e.kind === kind); }
  // A decision card that is stale (every linked PR and ticket is finished) is resolved once.
  function noteStaleResolutions(cards) {
    for (const c of cards) {
      if (!c.stale || !c.decision || hasCardEvent(c.id, 'card_resolved')) continue;
      writeCardEvent(c, 'card_resolved', `Decision card resolved as stale: ${c.title || c.id}`);
    }
  }
  // An earlier round of the same work is resolved once, naming the round that superseded it.
  function noteSupersededResolutions(superseded = []) {
    for (const s of superseded) {
      if (!s || !s.id || hasCardEvent(s.id, 'card_resolved')) continue;
      writeCardEvent({ id: s.id, stream: s.stream, title: s.title }, 'card_resolved', `Card superseded by ${s.byId}: ${s.title || s.id}`);
    }
  }
  // A delivered answer: card_needs_info when every answer asked for more information, else
  // card_answered (at least one real answer), and card_resolved when that leaves nothing required open.
  function noteAnswerEvents(card, rec, delivered) {
    if (!delivered || !card) return;
    if (card.decision) {
      const answers = rec.answers || [];
      if (!answers.length || answers.every(isNoteOnly)) return; // notes on open questions are no answer: no answered event, nothing resolves
      if (moreInfoOnly(answers, card.decision.items || [])) {
        writeCardEvent(card, 'card_needs_info', `Asked for more information on ${card.title || card.id}`);
        return;
      }
      writeCardEvent(card, 'card_answered', `Answers sent for ${card.title || card.id}`);
      // The inbox holds every send for this card, including the one just delivered.
      if (!openRequired(card, S.inbox).length) writeCardEvent(card, 'card_resolved', `Decision card resolved: every required question is answered on ${card.title || card.id}`);
    } else if (rec.option) {
      const options = (card.drawer && card.drawer.options) || [];
      if (isInfoOption(rec.option.id, options)) writeCardEvent(card, 'card_needs_info', `Asked for more information on ${card.title || card.id}`);
      else writeCardEvent(card, 'card_answered', `Answer sent for ${card.title || card.id}`);
    }
  }
  function reloadAll() { loadBoard(); reloadStreams(); rescanDecisions(); reloadReplies(); reloadArchive(); reloadCardFiles(); reloadScribe(); reloadInbox(); }
  const stateSignature = () => JSON.stringify([S.board, S.streamFiles, S.decisions, S.replies, S.archive, [...S.cardFiles.cards], S.inbox]);
  function onStoreChange() {
    syncStore(() => {
      const before = stateSignature();
      reloadAll();
      if (stateSignature() !== before) { broadcast(); refreshLive(false); }
    });
  }
  // In store mode a write from another process (bin/event.mjs, bin/reply.mjs, bin/ask.mjs, the scribe daemon, `bin/db.mjs`) is noticed by the
  // database's own change counter, not by watching a file. Its mirrors are flushed by that process or by the poll in lib/mirrors.mjs.
  let dataVersion = null, externalTimer = null;
  const readDataVersion = () => db.prepare('PRAGMA data_version').get().data_version;
  if (useDb()) {
    dataVersion = readDataVersion();
    // The worker status strips (lib/workerstatus.mjs) are read from the store when the payload is built, not held in S, so the signature cannot see them:
    // the poll compares them to what it last saw and pushes on a change (a script's agent-status.mjs write, a new event on a card with a worker).
    let workersSeen = JSON.stringify(workerStatusByCard(db));
    externalTimer = setInterval(() => {
      try {
        const v = readDataVersion();
        if (v !== dataVersion) {
          dataVersion = v; deriveItems(db);
          const before = stateSignature(), workers = JSON.stringify(workerStatusByCard(db)), workersMoved = workers !== workersSeen;
          workersSeen = workers; reloadAll();
          if (stateSignature() !== before) { broadcast(); refreshLive(false); } else if (workersMoved) broadcast();
        }
      } catch (e) { log('store poll failed:', e.message); }
    }, 1000);
    if (externalTimer.unref) externalTimer.unref();
  }

  let watchTimer = null;
  // Store mode never reads board.json, replies.json, archive.json or cards/ back: they are copies. Only file mode watches them.
  function onBoardChange() {
    if (useDb()) return;
    clearTimeout(watchTimer);
    watchTimer = setTimeout(() => { const before = S.board && JSON.stringify(S.board); loadBoard(); rescanDecisions(); broadcast(); if (!S.error && JSON.stringify(S.board) !== before) refreshLive(false); }, 250);
  }
  const watcher = watch(DIR, (ev, name) => { if (name === 'board.json') onBoardChange(); else if (name === 'replies.json') onRepliesChange(); else if (name === 'archive.json') onArchiveChange(); else if (/^scribe(-state\.json|\.off)$/.test(String(name))) onScribeChange(); });
  let cardsTimer = null, scribeTimer = null, cardsWatcher = null;
  function onCardsChange() { if (useDb()) return; clearTimeout(cardsTimer); cardsTimer = setTimeout(() => { if (reloadCardFiles()) { rescanDecisions(); broadcast(); refreshLive(false); } }, 250); }
  function onScribeChange() { clearTimeout(scribeTimer); scribeTimer = setTimeout(() => { if (reloadScribe()) broadcast(); }, 200); }
  if (!useDb()) { try { cardsWatcher = watch(CARDS_DIR, () => onCardsChange()); } catch (e) { log('not watching cards/, polling only:', e.message); } }
  let archiveTimer = null;
  function onArchiveChange() { if (useDb()) return; clearTimeout(archiveTimer); archiveTimer = setTimeout(() => { if (reloadArchive()) broadcast(); }, 200); }
  let repliesTimer = null;
  function onRepliesChange() { if (useDb()) return; clearTimeout(repliesTimer); repliesTimer = setTimeout(() => { if (reloadReplies()) broadcast(); }, 200); }
  let scanTimer = null;
  function onDecisionsChange() { if (useDb()) return onStoreChange(); clearTimeout(scanTimer); scanTimer = setTimeout(() => { if (rescanDecisions()) broadcast(); }, 400); }
  let streamTimer = null;
  function onStreamsChange() { if (useDb()) return onStoreChange(); clearTimeout(streamTimer); streamTimer = setTimeout(() => { if (reloadStreams()) { rescanDecisions(); broadcast(); } }, 300); }
  let streamsWatcher = null;
  try { if (existsSync(STREAMS_DIR)) streamsWatcher = watch(STREAMS_DIR, (ev, name) => { if (!name || String(name).endsWith('.md')) onStreamsChange(); }); } catch (e) { log('not watching stream files, polling only:', e.message); }
  let sessionsWatcher = null;
  try { if (existsSync(SESSIONS)) sessionsWatcher = watch(SESSIONS, { recursive: true }, (ev, name) => { if (name && /(^|[\\/])decisions([\\/]|$)/.test(String(name))) onDecisionsChange(); }); } catch (e) { log('not watching sessions, polling only:', e.message); }
  // safety net when a file-change event is late or lost (a busy machine): board.json by mtime (file mode), the rest by content
  let boardMtime = 0; try { boardMtime = statSync(BOARD_FILE).mtimeMs; } catch (e) { /* missing */ }
  const scanPoll = setInterval(() => {
    if (!useDb()) { try { const m = statSync(BOARD_FILE).mtimeMs; if (m !== boardMtime) { boardMtime = m; onBoardChange(); } } catch (e) { /* missing: loadBoard reports it on the next change */ } }
    onDecisionsChange(); onStreamsChange(); onRepliesChange(); onArchiveChange(); onCardsChange(); onScribeChange();
  }, 30000);

  // ---- live derivation and the GitHub event loop
  let refreshing = null;
  function refreshLive(force) {
    if (NO_DERIVE || !S.board) return Promise.resolve();
    if (refreshing) return refreshing;
    refreshing = deriver.refresh(force).then(() => { S.derived = deriver.snapshot(); persistLive(); broadcast(); shadowPass(); }).catch(e => log('derive failed:', e.message)).finally(() => { refreshing = null; });
    return refreshing;
  }
  // One reconcile: (optionally) re-read the inputs that still come from files, then a paced full derive.
  // It runs on startup, every RECONCILE_INTERVAL as a backstop, and when the Refresh button asks.
  async function reconcile({ force = true, reread = false } = {}) {
    if (reread) {
      if (useDb()) { ingestInputs(); reloadAll(); }
      else { loadBoard(); reloadStreams(); rescanDecisions(); reloadReplies(); reloadArchive(); reloadCardFiles(); reloadScribe(); }
      broadcast();
    }
    await refreshLive(force);
    if (useDb() && S.derived) { // the Done auto-archive (lib/donearchive.mjs); card_cols is only trusted once live data has loaded
      try { const r = runDoneArchive(db); if (r.archived.length) { log('done auto-archive:', r.archived.length, 'cards archived (setting', r.setting + ')'); afterWrite(reloadArchive); } if (r.failed.length) log('done auto-archive: refused', r.failed.length, '-', r.failed[0].error); }
      catch (e) { log('done auto-archive failed:', e.message); }
    }
    lastReconcileAt = new Date().toISOString();
    return lastReconcileAt;
  }
  const timer = NO_DERIVE ? null : setInterval(() => reconcile({ force: false }), RECONCILE_INTERVAL);
  // The notifications poller is the main GitHub source now; the reconcile above is only the
  // backstop. Paced by X-Poll-Interval (60 s by default) and backed off on failure.
  let notifyTimer = null;
  async function pollGithubEvents() {
    if (NO_DERIVE) return;
    let delay = 60e3;
    try {
      const r = await deriver.pollNotifications();
      delay = (r && r.retryInMs) || deriver.nextPollMs();
      // Push the poll time even on a 304: the header judges freshness from it, and one push a
      // minute is what the old two-minute derive did anyway.
      S.derived = deriver.snapshot(); persistLive(); broadcast();
    } catch (e) { log('github events poll failed:', e.message); }
    notifyTimer = setTimeout(pollGithubEvents, Math.max(5e3, delay));
    if (notifyTimer.unref) notifyTimer.unref();
  }
  // The user's own GitHub events (both accounts on this machine): pushes, PR opens/merges, reviews and comments
  // made from anywhere. Each account has its own timer and pace. A refetch lands through refetchBranch /
  // refetchPullRequest, like a notification, a local push and the ref watcher do.
  const userEventTimers = new Map();
  async function refetchForUserEvents(r) {
    const work = new Map(); // one refetch per PR, with every event time as a hint
    for (const p of r.prs) work.set(`${p.repo}#${p.number}`, { ...p, hints: [...p.hints] });
    const rest = [];
    for (const b of r.branches) {
      const n = prForBranch(b.repo, b.branch), w = n && work.get(`${b.repo}#${n}`);
      if (w) w.hints.push(...b.hints); else rest.push(b);
    }
    for (const w of work.values()) await refetchPullRequest(w.repo, w.number, null, 'events', w.hints);
    for (const b of rest) await refetchBranch(b.repo, b.branch, 'events', b.hints);
  }
  let closing = false;
  async function pollUserEvents(login) {
    if (NO_DERIVE || closing) return;
    let delay = 60e3;
    try {
      const r = await deriver.pollUserEvents(login);
      delay = (r && r.retryInMs) || deriver.nextUserEventsMs(login);
      if (r && r.ok && (r.prs.length || r.branches.length)) await refetchForUserEvents(r);
      S.derived = deriver.snapshot(); persistLive(); broadcast();
    } catch (e) { log('github user events poll failed:', e.message); }
    if (closing) return;
    const t = setTimeout(() => pollUserEvents(login), opts.userEventsMs ? opts.userEventsMs : Math.max(5e3, delay)); // userEventsMs is for tests
    if (t.unref) t.unref();
    userEventTimers.set(login, t);
  }
  if (!NO_DERIVE) { reconcile({ force: true }); pollGithubEvents(); for (const login of deriver.userEventLogins()) pollUserEvents(login); } else persistLive();
  const beat = setInterval(() => { for (const res of clients) res.write(': keepalive\n\n'); }, 25000);

  // ---- the scribe, in process: one pass now, then one every sweepMinutes. BOARD_NO_SCRIBE=1 turns it off (tests).
  // tick honors scribe.off itself; the log lines match bin/scribe.mjs so a terminal running it reads the same.
  const NO_SCRIBE = opts.noScribe ?? process.env.BOARD_NO_SCRIBE === '1';
  let scribeLoopTimer = null, scribeRunning = false;
  if (!NO_SCRIBE) {
    const { config } = loadConfig(DIR);
    const pass = async () => {
      if (scribeRunning) return;
      scribeRunning = true;
      try {
        const r = await tick({ dir: DIR, streamsDir: STREAMS_DIR, db: useDb() ? db : null, log: (...a) => log('scribe:', ...a), callModel });
        if (r.off) log('scribe: scribe.off present: not calling any model');
        else if (r.called.length || r.skipped.length) log(`scribe: pass: ${r.called.length} called, ${r.failed.length} failed, ${r.skipped.length} waiting`);
      } catch (e) { log('scribe: pass failed:', e.message); }
      finally { scribeRunning = false; }
    };
    pass();
    scribeLoopTimer = setInterval(pass, Math.max(1, config.sweepMinutes) * 60e3);
  }

  // ---- the PR sweep, in process: open PRs get a card or join the card of their effort. It talks to GitHub, so it runs 20 s after start and then every
  // sweepMinutes (10), never on the scribe's faster pass. BOARD_NO_SCRIBE=1 or BOARD_NO_SWEEP=1 turns it off (tests).
  let sweepTimer = null, sweepFirst = null, sweepRunning = false;
  if ((!NO_SCRIBE || opts.sweep) && process.env.BOARD_NO_SWEEP !== '1') {
    const { config } = loadConfig(DIR);
    const sweepFn = opts.sweep ?? sweepPrs;
    const sweepOnce = async () => {
      if (sweepRunning) return;
      sweepRunning = true;
      try {
        const r = await sweepFn({ dir: DIR, streamsDir: STREAMS_DIR, db: useDb() ? db : null, log: (...a) => log('scribe:', ...a) });
        if (r.created) onStoreChange();
      } catch (e) { log('scribe: sweep failed:', e.message); }
      finally { sweepRunning = false; }
    };
    sweepFirst = setTimeout(sweepOnce, opts.sweepFirstMs ?? 20e3); sweepFirst.unref();
    sweepTimer = setInterval(sweepOnce, Math.max(1, config.sweepMinutes) * 60e3); sweepTimer.unref();
  }

  // ---- helpers
  const json = (res, code, obj) => { const b = JSON.stringify(obj); res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(b); };
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8' };
  function readBody(req, limit = 1 << 20) {
    return new Promise((ok, no) => { let n = 0; const parts = []; req.on('data', c => { n += c.length; if (n > limit) { no(new Error('body too large')); req.destroy(); } else parts.push(c); }); req.on('end', () => ok(Buffer.concat(parts).toString('utf8'))); req.on('error', no); });
  }
  function serveFile(res, file, extra = {}) {
    let st; try { st = statSync(file); } catch (e) { res.writeHead(404); return res.end('not found'); }
    if (!st.isFile()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': st.size, 'x-content-type-options': 'nosniff', ...extra });
    createReadStream(file).pipe(res);
  }
  function inside(root, rel) { const p = resolve(root, rel); return p === root || p.startsWith(root + sep) ? p : null; }
  const CSP = "default-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

  // ---- uploads (raw body streamed to disk, 25 MB cap each)
  const uploads = new Map(); // id -> { path, name, size, type, used }
  function handleUpload(req, res, url) {
    const name = safeName(url.searchParams.get('name') || 'file'), type = (url.searchParams.get('type') || req.headers['content-type'] || '').slice(0, 100);
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > MAX_ATTACHMENT) { res.writeHead(413, { connection: 'close' }); return res.end(JSON.stringify({ ok: false, error: `${name} is over 25 MB` })); }
    const id = randomUUID(), path = join(UPLOADS, id + '-' + name);
    const out = createWriteStream(path); let size = 0, dead = false;
    req.on('data', c => { size += c.length; if (size > MAX_ATTACHMENT && !dead) { dead = true; out.destroy(); req.destroy(); try { unlinkSync(path); } catch (e) { /* gone */ } } });
    req.pipe(out);
    out.on('finish', () => { if (dead) return; uploads.set(id, { path, name, size, type, used: false }); json(res, 200, { ok: true, id, name, size }); });
    out.on('error', () => { if (!res.headersSent) json(res, 500, { ok: false, error: 'could not save the file' }); });
    req.on('close', () => { if (dead && !res.headersSent) { try { res.writeHead(413); res.end(); } catch (e) { /* closed */ } } });
  }

  // ---- answer, comment, chat
  const byClient = new Map(); // clientId -> { rec, file, role }; rebuilt from the inbox so a retry after a restart does not write twice. role is filled in when first needed (entryRole)
  for (const r of S.inbox) if (r.clientId) byClient.set(r.clientId, { rec: r, file: useDb() ? null : r._file });
  // A card id, or its short code in any case. An id wins; a code nobody has gives no card, and unknownCard says which it was.
  // One build of the board, indexed by long id. A bulk request takes one index and resolves every id or code against it: building the board per card cost two builds each.
  function cardIndex() {
    const byId = new Map();
    for (const c of allCards()) if (!byId.has(c.id)) byId.set(c.id, c);
    const survivor = id => (useDb() ? byId.get(survivorOf(db, 'tasks', id)) : undefined); // a merged item's id or code opens the item it was merged into
    const find = ref => { const c = byId.get(ref); if (c) return c; if (!looksLikeCode(ref)) return survivor(ref); const r = resolveCardRef(regDb, ref); return r.id ? byId.get(r.id) || survivor(r.id) : undefined; };
    const unknown = ref => { const r = looksLikeCode(ref) && !find(ref) ? resolveCardRef(regDb, ref) : {}; return r.error || 'unknown card'; };
    return { find, unknown };
  }
  const cardById = ref => cardIndex().find(ref);
  const unknownCard = ref => cardIndex().unknown(ref);
  const routeCtx = () => ({ streams: (mergedBoard() || { streams: [] }).streams, parents: (S.derived && S.derived.parents) || {}, ...chiefCtx() });
  const streamOf = c => (mergedBoard() || { streams: [] }).streams.find(s => s.id === c.stream);
  const roleLabel = role => (role === 'chief:ada' ? ADA_LABEL : DIALPAD_LABEL);
  // The role a saved send was for: the one it recorded; for an older record, the role its target address holds; else what its card or chat recipient points at now.
  function roleForRecord(rec) {
    const d = rec.delivery || {};
    if (d.role || rec.role) return d.role || rec.role;
    const row = d.target && regDb.prepare('SELECT role FROM agents WHERE address = ? ORDER BY id DESC').get(d.target);
    if (row) return row.role;
    if (rec.kind === 'chat') return rec.to && rec.to.id === 'ada-chief' ? 'chief:ada' : rec.to && !['chief', 'ada-chief'].includes(rec.to.id) ? 'lead:' + rec.to.id : 'chief:dialpad';
    const card = rec.card && cardById(rec.card.id);
    return card ? routeFor(card, routeCtx()).role : 'chief:dialpad';
  }
  const entryRole = entry => entry.role || (entry.role = roleForRecord(entry.rec));
  // Looks at the terminal before typing: it must exist and be live (hc send itself still refuses a terminal blocked on a dialog or holding a draft).
  // requireIdle also wants it at its prompt, for a send nobody asked for at this moment.
  async function checkTarget(target, requireIdle) {
    const g = await hcGet(target);
    if (!g.ok) return { ok: false, error: g.error };
    if (g.term.state !== 'live') return { ok: false, error: `terminal ${target} is not running` };
    if (requireIdle && !atPrompt(g.term)) return { ok: false, error: `terminal ${target} is busy, not at its prompt` };
    return { ok: true };
  }
  // Resolves the role to its current live holder (a lead with no live holder goes to its chief), then types the message there.
  // With nobody live in the chain the send is saved as held, not failed: releaseHeld delivers it when a holder registers.
  // inflight keeps the held-message sweep and a Retry from sending the same record twice.
  // A message to a terminal address goes to that terminal when it is live; every other record goes to whoever holds its role (or the chief above it).
  const holderFor = async (rec, role) => (rec.toAddress
    ? ((await checkTarget(rec.toAddress, false)).ok ? { address: rec.toAddress, role, requested: role, via: 'self' } : null)
    : resolveHolder(regDb, role, { live: a => checkTarget(a, false).then(c => c.ok) }));
  const inflight = new Set();
  async function deliver(entry, role, opts = {}) {
    const id = entry.rec.id;
    if (entry.rec.kind === 'message') return entry.rec.delivery || { status: 'held' }; // an agent message is never typed: the hook, check_inbox or the nudge reaches the reader
    if (inflight.has(id)) return entry.rec.delivery || { status: 'pending' };
    inflight.add(id);
    try { return await deliverTo(entry, role, opts); } finally { inflight.delete(id); }
  }
  async function deliverTo(entry, role, { requireIdle = false, redirectedFrom = null } = {}) {
    const msg = formatMessage({ ...entry.rec, file: entry.file });
    const rec0 = entry.rec;
    const res = await holderFor(rec0, role);
    const target = res ? res.address : null, got = res ? res.role : role, isChief = got.startsWith('chief:');
    const label = rec0.kind === 'chat' ? (isChief && !['chief', 'ada-chief'].includes(rec0.to.id) ? `${roleLabel(got)} (for ${rec0.to.label})` : rec0.to.id === 'ada-chief' ? ADA_LABEL : rec0.to.label) : roleLabel(got);
    let r;
    if (!res) r = { held: true, error: `Nobody is live as ${role}. Saved; it goes out when one registers.` };
    else { const pre = requireIdle ? await checkTarget(target, true) : { ok: true }; r = pre.ok ? await hcSend(target, msg) : pre; }
    const at = new Date().toISOString(), extra = redirectedFrom ? { redirectedFrom } : {};
    const delivery = r.held ? { status: 'held', role, label, at, error: r.error, ...extra }
      : r.ok ? { status: 'sent', target, role, label, at, ...(res.via === 'reports_to' ? { via: 'reports_to', resolvedRole: got } : {}), ...extra }
      : { status: 'failed', target, role, label, at, error: r.error, ...extra };
    const saved = useDb() ? updateInboxDelivery(db, entry.rec.id, delivery) : updateDelivery(entry.file, delivery);
    if (saved) entry.rec = saved;
    if (delivery.status === 'sent' && entry.rec.effort && entry.rec.card) { // New effort: the card opens once the chief has the message (a failed send leaves no card; Retry creates it)
      const w = writeEffortCard({ dir: CARDS_DIR, id: entry.rec.card.id, title: entry.rec.card.title, record: entry.rec, db: useDb() ? db : null });
      if (w.error) log('effort card not written:', w.error); else if (w.created) { reloadCardFiles(); if (useDb()) broadcast(); }
    }
    const dc = entry.decisionCard || (entry.rec.card && cardById(entry.rec.card.id));
    if (entry.rec.answers && entry.rec.answersFile && dc) {
      const patch = { recordId: entry.rec.id, delivery: { status: delivery.status, at: delivery.at, error: delivery.error || null } };
      try { if (useDb()) { recordSend(db, dc.id, patch); flushNow(); } else writeBoardAnswers(dc, patch); rescanDecisions(); } catch (e) { log('answers not updated:', e.message); }
    }
    const i = S.inbox.findIndex(x => x.id === entry.rec.id); if (i >= 0) S.inbox[i] = entry.rec; else S.inbox.push(entry.rec);
    persistLive();
    if (useDb()) afterWrite(reloadInbox); else broadcast(); // files: the in-memory inbox is already current
    return delivery;
  }
  async function handlePost(kind, req, res) {
    let b;
    try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const r = await processPost(kind, b);
    return json(res, r.code, r.body);
  }
  // The answer / comment / chat write path, shared by the page's POST routes and the briefing's input box. Returns { code, body }.
  async function processPost(kind, b) {
    const reply = (code, body) => ({ code, body });
    const clientId = String(b.clientId || '').slice(0, 80);
    if (!/^[\w-]{8,80}$/.test(clientId)) return reply(400, { ok: false, error: 'missing clientId' });
    const prior = byClient.get(clientId);
    if (prior) { // a retry: do not write twice, deliver again only if it failed
      if (prior.rec.delivery && prior.rec.delivery.status === 'sent') return reply(200, { ok: true, record: summary(prior.rec), delivery: prior.rec.delivery });
      const d = await deliver(prior, entryRole(prior));
      return reply(d.status === 'sent' ? 200 : 502, { ok: d.status === 'sent', saved: true, record: summary(prior.rec), delivery: d, error: d.error });
    }
    const text = String(b.text ?? b.notes ?? '').slice(0, 20000);
    const ups = (Array.isArray(b.uploads) ? b.uploads : []).slice(0, 10).map(id => uploads.get(String(id)));
    if (ups.some(u => !u || u.used)) return reply(400, { ok: false, error: 'an attachment is missing; send it again' });
    const rec = { kind, clientId, text };
    let role = 'chief:dialpad', decisionCard = null, answeredCard = null, second = false;
    if (kind === 'chat') {
      const to = String(b.to || 'chief'); const st = baseStreams().find(s => s.id === to);
      if (!['chief', 'ada-chief'].includes(to) && !st) return reply(400, { ok: false, error: 'unknown recipient' });
      rec.to = to === 'chief' ? { id: 'chief', label: 'Chief of staff' } : to === 'ada-chief' ? { id: 'ada-chief', label: 'Ada chief of staff' } : { id: st.id, label: st.lead ? st.lead.name : st.name + ' lead' };
      if (b.effort === true) { // New effort: a chat to a chief that also opens its own card (cards/<id>.json), so replies via reply.mjs <card id> show there
        if (!['chief', 'ada-chief'].includes(to)) return reply(400, { ok: false, error: 'a new effort goes to a chief of staff' });
        const title = effortTitle(text), known = new Set([...(S.board ? S.board.cards : []).map(c => c.id), ...[...S.cardFiles.cards.values()].map(c => c.id)]);
        const id = effortCardId({ title, ada: to === 'ada-chief', cardsDir: CARDS_DIR, taken: x => known.has(x) });
        rec.effort = true; rec.card = { id, title, stream: EFFORT_STREAM, streamName: EFFORT_STREAM_NAME };
      }
      if (to === 'ada-chief') role = 'chief:ada';
      else if (st) role = 'lead:' + st.id; // a lead with no live holder falls back to its own chief when the send is typed
    } else if (kind === 'comment' && String(b.cardId || '').startsWith('effort:')) {
      // A comment from an effort's drawer: to the effort's lead, or its chief when no lead is live (lib/route.mjs effortRouteFor).
      const ref = String(b.cardId).slice('effort:'.length), id = useDb() ? resolveEffort(db, ref) : null;
      const e = id && db.prepare('SELECT id, title, stream_id, state FROM efforts WHERE id = ?').get(id);
      if (!e) return reply(400, { ok: false, error: `no effort "${ref.slice(0, 60)}"` });
      if (!['open', 'parked'].includes(e.state)) return reply(400, { ok: false, error: `effort ${e.id} is ${e.state === 'done' ? 'archived' : e.state}; restore it first` });
      rec.card = { id: 'effort:' + e.id, title: e.title, stream: e.stream_id || e.id, streamName: e.title };
      rec.lead = ''; role = effortRoute(e).role;
    } else {
      const card = cardById(String(b.cardId || ''));
      if (!card) return reply(400, { ok: false, error: unknownCard(b.cardId) });
      answeredCard = card;
      const st = streamOf(card);
      rec.card = { id: card.id, title: card.title, stream: card.stream, streamName: st ? st.name : card.stream };
      role = routeFor(card, routeCtx()).role;
      if (kind === 'comment') rec.lead = st && st.lead ? st.lead.name : '';
      if (kind === 'answer' && card.auto === 'decision') {
        const v = validateAnswers(card, b.answers);
        if (v.error) return reply(400, { ok: false, error: v.error });
        rec.answers = v.answers; rec.key = card.decision.key; rec.answersFile = join(card.decision.dir, 'board-answers.json'); decisionCard = card;
        second = !!(card.decision.answered || [...byClient.values()].some(x => x.rec.card && x.rec.card.id === card.id && x.rec.delivery && x.rec.delivery.status !== 'failed'));
      } else if (kind === 'answer') {
        const oid = b.optionId ? String(b.optionId) : null;
        const opt = oid && (card.drawer.options || []).find(o => o.id === oid);
        if (oid && !opt) return reply(400, { ok: false, error: 'unknown option' });
        rec.option = opt ? { id: opt.id, label: opt.label } : null;
      }
    }
    if (!text.trim() && !ups.length && kind !== 'answer') return reply(400, { ok: false, error: 'nothing to send' });
    let written;
    try {
      written = useDb()
        ? createInboxRecord(db, { inboxDir: INBOX, rec: { ...rec, delivery: { status: 'pending', role } }, uploads: ups })
        : writeRecord(INBOX, { ...rec, delivery: { status: 'pending', role } }, ups);
    } catch (e) { return reply(413, { ok: false, error: e.message }); }
    for (const u of ups) u.used = true;
    const entry = { rec: written.record, file: written.file, role, decisionCard };
    byClient.set(clientId, entry); S.inbox.push(written.record);
    if (decisionCard) { // the answers file is for the chief; a failure here must not lose the send (the inbox record has everything)
      const send = { recordId: written.record.id, at: written.record.at, key: rec.key, answers: rec.answers, ...sendContext(decisionCard, rec.answers), files: written.record.files.map(f => ({ name: f.name, path: f.path, size: f.size, type: f.type })), delivery: { status: 'pending' } };
      try { if (useDb()) { recordSend(db, decisionCard.id, send); flushNow(); } else writeBoardAnswers(decisionCard, send); rescanDecisions(); }
      catch (e) { log('answers not recorded:', e.message); }
    }
    const d = await deliver(entry, role);
    if (kind === 'answer') noteAnswerEvents(answeredCard, entry.rec, d.status === 'sent');
    log(kind, entry.rec.id, d.status, d.error || '');
    return reply(d.status === 'sent' ? 200 : 502, { ok: d.status === 'sent', saved: true, second, record: summary(entry.rec), delivery: d, error: d.error });
  }

  // Held messages go out, oldest first, once their role (or the chief above it) has a live holder. Safe to call at any time:
  // a message with no live holder stays held and is not rewritten. -> { sent, failed, held }
  let releasing = null;
  function releaseHeld() {
    if (releasing) return releasing;
    releasing = (async () => {
      const out = { sent: 0, failed: 0, held: 0 }, liveRole = new Map();
      if (useDb()) { reloadInbox(); for (const r of S.inbox) if (r.clientId && !byClient.has(r.clientId)) byClient.set(r.clientId, { rec: r, file: null }); } // a message an agent stored through send_message is picked up here
      const entries = [...byClient.values()].filter(e => isHeld(e.rec) && e.rec.kind !== 'message').sort((a, b) => String(a.rec.at).localeCompare(String(b.rec.at)));
      for (const e of entries) {
        const role = entryRole(e);
        if (!liveRole.has(role)) liveRole.set(role, !!(await holderFor(e.rec, role)));
        if (!liveRole.get(role)) { out.held += 1; continue; }
        const d = await deliver(e, role);
        if (d.status === 'sent') { out.sent += 1; if (e.rec.kind === 'answer' && e.rec.card) noteAnswerEvents(cardById(e.rec.card.id), e.rec, true); } else if (d.status === 'held') out.held += 1; else out.failed += 1;
      }
      if (out.sent) log('released', out.sent, 'held message(s)');
      out.nudged = (await nudgeUnread()).nudged; // an agent message that waited for a holder: a nudge now that one is live
      return out;
    })().finally(() => { releasing = null; });
    return releasing;
  }
  const HELD_SWEEP_MS = Number(process.env.BOARD_HELD_SWEEP_MS) || 20000; // a terminal that comes back live without re-registering also gets its held messages
  // An agent message is only stored (send_message); the hook and check_inbox deliver it. When it is still unread after HELD_SWEEP_MS and its holder's terminal
  // is live, the board types ONE tiny line with hc: a count, never message text. inbox.nudged_at makes it once per message; a failed hc send is tried again.
  // A role with no live holder keeps its messages (no nudge), and gets it on the first pass after someone registers (releaseHeld calls this).
  let nudging = null;
  function nudgeUnread({ minAgeMs = HELD_SWEEP_MS } = {}) {
    if (!useDb()) return Promise.resolve({ nudged: 0 });
    if (nudging) return nudging;
    nudging = (async () => {
      // The nudge is an adapter for Herdr terminals, nothing more: when Herdr is not running (hc ls fails) the board makes no per-terminal calls at all.
      // The Stop hook, check_inbox and waking a run do not depend on it.
      if (!(await hcLs()).ok) return { nudged: 0, skipped: 'herdr is not running' };
      const cutoff = new Date(Date.now() - minAgeMs).toISOString();
      const offeredCut = new Date(Date.now() - OFFER_GRACE_MS).toISOString(); // a message the Stop hook offered a moment ago is on its way: no nudge yet
      const rows = db.prepare("SELECT id, role, data FROM inbox WHERE kind = 'message' AND read_at IS NULL AND nudged_at IS NULL AND role IS NOT NULL AND at <= ? ORDER BY at, id").all(cutoff)
        .filter(r => { const o = offeredOf(r); return !o || o.at <= offeredCut; });
      const byAddress = new Map();
      for (const key of new Set(rows.map(r => r.role))) {
        const address = key.startsWith('address:') ? key.slice(8) : (holderOf(regDb, key) || {}).address;
        if (!address || !(await checkTarget(address, false)).ok) continue;
        byAddress.set(address, [...(byAddress.get(address) || []), ...rows.filter(r => r.role === key).map(r => r.id)]);
      }
      let nudged = 0;
      for (const [address, ids] of byAddress) {
        const still = ids.filter(id => db.prepare('SELECT 1 FROM inbox WHERE id = ? AND read_at IS NULL AND nudged_at IS NULL').get(id)); // read while we looked: no nudge
        if (!still.length) continue;
        const sent = await hcSend(address, `inbox: ${still.length} unread, run check_inbox`);
        if (!sent.ok) { log('nudge to', address, 'failed:', sent.error); continue; }
        const at = new Date().toISOString();
        for (const id of still) db.prepare('UPDATE inbox SET nudged_at = ? WHERE id = ? AND nudged_at IS NULL').run(at, id);
        nudged += still.length;
      }
      if (nudged) log('nudged', nudged, 'unread message(s)');
      return { nudged };
    })().finally(() => { nudging = null; });
    return nudging;
  }
  // Messages nobody can read: unread past STUCK_AFTER_MS behind a holder that is gone become one card for the user (lib/stuckmail.mjs). At most one pass a minute.
  const STUCK_AFTER = Number(process.env.BOARD_STUCK_AFTER_MS) || STUCK_AFTER_MS, STUCK_SWEEP_MS = Number(process.env.BOARD_STUCK_SWEEP_MS) || 60000, STUCK_START = Number(process.env.BOARD_STUCK_START_MS) || STUCK_START_MS; // agents launched and not started within STUCK_START (lib/stuckstart.mjs)
  let stuckAt = 0, stuckSweep = null;
  function sweepStuck() {
    if (!useDb() || stuckSweep || Date.now() - stuckAt < STUCK_SWEEP_MS) return Promise.resolve();
    stuckAt = Date.now();
    stuckSweep = raiseStuckCards(db, { afterMs: STUCK_AFTER, live: async a => (await checkTarget(a, false)).ok, sessions: SESSIONS, dir: DIR }).then(r => {
      if (r.error) log('stuck-message card not raised:', r.error);
      if (r.raised.length) { log('raised', r.raised.length, 'card(s) for messages nobody is reading'); deriveItems(db); afterWrite(reloadAll); }
    }).then(() => sweepStuckStarts(db, { afterMs: STUCK_START, sessions: SESSIONS, dir: DIR })).then(r => {
      if (r.error) log('stuck-start card not raised:', r.error);
      if (r.raised.length || r.cleared.length) { log('stuck-start cards: raised', r.raised.length, 'cleared', r.cleared.length); deriveItems(db); afterWrite(reloadAll); }
    }).then(() => sweepReportInbox(db, { dir: DIR, sessions: SESSIONS, log })).then(r => {
      if (r.posted.length || r.carded.length || r.cleared.length) { log('report inbox: posted', r.posted.length, 'carded', r.carded.length, 'cleared', r.cleared.length); deriveItems(db); afterWrite(reloadAll); }
    }).finally(() => { stuckSweep = null; });
    return stuckSweep;
  }
  // A holder whose terminal hc no longer lists (or lists as finished) stops being the role's holder (lib/agents.mjs expireStale), so routing and the registry skip it.
  // hc is asked at most once a minute; when it cannot answer nothing expires.
  let lastExpire = 0;
  async function expireStaleHolders({ force = false } = {}) {
    if (!useDb() || (!force && Date.now() - lastExpire < 60000)) return [];
    lastExpire = Date.now();
    const ls = await hcLs();
    if (!ls.ok) return [];
    const gone = expireStale(regDb, { terminals: ls.terminals });
    for (const g of gone) log('expired holder', g.role, g.address, g.why);
    return gone;
  }
  // A pending send that nothing is sending now (not in flight) and is older than 30 s is a cut-off one: hold it so releaseHeld retries it.
  function holdCutOffSends() {
    if (!useDb()) return;
    const cut = holdStalePending(db, { skip: inflight });
    if (cut.length) { log('held', cut.length, 'cut-off send(s):', cut.join(', ')); afterWrite(reloadInbox); }
  }
  const heldTimer = setInterval(() => { holdCutOffSends(); expireStaleHolders().catch(e => log('holder expiry failed:', e.message)); (S.inbox.some(r => isHeld(r) && r.kind !== 'message') ? releaseHeld() : nudgeUnread()).catch(e => log('held release failed:', e.message)); sweepStuck().catch(e => log('stuck sweep failed:', e.message)); }, HELD_SWEEP_MS); heldTimer.unref();
  expireStaleHolders({ force: true }).then(() => releaseHeld()).catch(e => log('holder expiry failed:', e.message));

  // ---- a daily copy of the store (lib/backup.mjs): shortly after start (unless one under 23 h old exists) and every 24 h, into <board dir>/backups,
  // then copies older than 14 days go (the newest 3 are kept whatever their age). A failed copy is logged and tried again at the next tick.
  const NO_BACKUP = opts.noBackup ?? process.env.BOARD_NO_BACKUP === '1';
  const backupDir = backupsDirOf(DB_FILE);
  function dailyBackup() {
    if (!useDb() || NO_BACKUP || closing) return;
    try {
      const r = backupIfDue(DB_FILE, backupDir);
      if (r.file) log('backup', r.file, r.removed.length ? `(rotated away ${r.removed.join(', ')})` : '');
    } catch (e) { log('backup failed:', e.message); }
  }
  const backupFirst = setTimeout(dailyBackup, opts.backupDelayMs ?? 5000); backupFirst.unref();
  const backupTimer = setInterval(dailyBackup, opts.backupEveryMs ?? 24 * 3600e3); backupTimer.unref();

  // ---- POST /api/hooks/stop: the Claude Code Stop hook. The body is the hook's JSON (session_id, stop_hook_active, ...), X-Hc-Terminal the caller's terminal (may be empty).
  // The answer is an empty 200 (nothing to deliver, caller unknown, loop guard, kill switch off, any error: it fails open) or { decision: 'block', reason }
  // with up to five unread agent messages, marked read in the same transaction. No hc call, no network. A request with an Origin header is refused (a web page
  // must not drain messages); curl sends none. The rules setting inbox_hook is the kill switch.
  async function handleStopHook(req, res) {
    const empty = () => { res.writeHead(200, { 'content-length': '0', 'cache-control': 'no-store' }); res.end(); };
    if (req.method !== 'POST') { res.writeHead(405); return res.end('method not allowed'); }
    if (req.headers.origin !== undefined) { res.writeHead(403, { 'content-type': 'text/plain' }); return res.end('Forbidden: the hook takes no browser requests'); }
    if (!mcpHost(req, res)) return;
    try {
      let b = {}; try { b = JSON.parse(await readBody(req)) || {}; } catch { b = null; }
      if (!b || !useDb() || !rules.settings().inbox_hook) return empty();
      const terminal = String(req.headers['x-hc-terminal'] || '').trim();
      const r = stopHookReply(db, { address: terminal, session: typeof b.session_id === 'string' ? b.session_id : '', stopHookActive: b.stop_hook_active === true });
      if (!r) return empty();
      json(res, 200, { decision: r.decision, reason: r.reason });
      logCall(db, { tool: 'inbox_hook', source: 'hook', args: { terminal, session: b.session_id, delivered: r.delivered } });
      afterWrite(reloadInbox);
    } catch (e) { log('stop hook failed:', e.message); if (!res.headersSent) empty(); }
  }
  const agentHandle = agentRoutes(agentsApi, { json, readBody, log });

  // Sends an already-saved record to the chief its card belongs to now, once, when it first went to the wrong one.
  // Same path as Retry, with the target changed; only done while that chief is at its prompt, otherwise the record shows Failed + Retry.
  async function handleRedeliver(req, res) {
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const entry = [...byClient.values()].find(x => x.rec.id === String(b.recordId || ''));
    if (!entry || !entry.rec.card || !['answer', 'comment'].includes(entry.rec.kind)) return json(res, 400, { ok: false, error: 'unknown record' });
    const card = cardById(entry.rec.card.id); if (!card) return json(res, 400, { ok: false, error: 'the card is gone' });
    const route = routeFor(card, routeCtx()), wasRole = entryRole(entry), was = (entry.rec.delivery && entry.rec.delivery.target) || wasRole;
    if (entry.rec.delivery && entry.rec.delivery.redirectedFrom) return json(res, 409, { ok: false, error: 'already re-sent once' });
    if (route.role === wasRole) return json(res, 409, { ok: false, error: 'it already went to the right chief' });
    entry.role = route.role;
    const d = await deliver(entry, route.role, { requireIdle: true, redirectedFrom: was });
    log('redelivered', entry.rec.id, was, '->', route.role, d.status, d.error || '');
    json(res, d.status === 'sent' ? 200 : 502, { ok: d.status === 'sent', record: summary(entry.rec), delivery: d, error: d.error });
  }

  // ---- ask the chief about a card: POST /api/ask-chief { cardId } (id or short code)
  // One line typed into the terminal of the chief that owns the card, through the same registry path as a comment (held when nobody is live).
  // It is not a comment: the card gets no record, the conversation happens in the chief's terminal.
  function recentEvents(cardId, n) {
    const skip = new Set(['progress', ...CARD_EVENT_KINDS]);
    const rows = useDb() ? db.prepare('SELECT at, kind, facts FROM events WHERE task_id = ? AND shadow = 0 ORDER BY seq DESC LIMIT 20').all(cardId)
      : readEvents(join(DIR, 'events.jsonl')).events.filter(e => e.card === cardId).reverse().map(e => ({ at: e.at, kind: e.kind, facts: e.facts }));
    return rows.filter(e => !skip.has(e.kind)).slice(0, n).reverse();
  }
  async function handleAskChief(req, res) {
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const card = cardById(String(b.cardId || ''));
    if (!card) return json(res, 400, { ok: false, error: unknownCard(b.cardId) });
    const route = routeFor(card, routeCtx()), code = codes.code(card.id);
    const text = buildAskMessage({ card, code, url: `http://${req.headers.host}/#card=${encodeURIComponent(card.id)}`, events: recentEvents(card.id, 3) });
    const rec = { kind: 'ask', clientId: 'ask-' + randomUUID(), text, about: { id: card.id, title: card.title, code }, delivery: { status: 'pending', role: route.role } };
    let written;
    try { written = useDb() ? createInboxRecord(db, { inboxDir: INBOX, rec }) : writeRecord(INBOX, rec, []); } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
    const entry = { rec: written.record, file: written.file, role: route.role };
    byClient.set(rec.clientId, entry); S.inbox.push(written.record);
    const d = await deliver(entry, route.role);
    log('ask-chief', card.id, d.status, d.error || '');
    json(res, d.status === 'failed' ? 502 : 200, { ok: d.status !== 'failed', status: d.status, code, role: route.role, label: d.label, target: d.target || null, error: d.error || null });
  }

  // ---- archive / restore
  async function handleArchive(req, res) {
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const card = cardById(String(b.cardId || ''));
    if (!card) return json(res, 400, { ok: false, error: unknownCard(b.cardId) });
    const r = archiveCard(card, b.archived !== false, b.reason);
    if (r.error) return json(res, 500, { ok: false, error: r.error });
    afterWrite(reloadArchive);
    log(r.archived ? 'archived' : 'restored', card.id);
    json(res, 200, { ok: true, archived: r.archived, at: r.at });
  }
  // The one archive write path: the store (or archive.json) write, the card_resolved event and the rule hooks. The single and the bulk route both use it.
  function archiveCard(card, on, why) {
    const r = useDb()
      ? setArchivedInStore(db, { id: card.id, title: card.title, archived: on, reason: oneLine(why).slice(0, 300) || null })
      : setArchived({ dir: DIR, id: card.id, title: card.title, archived: on });
    if (r.error) return r;
    if (r.archived) writeCardEvent(card, 'card_resolved', `Card archived: ${card.title || card.id}`, 'user');
    if (r.archived && useDb()) rules.onArchived({ id: card.id, reason: oneLine(why) || null, by: 'user' }).catch(e => log('stream line failed:', e.message));
    return r;
  }
  // Archive selected: POST /api/archive-bulk { cardIds: [...], reason? }. Every id is checked first; one unknown card writes nothing.
  // Each card gets its own archive record and event, exactly as if archived one at a time. For the page only (the same Origin and X-Board-Request gate).
  async function handleArchiveBulk(req, res) {
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    if (!Array.isArray(b.cardIds) || !b.cardIds.length) return json(res, 400, { ok: false, error: 'cardIds must be a non-empty list' });
    if (b.cardIds.length > BULK_MAX) return json(res, 400, { ok: false, error: `at most ${BULK_MAX} cards at a time` });
    const cards = [], unknown = [], lookup = cardIndex(), seen = new Set();
    for (const ref of b.cardIds) { const c = lookup.find(String(ref || '')); if (c) { if (!seen.has(c.id)) { seen.add(c.id); cards.push(c); } } else unknown.push(String(ref || '')); }
    if (unknown.length) return json(res, 400, { ok: false, error: `unknown card: ${unknown.join(', ')}`, unknown });
    const archived = [];
    for (const c of cards) {
      const r = archiveCard(c, true, b.reason);
      if (r.error) return json(res, 500, { ok: false, error: r.error, archived });
      archived.push(c.id);
    }
    afterWrite(reloadArchive);
    log('archived in bulk', archived.length);
    json(res, 200, { ok: true, archived });
  }

  // ---- rules: GET /api/rules/settings, POST /api/rules/settings { archive_on_merge?, stream_line_on_archive?, cleanup_after_archive? },
  // GET /api/jobs[?card=<id>], POST /api/jobs/<id>/retry (a refused or failed cleanup job, after the user pushed)
  async function handleRules(req, res, url) {
    if (!useDb()) return json(res, 409, { ok: false, error: 'rules and cleanup jobs need the SQLite store (BOARD_STORE=sqlite)' });
    if (url.pathname === '/api/rules/settings') {
      if (req.method === 'GET') return json(res, 200, { ok: true, settings: rules.settings() });
      if (req.method !== 'POST') { res.writeHead(405); return res.end('method not allowed'); }
      let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
      const r = rules.setSettings(b);
      if (r.error) return json(res, 400, { ok: false, error: r.error });
      log('rule settings changed', JSON.stringify(b));
      return json(res, 200, { ok: true, settings: r.settings });
    }
    if (url.pathname === '/api/spawn/settings') { // the run settings (lib/spawnsettings.mjs): worktree folder, allowed folders, limits, PATH, claude binary
      const cfgOpts = { env: opts.spawn && opts.spawn.env || process.env, home: opts.spawn && opts.spawn.home || homedir() };
      if (req.method === 'GET') return json(res, 200, { ok: true, settings: readSpawnSettings(db, cfgOpts) });
      if (req.method !== 'POST') { res.writeHead(405); return res.end('method not allowed'); }
      let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
      const r = saveSpawnSettings(db, b, cfgOpts);
      if (r.error) return json(res, 400, { ok: false, error: r.error });
      log('run settings changed', JSON.stringify(Object.keys(b || {})));
      return json(res, 200, { ok: true, settings: r.settings });
    }
    if (url.pathname === '/api/jobs') {
      if (req.method !== 'GET') { res.writeHead(405); return res.end('method not allowed'); }
      return json(res, 200, { ok: true, jobs: rules.jobs(url.searchParams.get('card')) });
    }
    if (req.method !== 'POST') { res.writeHead(405); return res.end('method not allowed'); }
    const r = rules.retry(decodeURIComponent(url.pathname.split('/')[3]));
    if (r.error) return json(res, 400, { ok: false, error: r.error });
    return json(res, 200, { ok: true, job: r.job });
  }

  // ---- card lifecycle from the page: POST /api/card-event { cardId, kind } ----
  // The drawer reports that a decision card was opened. Only card_opened comes from the page; the
  // other kinds are written by the server at the moment they happen (a send, a resolution).
  async function handleCardEvent(req, res) {
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const kind = String(b.kind || '');
    if (!CARD_EVENT_KINDS.includes(kind)) return json(res, 400, { ok: false, error: `unknown card event "${kind.slice(0, 40)}"` });
    if (kind !== 'card_opened') return json(res, 400, { ok: false, error: 'the page may only report card_opened' });
    const card = cardById(String(b.cardId || ''));
    if (!card) return json(res, 400, { ok: false, error: unknownCard(b.cardId) });
    if (!card.decision) return json(res, 400, { ok: false, error: 'card_opened is only for decision cards' });
    const ev = noteCardOpened(card);
    if (ev) broadcast(); // the effort rank reads card_opened
    return json(res, 200, { ok: true, written: !!ev, kind });
  }

  // ---- stages (the board's columns): editable data in the store. File mode has no store to change, so it refuses with a message the page shows.
  async function handleStages(req, res, url) {
    const fileMode = () => json(res, 409, { ok: false, error: 'the store is not on: stages can only be changed when the board runs from its SQLite store (BOARD_STORE=sqlite)' });
    if (!useDb()) return fileMode();
    if (req.method === 'POST' && url.pathname === '/api/stages') {
      let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
      const r = upsertStage(db, b);
      if (r.error) return json(res, 400, { ok: false, error: r.error });
      afterWrite();
      log('stage saved', r.stage.id, r.stage.name);
      return json(res, 200, { ok: true, stage: r.stage });
    }
    if (req.method === 'DELETE' && url.pathname.startsWith('/api/stages/')) {
      const id = decodeURIComponent(url.pathname.slice('/api/stages/'.length));
      const r = removeStage(db, id);
      if (r.error) return json(res, r.status || 409, { ok: false, error: r.error });
      afterWrite();
      log('stage removed', r.id);
      return json(res, 200, { ok: true, id: r.id });
    }
    return json(res, 405, { ok: false, error: 'method not allowed' });
  }

  // ---- items (the Now panel) and pausing a card ----
  // Both live in the store: file mode has no items or paused columns to change, so it refuses with a message the page shows.
  const BULK_MAX = 500; // cards per bulk request
  const storeOnly = res => json(res, 409, { ok: false, error: 'the store is not on: items and pause need the board to run from its SQLite store (BOARD_STORE=sqlite)' });
  async function handleItems(req, res) {
    if (!useDb()) return storeOnly(res);
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    // `until` (with state parked) snoozes: it hides until that time and comes back on its own.
    const r = setItemState(db, b.id, b.state, { until: b.until });
    if (r.error) return json(res, 400, { ok: false, error: r.error });
    afterWrite();
    return json(res, 200, { ok: true, item: r.item });
  }
  // The Now panel was opened or closed: one stored timestamp, so "last looked" survives a reload.
  async function handleLook(req, res) {
    if (!useDb()) return storeOnly(res);
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    if (typeof b.open !== 'boolean') return json(res, 400, { ok: false, error: 'open must be true or false' });
    if (b.seen != null && typeof b.seen !== 'boolean') return json(res, 400, { ok: false, error: 'seen must be true or false' });
    const look = setLook(db, { open: b.open, seen: b.seen === true });
    if (b.open) { try { startConnectorRefresh(); } catch (e) { log('connector refresh not started:', e.message); } } // in the background: the open never waits for it
    if (b.open && summaryWriter) { try { summaryWriter.request('open'); } catch (e) { log('summary: request failed:', e.message); } }
    return json(res, 200, { ok: true, look, seenAt: getSeenAt(db) });
  }
  async function handleRelease(req, res) {
    if (!useDb()) return storeOnly(res);
    let b = {};
    try { const text = await readBody(req); b = text ? JSON.parse(text) : {}; } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    if (b.ids != null && !Array.isArray(b.ids)) return json(res, 400, { ok: false, error: 'ids must be an array' });
    const r = releaseItems(db, b.ids || null);
    afterWrite();
    return json(res, 200, { ok: true, released: r.released });
  }
  async function handlePause(req, res) {
    if (!useDb()) return storeOnly(res);
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const card = cardById(String(b.cardId || ''));
    if (!card) return json(res, 400, { ok: false, error: unknownCard(b.cardId) });
    const r = setTaskPaused(db, { id: card.id, paused: b.paused !== false, reason: b.reason });
    if (r.error) return json(res, 400, { ok: false, error: r.error });
    // The pause lives on the task row, so re-read the cards before the push; every source can be paused.
    afterWrite(() => { loadBoard(); reloadCardFiles(); rescanDecisions(); });
    log(r.paused ? 'paused' : 'resumed', card.id);
    return json(res, 200, { ok: true, cardId: card.id, paused: r.paused, at: r.at, reason: r.reason });
  }
  // Hold: any card set aside until a time (POST /api/hold { cardId, until, reason? }); until = null brings it back now.
  // Stored on the task row like pause; the column is derived at read time, so an expired hold needs no write.
  async function handleHold(req, res) {
    if (!useDb()) return storeOnly(res);
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const card = cardById(String(b.cardId || ''));
    if (!card) return json(res, 400, { ok: false, error: unknownCard(b.cardId) });
    if (b.until != null && typeof b.until !== 'string') return json(res, 400, { ok: false, error: 'until must be a date and time, or null to bring the card back' });
    const r = setTaskHold(db, { id: card.id, until: b.until ?? null, reason: b.reason });
    if (r.error) return json(res, 400, { ok: false, error: r.error });
    afterWrite(() => { loadBoard(); reloadCardFiles(); rescanDecisions(); });
    log(r.held ? 'held until ' + r.until : 'hold cleared', card.id);
    return json(res, 200, { ok: true, cardId: card.id, held: r.held, until: r.until, reason: r.reason });
  }
  // ---- the board model's operations (lib/ops.mjs): POST /api/op { op, args } is a person on the page (actor kind human; the board's Origin and X-Board-Request gate
  // is what says so). Scripts and agents reach the same layer as agents (bin/op.mjs). A refusal writes nothing: 403 not allowed, 409 the caller must choose or confirm.
  const OP_STATUS = { refused: 403, choose: 409, confirm: 409, conflict: 409, not_found: 404, invalid: 400 };
  async function handleOp(req, res) {
    if (!useDb()) return storeOnly(res);
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const args = b.args && typeof b.args === 'object' ? { ...b.args } : {};
    // Cards are named by id or short code on the page; resolve a card or an effort through the board's own lookups first.
    for (const k of ['item', 'into']) if (args[k] && b.op !== 'merge_efforts') { const c = cardById(String(args[k])); if (c) args[k] = c.id; }
    const r = runOp(db, { op: b.op, args, actorKind: 'human', actor: 'user' });
    if (!r.ok) return json(res, OP_STATUS[r.code] || 400, r);
    afterWrite(() => { loadBoard(); reloadCardFiles(); rescanDecisions(); });
    log('op', b.op, r.itemId || r.effortId || '');
    return json(res, 200, r);
  }
  // POST /api/idea { effort, title, note? }: "Send to chief to evaluate". Adds the idea (status potential) and stores one message for the effort's chief
  // (the send_message path: nothing is typed into a terminal). Setting accepted or dropped, or any other status, is POST /api/op set_idea_status.
  async function handleIdea(req, res) {
    if (!useDb()) return storeOnly(res);
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const r = addIdeaAndAsk(db, { effort: String(b.effort || ''), title: b.title, note: b.note, dir: DIR });
    if (!r.ok) return json(res, OP_STATUS[r.code] || 400, r);
    afterWrite(() => { loadBoard(); reloadCardFiles(); rescanDecisions(); });
    log('idea', r.ideaId, 'to', r.to);
    return json(res, 200, r);
  }
  // POST /api/batch { ops: [{ op, args }], confirm? }: several operations as a person, one transaction, one undo ({ op: 'undo', args: { batch } } on /api/op).
  async function handleBatch(req, res) {
    if (!useDb()) return storeOnly(res);
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const r = runBatch(db, { ops: b.ops, confirm: !!b.confirm, actorKind: 'human', actor: 'user' });
    if (!r.ok) return json(res, OP_STATUS[r.code] || 400, r);
    afterWrite(() => { loadBoard(); reloadCardFiles(); rescanDecisions(); });
    log('batch', `${r.results.length} ops`, r.batch);
    return json(res, 200, r);
  }
  // POST /api/command { text, run?, confirm? }: the command box (lib/command.mjs). Without run it only answers what the line would do (the preview, a list to pick
  // from, a search result, or "send it to the chief"); with run it runs the one operation as a person. Nothing is guessed.
  async function handleCommand(req, res) {
    if (!useDb()) return storeOnly(res);
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const text = String(b.text || '');
    if (!b.run) return json(res, 200, { ok: true, plan: planCommand(db, text) });
    const r = runCommand(db, text, { confirm: !!b.confirm });
    if (r.kind === 'result' && r.ok) { afterWrite(() => { loadBoard(); reloadCardFiles(); rescanDecisions(); }); log('command', r.op, r.itemId || r.effortId || ''); }
    return json(res, r.ok === false && r.code ? OP_STATUS[r.code] || 400 : 200, r);
  }
  // GET /api/find?q=<text>&pr=&ticket=&branch=&folder=&terminal=&title=: the matches before creating (exact and similar, archived and merged included),
  // and the efforts a person can pick by text (archived ones too, so a new effort can point back at them).
  function handleFind(res, url) {
    if (!useDb()) return storeOnly(res);
    const p = url.searchParams, q = {};
    for (const k of ['pr', 'ticket', 'branch', 'folder', 'terminal', 'run', 'title', 'effort', 'code']) if (p.get(k)) q[k] = p.get(k);
    const exclude = p.getAll('exclude');
    return json(res, 200, { ok: true, matches: Object.keys(q).length ? findMatches(db, q) : { exact: [], similar: [] }, efforts: findEfforts(db, p.get('q') || '', { includeArchived: p.get('archived') !== '0', exclude, limit: Number(p.get('limit')) || 12 }) });
  }
  // GET /api/ops?effort=<id>|item=<id>: the history of an effort or an item, newest first, each with whether Undo still applies.
  function handleOps(res, url) {
    if (!useDb()) return storeOnly(res);
    const p = url.searchParams;
    let item = p.get('item');
    if (item) { const c = cardById(item); if (c) item = c.id; }
    return json(res, 200, { ok: true, ops: listOps(db, { effort: p.get('effort'), item, limit: Math.min(Number(p.get('limit')) || 50, 200) }) });
  }
  // Assign: the human places a card on an effort (POST /api/effort-assign { cardId, effortId }; an alias id is accepted and the canonical id stored).
  // There is no MCP tool for this: agents report facts, and the Unassigned list on the Efforts tab is yours.
  async function handleEffortAssign(req, res) {
    if (!useDb()) return storeOnly(res);
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const card = cardById(String(b.cardId || ''));
    if (!card) return json(res, 400, { ok: false, error: unknownCard(b.cardId) });
    const r = setTaskEffort(db, { id: card.id, effortId: b.effortId });
    if (r.error) return json(res, 400, { ok: false, error: r.error });
    addEvent(db, { at: new Date().toISOString(), actor: 'user', card: r.cardId, stream: r.streamId, kind: 'note', facts: `Placed on the effort ${oneLine(r.effortTitle)}` }, 'board');
    afterWrite(() => { loadBoard(); reloadCardFiles(); rescanDecisions(); });
    log('effort assigned', r.cardId, r.effortId);
    return json(res, 200, { ok: true, cardId: r.cardId, effortId: r.effortId });
  }
  // Accept selected: POST /api/effort-assign-bulk { items: [{ cardId, effortId }] }. Every item is checked first and one bad item writes nothing; each card
  // gets its own user event. For the page only (the same Origin and X-Board-Request gate as every write).
  async function handleEffortAssignBulk(req, res) {
    if (!useDb()) return storeOnly(res);
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    if (!Array.isArray(b.items) || !b.items.length) return json(res, 400, { ok: false, error: 'items must be a non-empty list of { cardId, effortId }' });
    if (b.items.length > BULK_MAX) return json(res, 400, { ok: false, error: `at most ${BULK_MAX} cards at a time` });
    const items = [], errors = [], lookup = cardIndex();
    for (const it of b.items) {
      const card = it && lookup.find(String(it.cardId || ''));
      if (!card) { errors.push({ cardId: String((it && it.cardId) || ''), error: lookup.unknown(it && it.cardId) }); continue; }
      // The same card named twice (by id and by code) is one placement; two different efforts for it is a mistake the user should see.
      const dup = items.find(x => x.id === card.id);
      if (dup) { if (dup.effortId !== it.effortId) errors.push({ cardId: String(it.cardId), error: `named twice with different efforts (${dup.effortId}, ${it.effortId})` }); continue; }
      items.push({ id: card.id, effortId: it.effortId });
    }
    if (errors.length) return json(res, 400, { ok: false, error: errors.map(e => `${e.cardId}: ${e.error}`).join('; '), errors });
    const r = setTasksEffort(db, items);
    if (r.errors) return json(res, 400, { ok: false, error: r.errors.map(e => `${e.cardId}: ${e.error}`).join('; '), errors: r.errors });
    for (const a of r.assigned) addEvent(db, { at: new Date().toISOString(), actor: 'user', card: a.cardId, stream: a.streamId, kind: 'note', facts: `Placed on the effort ${oneLine(a.effortTitle)}` }, 'board');
    afterWrite(() => { loadBoard(); reloadCardFiles(); rescanDecisions(); });
    log('efforts assigned in bulk', r.assigned.length);
    return json(res, 200, { ok: true, assigned: r.assigned.map(a => ({ cardId: a.cardId, effortId: a.effortId })) });
  }
  // The sweeper's page routes. GET /api/worktrees: the last scan (null before the first) and whether one is running. POST /api/worktrees/scan: scan now and answer with it.
  // POST /api/worktrees/remove { id }: remove one listed item (an id from the last scan, never a path) through the guard; a refusal is a 409 with the guard's reasons and writes nothing.
  // Page only (the board's Origin and X-Board-Request); agents have no tool for any of it.
  async function handleWorktrees(req, res, url) {
    if (!sweeper) return storeOnly(res);
    if (url.pathname === '/api/worktrees') { if (req.method !== 'GET') { res.writeHead(405); return res.end('method not allowed'); } return json(res, 200, { ok: true, scan: sweeper.get(), running: sweeper.running() }); }
    if (req.method !== 'POST') { res.writeHead(405); return res.end('method not allowed'); }
    if (url.pathname === '/api/worktrees/scan') return json(res, 200, { ok: true, scan: await sweeper.scan(), running: false });
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const r = await sweeper.remove(String((b && b.id) || ''));
    if (r.ok) log('worktree sweeper removed', r.removed || r.deletedBranch);
    else log('worktree sweeper refused', String((b && b.id) || '').slice(0, 120), (r.reasons || [r.error]).join('; ').slice(0, 200));
    const { status, ...body } = r;
    return json(res, r.ok ? 200 : status || 409, { ...body, scan: sweeper.get() });
  }
  // Later: a review card set aside for the next review sitting (it joins the review session while set).
  // Stored on the task row like pause; file mode has no row to change, so it refuses with the same message.
  async function handleLater(req, res) {
    if (!useDb()) return storeOnly(res);
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const card = cardById(String(b.cardId || ''));
    if (!card) return json(res, 400, { ok: false, error: unknownCard(b.cardId) });
    if (typeof b.later !== 'boolean') return json(res, 400, { ok: false, error: 'later must be true or false' });
    const r = setTaskLater(db, { id: card.id, later: b.later });
    if (r.error) return json(res, 400, { ok: false, error: r.error });
    afterWrite(() => { loadBoard(); reloadCardFiles(); rescanDecisions(); });
    log(r.later ? 'later' : 'later cleared', card.id);
    return json(res, 200, { ok: true, cardId: card.id, later: r.later, at: r.at });
  }

  // ---- a local push: POST /api/repo-event { repo, branch } ----
  // The same targeted refetch a notification does: find the branch's PR, refresh only it,
  // fold it into the ledger and re-derive the queue items. The git hook (bin/install-hooks.mjs) calls this.
  function prForBranch(repo, branch) {
    if (useDb()) {
      const row = db.prepare('SELECT pr_number, data FROM branches WHERE repo = ? AND branch = ?').get(repo, branch);
      if (row) { const d = JSON.parse(row.data || '{}') || {}; const n = row.pr_number || (d.pr && d.pr.number); if (n) return Number(n); }
      // The ledger names a repo by an alias (ada); a slug lookup finds the branch by its PR url instead.
      for (const r of db.prepare('SELECT pr_number, data FROM branches WHERE branch = ?').all(branch)) {
        const d = JSON.parse(r.data || '{}') || {}; const ref = prRefOf(d.pr || {});
        if (ref && ref.repo === repo) return ref.n;
      }
    }
    for (const c of allCards()) {
      if (c.branch !== branch) continue;
      const p = (c.prs || []).find(p => (p.repo || repo) === repo && p.n);
      if (p) return Number(p.n);
    }
    return null;
  }
  // One targeted refetch for a branch: the notification poll, the local ref watcher, the events poll and a push all land here.
  // `source` names the path that noticed the change ('repo-event', 'refs', 'events', ...). Never throws.
  async function refetchBranch(repo, branch, source = 'repo-event', hints = []) {
    const number = prForBranch(repo, branch);
    if (!number) return { ok: false, status: 404, error: `no PR for ${repo} ${branch}` };
    return refetchPullRequest(repo, number, branch, source, hints);
  }
  // The same refetch for a PR number (a user event names the PR, not the branch). `hints` are real event times for the latency log.
  async function refetchPullRequest(repo, number, branch, source, hints = []) {
    const v = await deriver.refetchPr(repo, number, { source, hints });
    if (!v.value) return { ok: false, status: 502, error: v.error || 'GitHub did not answer' };
    onPullRequest({ repo, number, branch: v.value.branch || branch || null, value: v.value, source });
    S.derived = deriver.snapshot(); persistLive(); broadcast();
    log(source, `${repo} ${v.value.branch || branch || ''} #${number}`);
    return { ok: true, repo, branch: v.value.branch || branch || null, pr: number };
  }
  async function handleRepoEvent(req, res) {
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const repo = String(b.repo || '').trim(), branch = String(b.branch || '').trim();
    if (!repo || !branch) return json(res, 400, { ok: false, error: 'repo and branch are required' });
    const r = await refetchBranch(repo, branch, 'repo-event');
    return json(res, r.ok ? 200 : r.status, r.ok ? { ok: true, repo, branch, pr: r.pr } : { ok: false, error: r.error });
  }

  // ---- the local ref watcher: a push, commit or fetch in any checkout the board knows moves a branch ref,
  // and that refetches the branch's PR. No git hooks are installed anywhere (the board repo's own pre-push
  // hook stays as is); the watcher only reads refs. A branch with no known PR answers 404: that is normal.
  // Off with noDerive or BOARD_NO_REFS=1; a test turns it on with opts.refWatch = { run, repos, intervalMs }.
  const REF_OPTS = opts.refWatch === false || process.env.BOARD_NO_REFS === '1' ? null : opts.refWatch ? opts.refWatch : NO_DERIVE ? null : {};
  let refTimer = null, refStopped = false;
  // Directories the board knows are git checkouts: the ledger's worktrees and the live terminals' folders.
  const homeRel = p => (p === '~' ? homedir() : p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);
  const knownCheckouts = () => [
    ...(useDb() ? db.prepare('SELECT DISTINCT worktree FROM branches WHERE worktree IS NOT NULL').all().map(r => r.worktree) : []),
    ...((S.derived && S.derived.terminals) || []).map(t => t.cwd && homeRel(t.cwd)),
  ].filter(Boolean);
  async function scanRefs() {
    try { await refWatch.scan(); } catch (e) { log('ref scan failed:', e.message); }
    const s = refWatch.state(), prev = refsState;
    refsState = s;
    // The scan time moves every pass; only a change in health or in the repo count is worth a push to the page.
    if (!prev || prev.ok !== s.ok || prev.error !== s.error || prev.repos !== s.repos) { persistLive(); broadcast(); }
    if (refStopped) return;
    refTimer = setTimeout(scanRefs, REF_OPTS.intervalMs || REF_SCAN_MS);
    if (refTimer.unref) refTimer.unref();
  }
  const refRun = (REF_OPTS && REF_OPTS.run) || execRun;
  const refWatch = REF_OPTS && createRefWatch({
    run: refRun,
    repos: REF_OPTS.repos || createRepoFinder({ run: refRun, dirs: knownCheckouts, exists: existsSync }),
    onMoved: async (slug, branch) => {
      const r = await refetchBranch(slug, branch, 'refs'); // logs `refs <slug> <branch> #<pr>` itself when a PR is known
      if (!r.ok) log(`refs ${slug} ${branch}${r.status === 404 ? '' : ' failed: ' + r.error}`);
    },
  });
  if (refWatch) { refTimer = setTimeout(scanRefs, 0); if (refTimer.unref) refTimer.unref(); }

  // ---- the Now briefing: GET /api/briefing, GET /api/briefing/sources, POST /api/briefing/input, POST /api/briefing/holding/:id/done
  // The builder is pure (lib/briefing); this reads the inputs from the store (tables sources and signals, written by briefing-ingest or the
  // refresh below), the holding file and the topic-map overrides, and caches the built briefing for 15 s while the board state, the
  // inputs and those files are unchanged. No network here. With no store at all every source reads as not connected.
  const briefingDb = mcpRw;
  const HOLDING_FILE = resolve(opts.holding ?? process.env.BOARD_HOLDING ?? defaultHoldingPath());
  const TOPIC_MAP_FILE = join(DIR, 'briefing-topic-map.json'), TOPIC_OVERRIDES_FILE = join(DIR, 'briefing-topic-map.overrides.json'), MEETING_KEYWORDS_FILE = join(DIR, 'briefing-meeting-keywords.json');
  const briefingNow = () => (opts.briefingNow ? new Date(opts.briefingNow()) : new Date());
  const mtimeOf = f => { try { return statSync(f).mtimeMs; } catch { return 0; } };
  let briefingCache = null, writtenMap = '';
  function userEvents(now) {
    const since = new Date(now.getTime() - 6 * 864e5).toISOString();
    try {
      if (useDb()) return db.prepare("SELECT at, kind, task_id AS card, stream_id AS stream, facts FROM events WHERE kind IN ('card_answered', 'card_needs_info') AND shadow = 0 AND at >= ?").all(since);
      return readEvents(join(DIR, 'events.jsonl')).events.filter(e => ['card_answered', 'card_needs_info'].includes(e.kind) && e.at >= since).map(e => ({ at: e.at, kind: e.kind, card: e.card, stream: e.refs && e.refs.stream, facts: e.facts }));
    } catch (e) { return []; }
  }
  function readOverrides() { try { return JSON.parse(readFileSync(TOPIC_OVERRIDES_FILE, 'utf8')); } catch { return null; } }
  function currentTopicMap(state, now) {
    const generated = buildTopicMap(state, { now });
    const sig = JSON.stringify(generated.topics);
    if (sig !== writtenMap) { try { writeTopicMap(TOPIC_MAP_FILE, generated); writtenMap = sig; } catch (e) { log('topic map not written:', e.message); } }
    return mergeOverrides(generated, readOverrides());
  }
  const briefingInputs = () => { if (briefingDb) try { return readInputs(briefingDb); } catch (e) { log('briefing inputs not read:', e.message); } return Object.fromEntries(SOURCE_NAMES.map(n => [n, missing(n)])); };
  const connectorRuns = () => { if (briefingDb) try { return readConnectorRuns(briefingDb); } catch (e) { log('connector runs not read:', e.message); } return {}; };
  function inputsKey() { try { return briefingDb ? inputsRev(briefingDb) : 0; } catch (e) { return 0; } }
  // The builder only reads PR state from the payload. Live state already holds the merged and closed PRs kept across restarts; this adds any the
  // payload still lacks, so a PR that is done is never listed as needing the user.
  function withFinalPrs(state) {
    if (!briefingDb) return state;
    try {
      const have = (state.live && state.live.prs) || {};
      const extra = {};
      for (const f of briefingDb.prepare('SELECT key, state FROM pr_final').all()) if (!have[f.key]) extra[f.key] = { state: f.state };
      return Object.keys(extra).length ? { ...state, live: { ...(state.live || {}), prs: { ...have, ...extra } } } : state;
    } catch (e) { return state; }
  }
  // Slack team ids per workspace host, for app links: BOARD_SLACK_TEAMS (JSON) wins, else the meta key slack_teams. None -> web links only.
  function slackTeams() {
    if (process.env.BOARD_SLACK_TEAMS) return parseSlackTeams(process.env.BOARD_SLACK_TEAMS);
    try { const r = briefingDb && briefingDb.prepare("SELECT value FROM meta WHERE key = 'slack_teams'").get(); return r ? parseSlackTeams(r.value) : {}; } catch (e) { return {}; }
  }
  // The sections the panel shows (lib/briefing/enabled.mjs): the builder builds all seven, the payload carries these. opts.briefingSections (a list, or null for all) wins over BOARD_BRIEFING_SECTIONS.
  const shownSections = opts.briefingSections !== undefined ? opts.briefingSections : parseSections(process.env.BOARD_BRIEFING_SECTIONS);
  const readMarkMap = () => { if (briefingDb) try { return readMarks(briefingDb); } catch (e) { log('briefing read marks not read:', e.message); } return {}; };
  // Card events the written summary may mention: the newest in the last day, newest first.
  function summaryEvents(now) {
    if (!briefingDb) return [];
    try { return briefingDb.prepare('SELECT at, kind, task_id AS card FROM events WHERE shadow = 0 AND task_id IS NOT NULL AND at >= ? ORDER BY seq DESC LIMIT 40').all(new Date(now.getTime() - 864e5).toISOString()).filter(e => isFeedKind(e.kind)); } catch (e) { return []; }
  }
  // The briefing as built (cached 15 s per state revision) and the page's copy of it: the summary facts stay on the server.
  function builtBriefing() {
    const key = JSON.stringify([stateRev, mtimeOf(HOLDING_FILE), mtimeOf(TOPIC_OVERRIDES_FILE), mtimeOf(MEETING_KEYWORDS_FILE), inputsKey()]);
    if (briefingCache && briefingCache.key === key && Date.now() - briefingCache.at < 15e3) return briefingCache.value;
    const now = briefingNow(), state = withFinalPrs(statePayload());
    const value = buildBriefingParts({ slackTeams: slackTeams(), state, inputs: briefingInputs(), holding: readHolding(HOLDING_FILE).items, topicMap: currentTopicMap(state, now), now, events: userEvents(now), cardEvents: summaryEvents(now), runs: connectorRuns(), read: readMarkMap(), meetingKeywords: readKeywordFile(MEETING_KEYWORDS_FILE) });
    briefingCache = { key, at: Date.now(), value };
    return value;
  }
  // The written headline and summary (lib/briefing/writer.mjs). It runs only where the card scribe may run (BOARD_NO_SCRIBE=1 turns it off) or when
  // a test gives opts.summaryCall; the model path and its settings are the scribe's (scribe.config.json), and scribe.off stops it.
  const summaryCall = opts.summaryCall || (NO_SCRIBE ? null : callModel);
  const summaryWriter = summaryCall && briefingDb ? createSummaryWriter({
    db: briefingDb, getInput: () => builtBriefing().summaryInput, config: () => loadConfig(DIR).config, callModel: summaryCall, killSwitch: () => killSwitch(DIR),
    cardExists: id => !!briefingDb.prepare('SELECT 1 FROM tasks WHERE id = ?').get(id), cardTitle: id => { const r = briefingDb.prepare('SELECT title FROM tasks WHERE id = ?').get(id); return r ? r.title : ''; },
    debounceMs: opts.summaryDebounceMs ?? 60e3, log: (...a) => log('summary:', ...a),
  }) : null;
  const panelIsOpen = () => { try { const l = briefingDb && getLook(briefingDb); return !!(l && l.open); } catch (e) { return false; } };
  let summaryEventTimer = null;
  // A board event while the panel is open asks for a summary again, at most once every 5 s; the writer then compares the facts' hash and debounces.
  const summaryOnEvent = () => { if (!summaryWriter || summaryEventTimer || !panelIsOpen()) return; summaryEventTimer = setTimeout(() => { summaryEventTimer = null; try { summaryWriter.request('event'); } catch (e) { log('summary: request failed:', e.message); } }, 5e3); if (summaryEventTimer.unref) summaryEventTimer.unref(); };
  function briefingPayload() {
    const { briefing: built, summaryInput } = builtBriefing();
    const summary = summaryWriter ? summaryWriter.view(summaryInput.hash) : { written: null, writing: [], failed: null };
    return { ...displayBriefing(built, shownSections), refreshing: refreshingList(), ...summary };
  }
  // POST /api/briefing/read { id, latestAt }: the user read a Needs-your-response row. latestAt is the newest message time the page showed
  // (null for a row with none); the row stays out until something newer arrives. Only person rows can be marked.
  async function handleBriefingRead(req, res) {
    if (!briefingDb) return json(res, 503, { ok: false, error: 'the board store is not available' });
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const id = typeof (b && b.id) === 'string' ? b.id : '';
    if (!/^person_[0-9a-f]{10}$/.test(id)) return json(res, 400, { ok: false, error: 'only a Needs-your-response row can be marked as read' });
    const nowMs = briefingNow().getTime();
    let seen = nowMs;
    if (b.latestAt != null) {
      seen = Date.parse(b.latestAt);
      if (typeof b.latestAt !== 'string' || Number.isNaN(seen) || seen > nowMs + 864e5) return json(res, 400, { ok: false, error: 'latestAt must be a time that is not in the future' });
    }
    try { markRead(briefingDb, id, seen, nowMs); } catch (e) { log('briefing mark as read failed:', e.message); return json(res, 500, { ok: false, error: 'could not save it' }); }
    briefingCache = null;
    return json(res, 200, { ok: true, id, seenAt: new Date(seen).toISOString() });
  }
  // The card a note about an effort is posted on: the effort's umbrella card, else the card named like the effort. None -> Holding.
  function effortCardFor(topic) {
    const cards = allCards().filter(c => c.stream === topic.streamId);
    return cards.find(c => c.umbrella) || cards.find(c => c.id === topic.streamId) || null;
  }
  async function handleBriefingInput(req, res) {
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    const text = String(b.text || '').trim().slice(0, 4000);
    if (!text) return json(res, 400, { ok: false, error: 'nothing to send' });
    const now = briefingNow(), state = statePayload(), map = currentTopicMap(state, now);
    const route = routeInput(text, map, now);
    if (route.target === 'effort') {
      const card = effortCardFor(route.topic);
      if (card) {
        const r = await processPost('comment', { clientId: 'briefing-' + randomUUID(), cardId: card.id, text });
        return json(res, r.code, r.code === 200 ? { ok: true, routedTo: 'effort', effortId: route.topic.streamId, cardId: card.id } : { ...r.body, routedTo: 'effort', effortId: route.topic.streamId, cardId: card.id });
      }
    }
    const returnsWhen = route.target === 'holding' ? route.returnsWhen : { type: 'none' };
    const r = addHolding(HOLDING_FILE, { text, returnsWhen }, now);
    if (r.error) return json(res, 500, { ok: false, error: r.error });
    briefingCache = null;
    return json(res, 200, { ok: true, routedTo: 'holding', holdingId: r.item.id, returnsWhen });
  }
  function handleHoldingDone(res, id) {
    const r = markDone(HOLDING_FILE, id, briefingNow());
    if (r.notFound) return json(res, 404, { ok: false, error: 'unknown holding item' });
    if (r.error) return json(res, 500, { ok: false, error: r.error });
    briefingCache = null;
    return json(res, 200, { ok: true, id, status: 'done' });
  }
  // Full-text search over everything the briefing has been given, history included (`current` marks the newest snapshot).
  function handleSignalSearch(res, url) {
    const p = k => url.searchParams.get(k) || null, query = p('q') || '';
    if (!briefingDb) return json(res, 200, { query, results: [], error: 'the board store is not available' });
    // ref=ticket:DLT-4007 (also pr:, branch:, repo:, person:), repeatable; every ref must hold.
    const refs = [];
    for (const raw of url.searchParams.getAll('ref')) {
      const i = raw.indexOf(':'), kind = raw.slice(0, i), value = raw.slice(i + 1).trim();
      if (i < 1 || !REF_KINDS.includes(kind) || !value) return json(res, 400, { query, results: [], error: `ref must be one of ${REF_KINDS.join(', ')} then a colon and a value (got ${JSON.stringify(raw)})` });
      refs.push({ kind, value });
    }
    try { return json(res, 200, { query, results: searchSignals(briefingDb, query, { source: p('source'), org: p('org'), kind: p('kind'), since: p('since'), refs, limit: Number(p('limit')) || 20 }) }); }
    catch (e) { return json(res, 500, { query, results: [], error: e.message }); }
  }
  // GET /api/topics: the areas and projects, each with its parent, its rules and how many signals it holds.
  function handleTopics(res) {
    if (!briefingDb) return json(res, 200, { topics: [], error: 'the board store is not available' });
    try {
      const held = new Map(briefingDb.prepare('SELECT topic_id, COUNT(*) AS n FROM signal_topics GROUP BY topic_id').all().map(r => [r.topic_id, r.n]));
      return json(res, 200, { topics: readModel(briefingDb).topics.map(t => ({ id: t.id, name: t.name, kind: t.kind, parent: t.parent, signals: held.get(t.id) || 0, counts: t.rules.reduce((c, r) => ({ ...c, [r.kind]: (c[r.kind] || 0) + 1 }), {}), rules: t.rules })) });
    } catch (e) { return json(res, 500, { topics: [], error: e.message }); }
  }
  // POST /api/topics/rule { topic, kind, value, remove? }: adds or removes one rule, then files every signal again (synchronously: about a second
  // for a few thousand signals) so the answer already shows the effect.
  async function handleTopicRule(req, res) {
    let b; try { b = JSON.parse(await readBody(req)); } catch (e) { return json(res, 400, { ok: false, error: 'bad request body' }); }
    if (!briefingDb) return json(res, 503, { ok: false, error: 'the board store is not available' });
    try {
      const r = setRule(briefingDb, { topic: b.topic, kind: b.kind, value: b.value, remove: b.remove === true });
      const f = refileAll(briefingDb);
      return json(res, 200, { ok: true, ...r, refiled: { signals: f.signals, filed: f.filed, unfiled: f.unfiled } });
    } catch (e) {
      if (e instanceof RulesError) return json(res, 400, { ok: false, error: e.message, problems: e.problems });
      return json(res, 500, { ok: false, error: e.message });
    }
  }
  // ---- connector refresh on open (opts.connectorRun = lib/briefing/connectors runConnectors; absent means off)
  // Opening the Now panel (POST /api/look with open) or POST /api/briefing/refresh starts a background run of the connector sources that are
  // stale (selectOnOpen), fastest first. It never overlaps itself (a second open while it runs does nothing; the lock file also covers
  // the CLI), never delays the request that started it, and the page sees what is running in `refreshing` of GET /api/briefing.
  const connectorState = { running: false, queue: [], current: null };
  // The developer-system fetchers (GitHub, Linear, Jira: opts.briefingRefresh) run on their own timer; a forced refresh runs them too.
  const fetchState = { running: false, sources: [] };
  const FETCH_SOURCES = ['github', 'linear', 'jira'];
  const refreshingList = () => [...connectorState.queue.map(source => ({ source, state: source === connectorState.current ? 'running' : 'queued' })), ...fetchState.sources.map(source => ({ source, state: 'running' }))];
  function startConnectorRefresh({ only, force = false } = {}) {
    if (typeof opts.connectorRun !== 'function' || !briefingDb || closing) return { started: false, reason: 'off', sources: [] };
    if (connectorState.running) return { started: false, reason: 'running', sources: [...connectorState.queue] };
    const sources = selectOnOpen(briefingDb, briefingNow().getTime(), { only, force, direct: !!opts.connectorDirect });
    if (!sources.length) return { started: false, reason: 'fresh', sources: [] };
    Object.assign(connectorState, { running: true, queue: [...sources], current: sources[0] });
    briefingCache = null;
    const progress = p => {
      if (p.phase === 'start') connectorState.current = p.source;
      else connectorState.queue = connectorState.queue.filter(x => x !== p.source);
      briefingCache = null;
    };
    Promise.resolve().then(() => opts.connectorRun({ db: briefingDb, dir: DIR, only: sources, onProgress: progress, force, direct: !!opts.connectorDirect }))
      .then(r => { if (r && r.skipped) log('connector refresh skipped:', r.skipped); })
      .catch(e => log('connector refresh failed:', e.message))
      .finally(() => { Object.assign(connectorState, { running: false, queue: [], current: null }); briefingCache = null; });
    return { started: true, sources };
  }
  // The fetchers' entry point, shared by their 15-minute timer and a forced refresh. Never overlaps itself; `only` names the sources to read.
  async function runFetchers(only) {
    if (typeof opts.briefingRefresh !== 'function' || fetchState.running || closing) return false;
    fetchState.running = true; fetchState.sources = only && only.length ? only : [...FETCH_SOURCES]; briefingCache = null;
    try { await opts.briefingRefresh({ dir: DIR, db: briefingDb, only }); } catch (e) { log('briefing refresh failed:', e.message); }
    finally { fetchState.running = false; fetchState.sources = []; briefingCache = null; }
    return true;
  }
  // POST /api/briefing/refresh[?only=a,b][&force=1]: starts a background refresh of the connector sources that are stale (all named ones with
  // force). With force it also rereads the fetcher sources (GitHub, Linear, Jira), so one click rechecks every source. It answers at once.
  function handleBriefingRefresh(res, url) {
    const connectorOn = typeof opts.connectorRun === 'function', fetchersOn = typeof opts.briefingRefresh === 'function';
    if (!connectorOn && !fetchersOn) return json(res, 503, { ok: false, error: 'connector refresh is off' });
    const only = (url.searchParams.get('only') || '').split(',').map(x => x.trim()).filter(Boolean);
    const force = ['1', 'true'].includes(url.searchParams.get('force'));
    const conn = connectorOn ? startConnectorRefresh({ only, force }) : { started: false, reason: 'off', sources: [] };
    const named = only.length ? FETCH_SOURCES.filter(x => only.includes(x)) : [...FETCH_SOURCES];
    const fetchers = { started: false, sources: [] };
    if (force && fetchersOn && named.length && !fetchState.running) { fetchers.started = true; fetchers.sources = named; runFetchers(only.length ? named : undefined); }
    else if (force && fetchState.running) fetchers.sources = [...fetchState.sources];
    return json(res, 200, { ok: true, ...conn, fetchers });
  }
  // opts.briefingRefresh: the fetchers' entry point, plugged in by whoever owns them. Never overlaps itself; a failure is logged.
  let briefingTimer = null, connectorFirst = null;
  if (typeof opts.briefingRefresh === 'function') {
    const run = () => runFetchers();
    run();
    briefingTimer = setInterval(run, opts.briefingRefreshMs ?? 15 * 60e3);
    if (briefingTimer.unref) briefingTimer.unref();
  }
  // opts.connectorRefresh: refreshes the sources only a connector can read (lib/briefing/connectors). Its own timer and flag, so a slow
  // model run can never delay the 15-minute path above. It runs whatever is due on each tick, never overlaps itself, and is not awaited at start.
  let connectorTimer = null, connectorRunning = false;
  if (typeof opts.connectorRefresh === 'function') {
    const run = async () => {
      if (connectorRunning || closing) return;
      connectorRunning = true;
      try { await opts.connectorRefresh({ dir: DIR, db: briefingDb }); briefingCache = null; } catch (e) { log('connector refresh failed:', e.message); } finally { connectorRunning = false; }
    };
    const first = setTimeout(run, opts.connectorRefreshFirstMs ?? 20e3); // after startup, not during it
    if (first.unref) first.unref();
    connectorTimer = setInterval(run, opts.connectorRefreshMs ?? 5 * 60e3);
    if (connectorTimer.unref) connectorTimer.unref();
    connectorFirst = first;
  }

  // opts.directPoll: reads the direct sources (calendar, confluence) every few minutes. One timer and one running flag per source, so a slow
  // read never overlaps itself; it skips a source while the on-open refresh is already reading it. It never starts a model run and never
  // waits on the connector lock, so it cannot delay the paths above.
  const directTimers = [];
  if (typeof opts.directPoll === 'function') {
    for (const { source, everyMs, firstMs = 10e3 } of opts.directPollSources || []) {
      let busy = false;
      const run = async () => {
        if (busy || closing || !briefingDb || connectorState.current === source) return;
        busy = true;
        try { await opts.directPoll({ db: briefingDb, dir: DIR, only: [source] }); briefingCache = null; } catch (e) { log(`direct ${source} read failed:`, e.message); } finally { busy = false; }
      };
      const first = setTimeout(run, firstMs), every = setInterval(run, everyMs);
      if (first.unref) first.unref();
      if (every.unref) every.unref();
      directTimers.push(first, every);
    }
  }

  // ---- routes
  let boundPort = PORT; // the real port once listening (PORT may be 0 in tests)
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    // MCP clients do not send the board's Origin/X-Board-Request pair: the SDK's localhost Host and Origin
    // guards protect this route instead (a missing Origin passes; a foreign one is refused).
    if (url.pathname === '/mcp') {
      if (!mcpHost(req, res) || !mcpOrigin(req, res)) return;
      return void mcpNode(req, res);
    }
    // The Claude Code Stop hook (curl from a settings file): no Origin and no X-Board-Request, so it has its own gate: Host must be local and any Origin is refused.
    if (url.pathname === '/api/hooks/stop') return void handleStopHook(req, res);
    const gate = checkRequest(req, boundPort);
    if (!gate.ok) { res.writeHead(403, { 'content-type': 'text/plain' }); return res.end('Forbidden: ' + gate.reason); }
    try {
      if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, statePayload());
      if (req.method === 'GET' && url.pathname === '/api/town/efforts') return useDb() ? json(res, 200, townEffortsFromDb(db)) : json(res, 503, { ok: false, error: 'no database store' });
      if (req.method === 'GET' && url.pathname.startsWith('/api/town/effort/')) { const r = townEffortResponse(statePayload(), url.pathname.slice('/api/town/effort/'.length)); return json(res, r.code, r.body); }
      if (req.method === 'GET' && url.pathname === '/api/briefing') return json(res, 200, briefingPayload());
      if (req.method === 'GET' && url.pathname === '/api/briefing/sources') return json(res, 200, sourceTable(briefingInputs(), connectorRuns()));
      if (req.method === 'GET' && url.pathname === '/api/signals/search') return handleSignalSearch(res, url);
      if (req.method === 'GET' && url.pathname === '/api/topics') return handleTopics(res);
      if (req.method === 'POST' && url.pathname === '/api/topics/rule') return await handleTopicRule(req, res);
      if (req.method === 'POST' && url.pathname === '/api/briefing/input') return await handleBriefingInput(req, res);
      if (req.method === 'POST' && url.pathname === '/api/briefing/refresh') return handleBriefingRefresh(res, url);
      if (req.method === 'POST' && url.pathname === '/api/briefing/read') return await handleBriefingRead(req, res);
      if (req.method === 'POST' && url.pathname === '/api/briefing/summary') { if (!summaryWriter) return json(res, 503, { ok: false, error: 'the summary writer is off' }); return json(res, 200, { ok: true, ...summaryWriter.request('retry', { force: true }) }); }
      { const m = req.method === 'POST' && /^\/api\/briefing\/holding\/([^/]+)\/done$/.exec(url.pathname); if (m) return handleHoldingDone(res, decodeURIComponent(m[1])); }
      if (req.method === 'GET' && url.pathname === '/api/gh-latency') return json(res, 200, summarize(readEntries(join(DIR, LATENCY_FILE))));
      if (req.method === 'GET' && url.pathname === '/api/items') return json(res, 200, { items: useDb() ? listItems(db, { limit: Number(url.searchParams.get('limit')) || 50 }) : [] });
      // Documents (lib/documents.mjs): GET /api/documents?card=<id or code>[&kind&day&stream&limit] lists current versions without bodies; GET /api/documents/<id> is one with its body.
      if (req.method === 'GET' && url.pathname === '/api/documents') {
        if (!useDb()) return json(res, 200, { documents: [] });
        const q = k => url.searchParams.get(k) || null, ref = q('card') ? resolveCardRef(db, q('card')) : {};
        if (ref.error) return json(res, 404, { ok: false, error: ref.error });
        return json(res, 200, { documents: listDocuments(db, { kind: q('kind'), day: q('day'), stream: q('stream'), card: ref.id || null, limit: Number(q('limit')) || 50 }) });
      }
      { const m = req.method === 'GET' && /^\/api\/documents\/(\d+)$/.exec(url.pathname);
        if (m) { const d = useDb() ? getDocument(db, m[1]) : null; return d ? json(res, 200, { document: d }) : json(res, 404, { ok: false, error: 'no document ' + m[1] }); } }
      if (req.method === 'GET' && url.pathname === '/api/efforts') return json(res, 200, { efforts: useDb() ? buildEfforts(db) : [] });
      if (req.method === 'GET' && url.pathname === '/api/organize') return json(res, 200, useDb() ? { ok: true, ...buildOrganize(db, { file: opts.organizeFile }) } : { ok: false, error: 'the organize view needs the database store' }); // read only: the draft sorting is never stored
      if (req.method === 'POST' && url.pathname === '/api/items') return await handleItems(req, res);
      if (req.method === 'POST' && url.pathname === '/api/items/release') return await handleRelease(req, res);
      if (req.method === 'POST' && url.pathname === '/api/look') return await handleLook(req, res);
      if (req.method === 'POST' && url.pathname === '/api/pause') return await handlePause(req, res);
      if (req.method === 'POST' && url.pathname === '/api/later') return await handleLater(req, res);
      if (req.method === 'POST' && url.pathname === '/api/hold') return await handleHold(req, res);
      if (req.method === 'POST' && url.pathname === '/api/op') return await handleOp(req, res);
      if (req.method === 'POST' && url.pathname === '/api/idea') return await handleIdea(req, res);
      if (req.method === 'POST' && url.pathname === '/api/batch') return await handleBatch(req, res);
      if (req.method === 'POST' && url.pathname === '/api/command') return await handleCommand(req, res);
      if (req.method === 'GET' && url.pathname === '/api/find') return handleFind(res, url);
      if (req.method === 'GET' && url.pathname === '/api/ops') return handleOps(res, url);
      if (req.method === 'POST' && url.pathname === '/api/effort-assign') return await handleEffortAssign(req, res);
      if (req.method === 'POST' && url.pathname === '/api/effort-assign-bulk') return await handleEffortAssignBulk(req, res);
      if (url.pathname === '/api/worktrees' || url.pathname === '/api/worktrees/scan' || url.pathname === '/api/worktrees/remove') return await handleWorktrees(req, res, url);
      if (req.method === 'POST' && url.pathname === '/api/archive-bulk') return await handleArchiveBulk(req, res);
      if (req.method === 'GET' && url.pathname === '/api/search') return json(res, 200, searchPayload(url.searchParams.get('q'), Number(url.searchParams.get('limit')) || 8));
      if (req.method === 'GET' && url.pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
        res.write(`retry: 3000\nevent: state\ndata: ${JSON.stringify(statePayload())}\n\n`);
        clients.add(res); req.on('close', () => clients.delete(res)); return;
      }
      if (req.method === 'POST' && url.pathname === '/api/refresh') { // the Refresh button: just one reconcile (re-read the files, then a paced full derive); the result arrives over the event stream
        const at = await reconcile({ force: true, reread: true });
        return json(res, 202, { ok: true, at });
      }
      if (req.method === 'POST' && url.pathname === '/api/repo-event') return await handleRepoEvent(req, res);
      if (req.method === 'POST' && url.pathname === '/api/archive') return await handleArchive(req, res);
      if (url.pathname === '/api/rules/settings' || url.pathname === '/api/spawn/settings' || url.pathname === '/api/jobs' || /^\/api\/jobs\/[^/]+\/retry$/.test(url.pathname)) return await handleRules(req, res, url);
      if (req.method === 'POST' && url.pathname === '/api/card-event') return await handleCardEvent(req, res);
      if ((req.method === 'POST' && url.pathname === '/api/stages') || (req.method === 'DELETE' && url.pathname.startsWith('/api/stages/'))) return await handleStages(req, res, url);
      if (req.method === 'POST' && url.pathname === '/api/redeliver') return await handleRedeliver(req, res);
      if (req.method === 'POST' && url.pathname === '/api/ask-chief') return await handleAskChief(req, res);
      if (url.pathname.startsWith('/api/agents') && await agentHandle(req, res, url)) return;
      if (req.method === 'PUT' && url.pathname === '/api/upload') return handleUpload(req, res, url);
      if (req.method === 'POST' && /^\/api\/(answer|comment|chat)$/.test(url.pathname)) return await handlePost(url.pathname.slice(5), req, res);
      if (req.method === 'GET' && url.pathname.startsWith('/inbox/')) {
        const rel = decodeURIComponent(url.pathname.slice('/inbox/'.length));
        const p = inside(INBOX, rel); if (!p || (rel.startsWith('.') && !rel.startsWith('.uploads/')) || rel.endsWith('.json')) { res.writeHead(404); return res.end('not found'); }
        const img = /\.(png|jpe?g|gif|webp)$/i.test(p);
        return serveFile(res, p, { 'content-security-policy': 'sandbox', 'content-disposition': img ? 'inline' : 'attachment', 'cache-control': 'private, max-age=3600' });
      }
      // The town view: its own page and assets under /town/, apart from the main page's bundle, loaded only when opened. /town/ is the Denver page;
      // the older region map is /town/region.html.
      if (req.method === 'GET' && url.pathname === '/town') { res.writeHead(302, { location: '/town/' }); return res.end(); }
      if (req.method === 'GET' && url.pathname.startsWith('/town/')) {
        const rel = decodeURIComponent(url.pathname.slice('/town/'.length)) || 'index.html';
        const p = inside(TOWN, rel); if (!p || rel.startsWith('checks/') || rel.split('/').some(s => s.startsWith('.'))) { res.writeHead(404); return res.end('not found'); }
        return serveFile(res, p, rel === 'index.html' || rel === 'region.html' ? { 'content-security-policy': CSP, 'cache-control': 'no-store', 'x-frame-options': 'DENY' } : { 'cache-control': 'no-cache' });
      }
      // The agent reference page, built from the sources each time it is opened (bin/agent-reference.mjs); nothing is written.
      if (req.method === 'GET' && url.pathname === '/agents') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'cache-control': 'no-store', 'x-frame-options': 'DENY' });
        return res.end(buildReferencePage());
      }
      if (req.method === 'GET') {
        const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
        const p = inside(APP, rel); if (!p) { res.writeHead(404); return res.end('not found'); }
        if (rel === 'index.html' && !existsSync(p)) { res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('The board page is not built. Run: npm run build (in ~/notes/board), then reload.'); }
        const hashed = rel.startsWith('assets/'); // Vite names these by content, so they never change under the same name
        return serveFile(res, p, rel === 'index.html' ? { 'content-security-policy': CSP, 'cache-control': 'no-store', 'x-frame-options': 'DENY' } : { 'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache' });
      }
      res.writeHead(405); res.end('method not allowed');
    } catch (e) { log('request failed:', e.message); if (!res.headersSent) json(res, 500, { ok: false, error: 'server error' }); }
  });
  return new Promise(ok => server.listen(PORT, '127.0.0.1', () => {
    boundPort = server.address().port;
    log(`board on http://127.0.0.1:${boundPort}/  dir=${DIR}  chief=${CHIEF}${NO_DERIVE ? '  (no live derive)' : ''}${useDb() ? '  (store)' : ''}`);
    spawner.start(); // reconciles runs that ended while the board was down, then watches the running ones
    rules.start(); // marks a job the last run left running as interrupted, then runs the queued jobs
    ok({ port: boundPort, dir: DIR, mirrors, boardBuilds: () => boardBuilds, scribe: NO_SCRIBE ? null : { stop: () => { clearInterval(scribeLoopTimer); scribeLoopTimer = null; clearInterval(sweepTimer); clearTimeout(sweepFirst); } }, close: () => { closing = true; spawner.close(); rules.stop(); if (sweeper) sweeper.stop(); refStopped = true; clearTimeout(refTimer); clearInterval(timer); clearTimeout(notifyTimer); for (const t of userEventTimers.values()) clearTimeout(t); clearInterval(beat); clearInterval(heldTimer); clearTimeout(backupFirst); clearInterval(backupTimer); clearInterval(briefingTimer); clearTimeout(summaryEventTimer); if (summaryWriter) summaryWriter.stop(); clearInterval(connectorTimer); clearTimeout(connectorFirst); for (const t of directTimers) { clearTimeout(t); clearInterval(t); } clearInterval(scanPoll); clearInterval(scribeLoopTimer); clearInterval(sweepTimer); clearTimeout(sweepFirst); clearTimeout(scanTimer); clearTimeout(streamTimer); clearTimeout(repliesTimer); clearTimeout(archiveTimer); clearTimeout(cardsTimer); clearTimeout(storeTimer); clearInterval(externalTimer); if (mirrors) mirrors.close(); if (cardsWatcher) cardsWatcher.close(); if (streamsWatcher) streamsWatcher.close(); watcher.close(); if (sessionsWatcher) sessionsWatcher.close(); for (const r of clients) r.end(); return Promise.resolve(mcpHandler.close()).catch(() => {}).then(() => Promise.all([rules.idle(), spawner.close(), sweeper ? sweeper.idle() : null])).then(() => new Promise(done => server.close(() => { for (const c of mcpOwn) { try { c.close(); } catch (e) { /* already closed */ } } try { if (db) db.close(); } catch (e) { /* already closed */ } done(); }))); }, state: S });
  }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Production: keep the briefing inputs fresh in the store. Linear only runs when the keychain key exists, so a connector-written linear envelope is never replaced by a not_connected stub.
  const { runAll } = await import('./lib/briefing/fetch/index.mjs');
  const { linearKey } = await import('./lib/linear.mjs');
  // The connector-only sources (calendar, Slack, Drive, Confluence, recaps) refresh through headless read-only claude runs when the Now panel
  // opens (and on POST /api/briefing/refresh). No background polling unless BOARD_CONNECTOR_INTERVALS is set (or BOARD_CONNECTOR_REFRESH=timer);
  // BOARD_CONNECTOR_REFRESH=0 turns the whole thing off.
  const { runConnectors, pollDirect } = await import('./lib/briefing/connectors/index.mjs');
  const { DIRECT } = await import('./lib/briefing/direct.mjs');
  const mode = process.env.BOARD_CONNECTOR_REFRESH, timer = mode === 'timer' || !!process.env.BOARD_CONNECTOR_INTERVALS;
  // Calendar and Confluence are read from their APIs (no model run); BOARD_DIRECT_POLL=0 turns off only the background poll of them.
  const poll = mode !== '0' && process.env.BOARD_DIRECT_POLL !== '0';
  startBoard({
    briefingRefresh: ({ db, only }) => { const all = linearKey() ? ['github', 'linear', 'jira'] : ['github', 'jira']; return db ? runAll({ db, only: only && only.length ? only.filter(x => all.includes(x)) : all }) : undefined; },
    ...(mode === '0' ? {} : { connectorRun: runConnectors, connectorDirect: true }),
    ...(poll ? { directPoll: pollDirect, directPollSources: Object.values(DIRECT).map(d => ({ source: d.source, everyMs: d.pollMs, firstMs: d.source === 'calendar' ? 8e3 : 20e3 })) } : {}),
    ...(mode !== '0' && timer ? { connectorRefresh: ({ db, dir }) => db ? runConnectors({ db, dir, only: 'due', direct: true }) : undefined } : {}),
  });
}
