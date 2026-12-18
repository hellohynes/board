// The board's MCP tools: read-only queries over the SQLite store plus the few write tools the board owns.
// The protocol (initialize, tools/list, tools/call, stdio and Streamable HTTP) is the official SDK's job;
// this file only declares the tools and the plain functions behind them.
import * as z from 'zod/v4';
import { McpServer } from '@modelcontextprotocol/server';
import { join } from 'node:path';
import { postReport, searchReports } from './reports.mjs';
import { runQuery, searchEvents, searchTasks, searchMemory, memoryContext, addMemory, supersedeMemory, addEvent, MEMORY_KINDS } from './db.mjs';
import { searchSignals } from './briefing/store.mjs';
import { appendEvent, makeEvent, validateEvent, KINDS } from './events.mjs';
import { appendReply } from './responding.mjs';
import { appendEventToStore, appendReplyToStore } from './storewrites.mjs';
import { createAgentsApi, agentTool } from './agentroutes.mjs';
import { startEffort, finishEffort, sendMessage, checkInbox, submitProposal, writeProposalFolder, requestReview, OUTCOMES } from './contract.mjs';
import { logCall, listCalls } from './calllog.mjs';
import { resolveToolArgs, resolveCardRef, looksLikeCode, codeFor } from './cardcodes.mjs';
import { askNew } from './asknew.mjs';
import { runOp } from './ops.mjs';
import { findMatches, describeMatch } from './matches.mjs';
import { postFact } from './writers.mjs';
import { flushMirrors } from './mirrors.mjs';
import { setAgentStatus, WORKER_STATES } from './workerstatus.mjs';
import { DERIVED_STAGE_SQL } from './stages.mjs';
import { normalizeCol } from './placement.mjs';
import { putDocument, getDocument, listDocuments, searchDocuments, updateDocument, DOC_KINDS } from './documents.mjs';

const text = v => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 2) }] });
const fail = message => ({ content: [{ type: 'text', text: 'error: ' + message }], isError: true });
const one = v => (v === undefined || v === null || v === '' ? null : v);
// Lists come back as one line per item (text is far cheaper for an agent than pretty JSON); details stay JSON.
const clip = (s, n = 120) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };

const docLine = d => `${d.id} · ${d.kind} · ${d.day}${d.stream ? ' · ' + d.stream : ''}${d.card ? ' · card ' + d.card : ''} · ${clip(d.title, 90)}`;

const str = description => z.string().describe(description);
const num = (description, extra = {}) => {
  let s = z.number().int().describe(description);
  if (extra.minimum !== undefined) s = s.min(extra.minimum);
  if (extra.maximum !== undefined) s = s.max(extra.maximum);
  return s.optional();
};

// Every tool returns text, so any client can read it. The names and descriptions are the contract.
export const TOOLS = [
  { name: 'board_streams', description: 'List the board streams with their status, next line and open task count.', inputSchema: z.object({ status: str('Only streams with this status (active, blocked, paused, done).').optional() }) },
  { name: 'board_tasks', description: 'List tasks (cards) with their stage, status and owner. Archived tasks are left out unless asked for.', inputSchema: z.object({ stream: str('Stream id.').optional(), stage: str('Stage id: todo, progress, blocked, review or done (an older id such as waiting is read as the stage it became).').optional(), owner: str('Who owes the next move (you, chief, lead, worker, reviewer…).').optional(), archived: z.boolean().describe('Include archived tasks.').optional(), limit: num('How many to return.', { minimum: 1, maximum: 100 }) }) },
  { name: 'board_task', description: 'One task in full: PRs, decisions, replies and recent events.', inputSchema: z.object({ id: str('Task id, e.g. pr-1 or decision:2026-12-02/folder, or its short code, e.g. C-4F2A.') }) },
  { name: 'board_search', description: 'Deprecated name, use search_history (works until the old names are retired). Full-text search over task titles, the event log and the bodies of reports.', inputSchema: z.object({ query: str('FTS5 query, e.g. sidebar or "pr AND review", or a card short code, e.g. C-4F2A.'), limit: num('Results per kind.', { minimum: 1, maximum: 50 }) }) },
  { name: 'board_signals', description: 'Full-text search over the Now briefing inputs (GitHub, Linear, Jira, calendar, Slack, transcripts, Drive, Confluence), history included: pull requests, review threads, mentions, meetings, messages. Plain words match as prefixes; "a quoted phrase" stays together. Read-only. A [past] mark means it is no longer in the newest snapshot of its source.', inputSchema: z.object({ query: str('Words or a "quoted phrase", e.g. tooltip or Francis.'), source: str('Only this source (github, linear, jira, calendar, transcripts, slack, drive, confluence).').optional(), org: str('Only this org (ada, dialpad).').optional(), kind: str('Only this kind of signal (reviewThreads, mentions, events, items, recaps, mergedPrs…).').optional(), since: str('Only signals at or after this ISO date or date-time.').optional(), limit: num('How many to return.', { minimum: 1, maximum: 100 }) }) },
  { name: 'board_events', description: 'The event log, newest last, filtered by task, stream or kind.', inputSchema: z.object({ task: str('Task id.').optional(), stream: str('Stream id.').optional(), kind: str('Event kind (pr, ticket, agent, decision, note, blocked, done).').optional(), since: str('ISO date or date-time.').optional(), limit: num('How many to return.', { minimum: 1, maximum: 200 }) }) },
  { name: 'board_query', description: 'Run one read-only SQL query against the board store (SELECT, WITH, PRAGMA, EXPLAIN).', inputSchema: z.object({ sql: str('One SQL statement.') }) },
  { name: 'memory_search', description: 'Search preferences, learnings and facts. Superseded memories are kept: the status and valid dates say whether one is current.', inputSchema: z.object({ query: str('FTS5 query.'), scope: str('Only this scope (global, project, stream, person, tool).').optional(), limit: num('How many to return.', { minimum: 1, maximum: 50 }) }) },
  { name: 'memory_context', description: 'A small map of the memory areas and kinds, plus the most recent active items, so an agent knows what to search.', inputSchema: z.object({ scope: str('Only this scope.').optional(), limit: num('How many items.', { minimum: 1, maximum: 50 }) }) },
  { name: 'board_event', description: 'Deprecated name, use post_update (works until the old names are retired). Report one fact to the event ledger (the card writer rewrites the card text from it): card, kind and facts. Written to the store first; events.jsonl follows as a copy. Or hand over a REPORT, the one way to report finished work: effort, title, verdict (pass, partial or fail) and body (markdown) make one card on the effort, searchable with search_history. A pass is a record; partial or fail shows as Needs you.', inputSchema: z.object({ card: str('Card or task id. Required for a fact.').optional(), kind: z.enum(KINDS).describe('What kind of fact. Required for a fact.').optional(), facts: str('One or two plain sentences of facts, one line. Required for a fact.').optional(), pr: str('owner/repo#n').optional(), jira: str('Ticket key.').optional(), terminal: str('address.').optional(), stream: str('Stream id.').optional(), effort: str('The effort id or alias. For a report: the effort it belongs to. For a fact on a card the board does not have yet: the effort the new card goes on (required then; the board does not make cards from a bare id).').optional(), title: str('Report only: what the report is about, a few words.').optional(), verdict: z.enum(['pass', 'partial', 'fail']).describe('Report only: pass is a record; partial or fail shows as Needs you.').optional(), body: str('Report only: the findings in markdown (up to 200000 characters).').optional() }) },
  { name: 'board_agent_status', description: 'Say what a worker is doing on a card, for the status strip the board draws on that card: state working, idle, waiting (waiting on the user) or done, plus one line of what it is doing. Upserts by agent name and counts as a sign of life; call it again on each change. The board shows a worker as stale when nothing has been written for 10 minutes.', inputSchema: z.object({ card: str('Card id or short code the worker is working for.'), agent: str('A short name for the worker (letters, digits, . : _ -).'), state: z.enum(WORKER_STATES).describe('working, idle, waiting or done.'), note: str('One line of what it is doing now.').optional() }) },
  { name: 'board_reply', description: 'Reply on a card as the chief of staff (comments on a hand card, replies on any other; written to the store first, board.json and replies.json follow as copies). Use structured markdown.', inputSchema: z.object({ id: str('Card id, from the drawer or the inbox record.'), text: str('The reply in markdown.') }) },
  { name: 'board_register', description: 'Deprecated name, use start_effort (works until the old names are retired; it registers the role and does not join an effort). Register as the holder of a role so the board sends that role\'s messages to your terminal: chief:dialpad, chief:ada or lead:<stream id>. The latest claim wins and the earlier holder is replaced. Messages held while the role had no live holder are delivered now.', inputSchema: z.object({ role: str('chief:dialpad, chief:ada or lead:<stream id>.'), address: str('Where you can be reached: your terminal address (hc ls) when you have one, e.g. t19b.'), name: str('A short name for the agent.').optional(), session: str('Your Claude session id (the session_id the Stop hook reports). With it the board finds you at the end of a turn even where there is no terminal to type into. Pass it every time.').optional() }) },
  { name: 'board_agents', description: 'List the registered agents: role, terminal address, whether the terminal is live, who it reports to and how many messages are held for the role.', inputSchema: z.object({ all: z.boolean().describe('Include replaced and released holders.').optional() }) },
  { name: 'board_ask', description: 'Deprecated name, use raise_decision (works until the old names are retired). Ask the user something: ONE call that puts a request on the board. With no card it CREATES a decision card (visible on the board at once; pass effort to place it on that effort) and returns its id and #card= link; with `card` (an existing decision card, id or short code) it opens a NEW ROUND on that card (questions still open are superseded unless replaceOpen is false; the old name cardId keeps them open unless replaceOpen is true; earlier answers stay in History). Input is forgiving: option ids come from labels, a missing detail gets a short sentence, the first option is recommended, a question with options is a choice and one without is a free-text question (type text), derived ids are made unique. Wrong input is refused with the exact fix. Give a summary as a bold lead line, then 3 to 6 bullets that each start with a bold label (1500 characters at most). A question is the text the user reads, so put the context in it (4000 characters at most). For a go-ahead question send one choice question with oneClick true: its first option is the recommendation and the page shows the options as buttons that send at once. Refused for an archived card or a card that is not a decision card.', inputSchema: z.object({ title: str('Card title (new card). Defaults to the first question\'s title.').optional(), stream: str('Stream id (new card); see board_streams. Left out, the board guesses.').optional(), summary: str('"In short": a bold lead line, then 3 to 6 bullets that each start with a bold label. Optional on a round (replaces the card summary).').optional(), source: str('Where this came from (session, PR, doc id); shown in the card history.').optional(), effort: str('New card: the effort (id or short code) to place it on; an unknown effort is refused with the list of efforts. Left out, the card waits on the Unassigned list. Not with card.').optional(), card: str('An existing decision card (id or short code) to open a new round on. Leave out to create a new card.').optional(), cardId: str('Old name of card.').optional(), questions: z.array(z.union([str('A free-text question: the text the user reads.'), z.looseObject({ id: str('Question id, lowercase kebab-case; derived from the title when left out.').optional(), title: str('Short title; derived from the question when left out.').optional(), question: str('The question, in markdown, with the context needed to answer it.'), type: z.enum(['choice', 'multi', 'toggle', 'text']).describe('Defaults to choice when there are options, text when there are none.').optional(), options: z.array(z.union([str('Option label, e.g. "Keep it".'), z.looseObject({ id: str('Option id (kebab-case); derived from the label when left out.').optional(), label: str('Option label.'), detail: str('One line on what choosing it means; defaults to a short sentence.').optional() })])).describe('2 to 8 options for choice and multi; leave out for a free-text question.').optional(), recommended: str('Option label or id you recommend (choice); defaults to the first option.').optional(), oneClick: z.boolean().describe('A go-ahead question: options become buttons that send at once. Must be the only open question; first option is your recommendation.').optional() })])).describe('The questions, at least one.'), replaceOpen: z.boolean().describe('With card: mark questions still open as decided with the answer "superseded". Defaults to true with card, false with the old cardId.').optional() }) },
  { name: 'start_effort', description: 'First call of every session. Creates or joins the effort you work on, registers your role so the board sends that role\'s messages to your terminal (the board_register path), and records the worktree you work in. effort is an existing effort id or alias, or a title to create a new one (a title has spaces or capitals; an id-like name that matches nothing is refused as a typo; a new effort gets a slug id and no cards; nothing is linked to it for you). Returns the effort id, your role and how many messages are held for it. Call finish when the work ends.', inputSchema: z.object({ effort: str('An existing effort id or alias, or a title with spaces or capitals for a new effort.'), role: str('chief:dialpad, chief:ada, lead:<effort> or worker.'), address: str('Where you can be reached: your terminal address (hc ls) when you have one, e.g. t19b.'), name: str('A short name for the agent.').optional(), session: str('Your Claude session id (the session_id the Stop hook reports). With it the board finds you at the end of a turn even where there is no terminal to type into. Pass it every time.').optional(), branch: str('The git branch you work on.').optional(), worktree: str('The absolute path of the worktree you work in.').optional(), parent: str('A parent effort id when this is a sub-effort (one level).').optional(), new_because: str('Only for a new effort whose title is close to an existing one: one sentence on why it is a different effort. The board shows you the matches and asks first.').optional() }) },
  { name: 'find_matches', description: 'Search before you create. Give every key you have (PR, ticket, branch, decision folder, terminal, a title) and get back the efforts and items that already carry them, archived and merged ones included. An exact match is where your work goes. Read only.', inputSchema: z.object({ pr: str('owner/repo#123').optional(), ticket: str('Ticket key, e.g. DLT-3511.').optional(), branch: str('Git branch.').optional(), folder: str('Decision folder, e.g. 2026-12-10/chat-organization.').optional(), title: str('A title to compare with existing efforts and items.').optional(), effort: str('An effort id, alias or code.').optional() }) },
  { name: 'add_item', description: 'Add one item to an effort: a worker, pr, decision, ticket, todo, question or idea. An idea (title plus an optional note) is listed apart at the top of the drawer of its effort as an upcoming idea; it is not a card and does not count toward a next step. Always name the effort. The board searches first: the same PR on this effort returns that item (and posts your note to it); the same PR on another card is refused (post to that card instead); a matching ticket, folder or similar title asks you to extend what exists or to give new_because, one sentence on why this is new. You cannot move, merge, park, close or archive: raise a question item or message the chief.', inputSchema: z.object({ effort: str('The effort id or alias.'), kind: z.enum(['worker', 'pr', 'decision', 'ticket', 'todo', 'question', 'idea']).describe('What the item is.'), title: str('A few plain words.'), pr: str('owner/repo#123').optional(), ticket: str('Ticket key.').optional(), branch: str('Git branch.').optional(), folder: str('Decision folder.').optional(), terminal: str('Your terminal address (worker items).').optional(), note: str('A note to post when the item already exists.').optional(), new_because: str('One sentence on why this is not a duplicate of the matches the board showed you.').optional(), address: str('Your address, recorded as who added it.').optional() }) },
  { name: 'attach_key', description: 'Add a PR, ticket, branch or decision folder to an item, so search finds it there. Refused when the key already sits on an item of another effort.', inputSchema: z.object({ item: str('Item id or short code.'), kind: z.enum(['pr', 'ticket', 'branch', 'folder']).describe('The kind of key.'), key: str('The key: owner/repo#123, DLT-3511, a branch, or a decision folder.'), address: str('Your address, recorded as who attached it.').optional() }) },
  { name: 'archive_effort', description: 'Archive a DONE effort. Only a registered chief of staff may call it (role chief:dialpad or chief:ada, and address must match your active registration; register with start_effort or board_register first). Refused with one plain sentence unless every live item on the effort is done (no agent working, no open decision, no PR in review) and no sub-effort is open. A reason is required and is shown in the Archived view as archived by chief. If the user told you in chat to archive something that is not done, pass approved_by with who said so; it is recorded with the reason. The user can Undo or Restore. Nothing else is opened up: parking, closing, moving, merging, splitting and renaming stay the user\'s.', inputSchema: z.object({ effort: str('The effort id, alias or code.'), reason: str('One plain sentence on why it is done.'), approved_by: str('Who said to archive it when it is not done yet, e.g. "Joshua, in chat 2026-12-16".').optional(), role: str('Your role: chief:dialpad or chief:ada.'), address: str('Your address, as you registered it.') }) },
  { name: 'archive_item', description: 'Archive one DONE item (a card): a merged or closed PR, an answered decision, a finished worker, anything in the Done column. Only a registered chief of staff may call it (role and address must match your active registration). A reason is required and is shown in the Archived view as archived by chief. If the user told you in chat to archive something that is not done, pass approved_by with who said so; it is recorded with the reason. The user can Undo or Restore.', inputSchema: z.object({ item: str('The item id or card code.'), reason: str('One plain sentence on why it is done.'), approved_by: str('Who said to archive it when it is not done yet.').optional(), role: str('Your role: chief:dialpad or chief:ada.'), address: str('Your address, as you registered it.') }) },
  { name: 'evaluate_idea', description: 'Write how an idea on an effort could be done. Only a registered chief of staff may call it (role chief:dialpad or chief:ada, and address must match your active registration). The text is stored on the idea, its status becomes evaluated, and the user sees it under the idea in the effort drawer, then accepts or drops it. Refused when the user already accepted or dropped the idea. The idea id is in the message that asked you to evaluate it.', inputSchema: z.object({ item: str('The idea id, as the evaluation request gave it.'), evaluation: str('How it could be done: plain text, what it takes, the options, what you recommend. At most 8000 characters; put a long write-up in a document and link it.'), role: str('Your role: chief:dialpad or chief:ada.'), address: str('Your address, as you registered it.') }) },
  { name: 'set_idea_status', description: 'Mark an idea evaluating (you are looking at it). Only a registered chief of staff may call it (role and address must match your active registration). A chief sets only evaluating; evaluated comes from evaluate_idea, and accepted or dropped are the user\'s.', inputSchema: z.object({ item: str('The idea id.'), status: z.enum(['evaluating']).describe('The only status a chief sets here.'), role: str('Your role: chief:dialpad or chief:ada.'), address: str('Your address, as you registered it.') }) },
  { name: 'finish', description: 'Last call of a piece of work. Checks, then records the outcome and removes the worktree through the board\'s guard: the worktree must be clean and its commits pushed (finish never pushes and never uses force). If a check fails nothing is recorded or removed, and the reply says exactly what is missing. It never archives, holds or moves a card: card state follows from facts. With no worktree it just records the outcome.', inputSchema: z.object({ effort: str('The effort id or alias.'), outcome: z.enum(OUTCOMES).describe('shipped, discarded or handoff.'), note: str('One or two plain sentences: what happened, or what the next owner needs.').optional(), worktree: str('Absolute path of one worktree. Default: the worktrees linked to the effort.').optional(), address: str('Only the worktrees reported from this terminal.').optional() }) },
  { name: 'send_message', description: 'Send a message to another agent. It is stored in the board inbox addressed to a role (chief:dialpad, chief:ada, lead:<effort>) or an address (a Herdr terminal such as t19b, or a short name), and shown in the event ledger. Nothing is typed into the receiver\'s terminal: the receiver gets it at the end of its next turn (a Stop hook), or when it calls check_inbox, and if it is still unread after about 20 seconds the board types a one-line nudge (a count, never the message) into a live terminal. A role with nobody live keeps the message until someone registers. To a run:<id> the message is stored for a running run (its Stop hook hands it over) and wakes a finished one at once by resuming its session. Use it instead of hc send.', inputSchema: z.object({ to: str('A role (chief:dialpad, chief:ada, lead:<effort>) or an address.'), text: str('The message, plain text.'), from: str('Your role or terminal address, so the receiver can answer.').optional(), effort: str('The effort this is about.').optional() }) },
  { name: 'check_inbox', description: 'Read the messages waiting for you: pass your role, your terminal address, your run id (a worker the board started), your Claude session id, or any of them (an address also reads for every role it holds). Returns the unread messages and marks them read. Messages also arrive by themselves at the end of a turn when the board hook is installed.', inputSchema: z.object({ role: str('Your role.').optional(), address: str('Your address, as you registered it.').optional(), run: str('Your run id, if the board started you (r-1a2b3c4d): the preamble of your task names it.').optional(), session: str('Your Claude session id, the one you passed to start_effort. It finds you when you have no terminal address to give.').optional(), limit: num('How many to return.', { minimum: 1, maximum: 100 }) }) },
  { name: 'submit_proposal', description: 'A short direction check before a big build. Creates a decision card for the user, attached to the effort, with one question: accept, change or stop (and a notes field). text is the summary: a bold lead line, then 3 to 6 bullets that each start with a bold label. A plan or spec is not a proposal: keep those for yourself.', inputSchema: z.object({ effort: str('The effort id or alias.'), title: str('The direction in a few words.'), text: str('The summary: a bold lead line, then bullets that each start with a bold label.') }) },
  { name: 'request_review', description: 'A pull request is ready for the user. Records the PR on the effort: it joins the item that already carries that PR (found by the PR itself, not by guessing a card), or becomes a new PR item on the effort. A PR that already sits on another effort\'s card is refused: post to that card. It changes no state by itself.', inputSchema: z.object({ effort: str('The effort id or alias.'), pr: str('owner/repo#123'), note: str('One plain sentence: what to look at.').optional(), card: str('The item id or short code the PR belongs to. Leave it out: the board finds the item that already carries the PR, or adds one on the effort.').optional() }) },
  { name: 'spawn_agent', description: 'Start a headless worker on an effort. Only a registered chief, or the lead of that effort, may call it (role and address must match your active registration). You give a profile and a task, never a command: worker (Sonnet), worker-light (Haiku, low effort) or worker-review (Opus, high effort). Give repo and branch (the board creates the worktree under its worktree folder, from base or the repo\'s default branch) or the path of an existing worktree. The login (Dialpad or Ada) comes from the repo\'s git remote; ticket is a cross-check. If there is no remote, or repo and ticket disagree, nothing starts and a decision for the user is raised: call again with decision set to that card once it is answered. The worker runs unattended with your settings rules; when it ends you get a message from run:<id> with its final result, and a permission it lacked becomes a card for the user. At most 4 run at once, each for at most 90 minutes (settings).', inputSchema: z.object({ effort: str('The effort id or alias.'), profile: z.enum(['worker', 'worker-light', 'worker-review']).describe('worker, worker-light or worker-review (stream-lead is not spawnable).'), task: str('The task: what the worker should do and what to report. Plain text; no credentials.'), repo: str('Absolute path of a git repo; with branch, the board creates the worktree.').optional(), branch: str('The new branch name for the worktree.').optional(), base: str('The ref to branch from. Default: the repo\'s default branch.').optional(), worktree: str('Absolute path of an existing worktree (top level of a git worktree in an allowed folder), instead of repo and branch.').optional(), ticket: str('The ticket key, e.g. DP-123 or AGI-45, to cross-check the login.').optional(), decision: str('The login decision card the user answered, after a refused start.').optional(), role: str('Your role: chief:dialpad, chief:ada or lead:<effort>.'), address: str('Your address, as you registered it.') }) },
  { name: 'board_runs', description: 'The runs the board started: id, effort, profile, status (running, finished, failed, stopped, blocked), login, times. Pass id for one run in full: its final result and the tail of its error log. Read only.', inputSchema: z.object({ id: str('A run id, e.g. r-1a2b3c4d.').optional(), effort: str('Only this effort.').optional(), status: str('Only this status.').optional(), limit: num('How many to return.', { minimum: 1, maximum: 100 }) }) },
  { name: 'stop_agent', description: 'Stop a run the board started: its process group gets SIGTERM, then SIGKILL after 10 seconds. Only the agent that started it, or a chief, may stop it (role and address must match your active registration).', inputSchema: z.object({ id: str('The run id, e.g. r-1a2b3c4d.'), role: str('Your role.'), address: str('Your address, as you registered it.') }) },
  { name: 'board_calls', description: 'The call log: the latest calls agents made to the board (tool, who, source mcp or script, a short summary of the arguments, ok). Read only.', inputSchema: z.object({ tool: str('Only this tool.').optional(), since: str('ISO date or date-time.').optional(), source: str('mcp or script.').optional(), limit: num('How many to return.', { minimum: 1, maximum: 200 }) }) },
  { name: 'memory_write', description: 'Save a preference, learning, decision or fact so later sessions can find it.', inputSchema: z.object({ kind: z.enum(MEMORY_KINDS).describe('What kind of memory.'), scope: str('global, project, stream, person or tool.').optional(), text: str('One clear statement.'), tags: str('Comma separated areas, e.g. board,sqlite.').optional(), source: str('Where it came from (event id, file, session).').optional(), confidence: z.number().describe('0 to 1 when inferred.').optional() }) },
  { name: 'memory_supersede', description: 'Correct a memory: the old row is closed with a date, never deleted, and stays findable as history.', inputSchema: z.object({ id: z.number().int().describe('The memory id to supersede.'), text: str('The corrected memory.'), kind: z.enum(MEMORY_KINDS).describe('New kind, if it changes.').optional(), scope: str('New scope, if it changes.').optional(), tags: str('New tags, if they change.').optional(), source: str('What changed it.').optional() }) },
  { name: 'doc_put', description: 'Write a document (brief, report, note, handoff, plan) into the board database instead of a Markdown file. A document is never overwritten: pass supersedes to write a new version of an earlier one, or call doc_put again for a new document. Returns the document id. The CLI does the same from any folder: node ~/notes/board/bin/doc.mjs put --kind brief --title "..." <file | ->.', inputSchema: z.object({ kind: z.enum(DOC_KINDS).describe('brief, report, note, handoff, plan or other. Default note.').optional(), title: str('A short title.'), body: str('The document in markdown (up to 1000000 characters).'), day: str('The session day, YYYY-MM-DD. Default: today.').optional(), stream: str('The stream (effort) id it belongs to.').optional(), card: str('The card id or short code to attach it to; it then shows in that card\'s Documents list.').optional(), author: str('Who wrote it (a role or short name).').optional(), supersedes: z.number().int().describe('The id of the document this is a new version of. The old text stays readable.').optional() }) },
  { name: 'doc_get', description: 'Read one document by id, with its body. An old version says which one replaced it.', inputSchema: z.object({ id: z.number().int().describe('The document id.') }) },
  { name: 'doc_list', description: 'List the current versions of documents, newest first, without bodies. Filter by kind, day, stream or card.', inputSchema: z.object({ kind: z.enum(DOC_KINDS).describe('Only this kind.').optional(), day: str('Only this day, YYYY-MM-DD.').optional(), stream: str('Only this stream id.').optional(), card: str('Only documents attached to this card (id or short code).').optional(), limit: num('How many to return.', { minimum: 1, maximum: 200 }) }) },
  { name: 'doc_search', description: 'Keyword search over the title and body of the current documents (SQLite FTS5: sidebar, "exact phrase", pr AND review), with a snippet around the match.', inputSchema: z.object({ query: str('Words or a "quoted phrase".'), kind: z.enum(DOC_KINDS).describe('Only this kind.').optional(), day: str('Only this day.').optional(), stream: str('Only this stream id.').optional(), card: str('Only this card (id or short code).').optional(), limit: num('How many to return.', { minimum: 1, maximum: 50 }) }) },
];

// New names for old tools: the same handler runs under both names until the old ones are retired.
export const ALIASES = { post_update: 'board_event', raise_decision: 'board_ask', search_history: 'board_search' };
for (const [alias, old] of Object.entries(ALIASES)) {
  const base = TOOLS.find(t => t.name === old);
  TOOLS.push({ ...base, name: alias, description: base.description.replace(/^Deprecated name, use \w+ \(works until the old names are retired\)\. /, '') + ` (Replaces ${old}, which still works until the old names are retired.)` });
}

// Agents do not archive, restore, hold or resume cards: rules and the user own placement. The one exception is archive_effort and archive_item for a registered chief (done work only,
// see lib/ops.mjs); restore, hold and resume stay retired. The page's own buttons and endpoints are unchanged.
export const RETIRED = ['board_archive_card', 'board_restore_card', 'board_hold_card', 'board_resume_card'];
const retired = name => fail(`${name} is retired: archive, hold and placement belong to the board's rules and the user, not to agents (a registered chief may archive done work with archive_effort or archive_item). Report facts with post_update, and call finish when your work ends.`);

// The dispatcher: every MCP tool call goes through here, so this is the one place the call log is written (a wrapper script logs through lib/calllog.mjs).
// No protocol and no validation here (the SDK validates against the schema first). A result may be a promise (registration asks hc).
export function callTool(deps, name, args = {}) {
  const store = deps.rw || deps.db;
  const done = r => { logCall(store, { tool: name, source: 'mcp', args, ok: !r.isError, error: r.isError ? r.content[0].text : null }); return r; };
  let r;
  try { r = dispatch(deps, ALIASES[name] || name, args); } catch (e) { done(fail(String(e && e.message || e))); throw e; }
  return r && typeof r.then === 'function' ? r.then(done, e => { done(fail(String(e && e.message || e))); throw e; }) : done(r);
}

function dispatch(deps, name, args = {}) {
  const { db, rw = db, dir = null, sessions = null, store = false, spawner = null, log = () => {}, onWrite = () => {} } = deps;
  if (RETIRED.includes(name)) return retired(name);
  // In store mode the database has the write; the read-only copies (events.jsonl, replies.json, decision folders) follow at once, then the server reloads.
  const wrote = () => { if (store && dir) flushMirrors(rw, { dir }); onWrite(); };
  if (name === 'board_register' || name === 'board_agents' || name === 'start_effort') { // the server passes its own registry service (hc check, release of held messages); without one the claim is stored unverified
    const api = deps.agents || (rw ? createAgentsApi({ getDb: () => rw, hcLs: async () => ({ ok: false }) }) : null);
    if (!api) return fail('the board store is not available');
    if (name !== 'start_effort') return agentTool(api, name, args); // the old tools: register a role (no effort) and list holders
    if (!rw) return fail('the board store is not available');
    return startEffort(rw, api, args).then(r => { if (!r.ok) return fail(r.error); wrote(); return text(`effort ${r.effortId} (${r.created ? 'created' : 'joined'}) · ${r.role}${r.role === 'worker' ? '' : ` held by ${r.address}${r.previous ? ` (replaced ${r.previous})` : ''}${r.verified ? '' : ' (hc could not confirm the terminal)'}`} · ${r.held} held message${r.held === 1 ? '' : 's'}${r.worktree ? ` · worktree ${r.worktree}` : ''}`); });
  }
  if (!db || !rw) return fail('the board store is not available');
  { const r = resolveToolArgs(rw, name, args); if (r.error) return fail(r.error); args = r.args; } // a card short code (C-4F2A) works wherever a card id does
  switch (name) {
    case 'board_streams': {
      const rows = db.prepare(`SELECT s.id, s.name, s.status, s.next, COUNT(t.id) AS tasks FROM streams s
        LEFT JOIN tasks t ON t.stream_id = s.id AND t.archived_at IS NULL WHERE (? IS NULL OR s.status = ?) GROUP BY s.id ORDER BY s.name`).all(one(args.status), one(args.status));
      return text(`${rows.length} streams\n` + rows.map(r => `${r.id} · ${r.status || 'no status'} · ${r.tasks} tasks · ${clip(r.next, 90) || 'no next'}`).join('\n'));
    }
    case 'board_tasks': {
      // The stage filter and the stage printed are the same derived column (an old stage id is read as the stage it became).
      const stage = one(args.stage) ? normalizeCol(one(args.stage)) : null;
      const filters = [['t.stream_id', one(args.stream)], [DERIVED_STAGE_SQL, stage], ['t.owner', one(args.owner)]];
      const where = filters.map(([col]) => `(? IS NULL OR ${col} = ?)`), p = filters.flatMap(([, v]) => [v, v]);
      where.push(...(args.archived ? [] : ['t.archived_at IS NULL']));
      const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 100), total = db.prepare(`SELECT COUNT(*) AS n FROM tasks t WHERE ${where.join(' AND ')}`).get(...p).n;
      const rows = db.prepare(`SELECT t.id, t.title, ${DERIVED_STAGE_SQL} AS stage_id, t.owner, t.stream_id, s.name AS stream, t.updated_at
        FROM tasks t LEFT JOIN streams s ON s.id = t.stream_id
        WHERE ${where.join(' AND ')} ORDER BY t.updated_at DESC NULLS LAST LIMIT ?`).all(...p, limit);
      return text(`${total} tasks${total > rows.length ? ` (${rows.length} shown, use limit to see more)` : ''}\n` +
        rows.map(r => `${r.stage_id} · ${r.stream || r.stream_id || 'no stream'} · ${clip(r.title, 90)} · ${r.owner || 'nobody'} · ${String(r.updated_at || '').slice(0, 10)} · ${r.id}`).join('\n'));
    }
    case 'board_task': {
      const t = db.prepare(`SELECT t.*, st.name AS stage_name, s.name AS stream_name FROM tasks t LEFT JOIN stages st ON st.id = t.stage_id LEFT JOIN streams s ON s.id = t.stream_id WHERE t.id = ?`).get(args.id);
      if (!t) return fail('no task with id ' + args.id);
      delete t.data;
      return text({
        ...t,
        code: codeFor(rw, t.id),
        prs: db.prepare('SELECT repo, n, state FROM prs WHERE task_id = ? ORDER BY n').all(args.id),
        decisions: db.prepare('SELECT question_id, title, type, answer, answered_at FROM decisions WHERE task_id = ?').all(args.id),
        replies: db.prepare('SELECT who, at, text FROM replies WHERE task_id = ? ORDER BY id DESC LIMIT 5').all(args.id),
        events: db.prepare("SELECT seq, at, kind, facts FROM events WHERE task_id = ? AND kind <> 'progress' ORDER BY seq DESC LIMIT 5").all(args.id),
      });
    }
    case 'board_search': {
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 50);
      const byCode = resolveCardRef(rw, args.query); // a card code (C-4F2A) finds its card; it is not an FTS query, so it skips the text search
      if (byCode.error && looksLikeCode(args.query)) return fail(byCode.error);
      const coded = byCode.code ? db.prepare('SELECT id, title, stage_id FROM tasks WHERE id = ?').get(byCode.id) : null;
      const tasks = coded ? [{ ...coded, snippet: '' }] : searchTasks(db, args.query, limit), events = coded ? [] : searchEvents(db, args.query, limit), reports = coded ? [] : searchReports(db, args.query, limit);
      return text(`tasks (${tasks.length}):\n` + tasks.map(r => `${r.stage_id} · ${clip(r.title, 80)} · ${r.id}${r.snippet && r.snippet !== r.title ? `\n  ${clip(r.snippet, 120)}` : ''}`).join('\n') +
        `\nevents (${events.length}):\n` + events.map(e => `${String(e.at).slice(0, 16)} · ${e.stream_id || e.task_id || '-'} · ${clip(e.snippet, 140)}`).join('\n') +
        `\nreports (${reports.length}):\n` + reports.map(r => `${r.verdict} · ${r.effort_id} · ${clip(r.title, 80)} · ${r.task_id}\n  ${clip(r.snippet, 140)}`).join('\n'));
    }
    case 'board_signals': {
      const rows = searchSignals(db, args.query, { source: one(args.source), org: one(args.org), kind: one(args.kind), since: one(args.since), limit: args.limit });
      return text(`${rows.length} signals\n` + rows.map(r => `${r.current ? '' : '[past] '}${String(r.at || r.seen_at || '').slice(0, 16)} · ${r.source}${r.org ? '/' + r.org : ''} · ${r.kind} · ${clip(r.person, 40) || '-'} · ${clip(r.title, 80) || '-'}\n  ${clip(r.snippet, 140)}${r.url ? ' · ' + r.url : ''}`).join('\n'));
    }
    case 'board_events': {
      const where = ['(? IS NULL OR task_id = ?)', '(? IS NULL OR stream_id = ?)', '(? IS NULL OR kind = ?)', '(? IS NULL OR at >= ?)'], p = [];
      for (const k of ['task', 'stream', 'kind', 'since']) { const v = one(args[k]); p.push(v, v); }
      const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 200);
      const rows = db.prepare(`SELECT seq, at, kind, task_id, stream_id, facts FROM events WHERE ${where.join(' AND ')} AND kind <> 'progress' ORDER BY seq DESC LIMIT ?`).all(...p, limit);
      return text(`${rows.length} events, newest first\n` + rows.map(e => `${String(e.at).slice(0, 16)} · ${e.kind} · ${e.stream_id || e.task_id || '-'} · ${clip(e.facts, 160)}`).join('\n'));
    }
    case 'board_query': try { return text(runQuery(db, String(args.sql || ''))); } catch (e) { return fail(String(e && e.message || e)); }
    case 'memory_search': {
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 50), rows = searchMemory(db, args.query, { scope: one(args.scope), limit });
      return text(`${rows.length} memories\n` + rows.map(m => `${m.status === 'active' ? '' : `[${m.status}${m.valid_to ? ' since ' + String(m.valid_to).slice(0, 10) : ''}] `}${m.kind} · ${m.scope || '-'} · ${clip(m.text, 160)}${m.tags ? ` (${m.tags})` : ''}`).join('\n'));
    }
    case 'memory_context': {
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 50), c = memoryContext(db, { scope: one(args.scope), limit });
      return text(`areas: ${c.areas.map(a => `${a.scope || 'none'} ${a.n}`).join(', ') || 'none'}\nkinds: ${c.kinds.map(k => `${k.kind} ${k.n}`).join(', ') || 'none'}\n` +
        c.items.map(m => `- [${m.scope || '-'}/${m.kind}] ${clip(m.text, 160)}${m.tags ? ` (${m.tags})` : ''}`).join('\n'));
    }
    case 'board_agent_status': {
      const r = setAgentStatus(rw, { card: args.card, agent: args.agent, state: args.state, note: one(args.note) });
      if (!r.ok) return fail(r.error);
      wrote();
      return text(`${r.agent} is ${r.state} on ${r.card}`);
    }
    case 'board_event': {
      // A report has a title, a verdict or a body. An effort alone, with a card, kind and facts, is a fact on a card that may not exist yet.
      if (args.title !== undefined || args.verdict !== undefined || args.body !== undefined || (args.effort !== undefined && args.card === undefined)) {
        const r = postReport(rw, { effort: args.effort, title: args.title, verdict: args.verdict, body: args.body, sessions, dir });
        if (!r.ok) return fail(r.error);
        wrote();
        return text(r.existing ? `report already posted: ${r.id}` : r.verdict === 'pass' ? `report recorded on the effort (pass): ${r.id}` : `report posted on the effort (${r.verdict}): ${r.id} (it shows as Needs you)`);
      }
      for (const k of ['card', 'kind', 'facts']) if (!args[k]) return fail(`${k} is required (or effort, title, verdict and body for a report)`);
      const refs = {}; for (const k of ['pr', 'jira', 'terminal', 'stream']) if (args[k]) refs[k] = String(args[k]);
      if (store) {
        const r = postFact(rw, { card: args.card, kind: args.kind, facts: args.facts, refs, effort: one(args.effort), actor: refs.terminal || 'agent', source: 'mcp' });
        if (!r.ok) return fail(r.error);
        wrote();
        return text(`event ${r.seq ?? ''} added: ${r.event.card} ${r.event.kind} at ${r.event.at}${r.created ? ` (new ${r.itemId} on ${args.effort})` : ''}${r.warning ? `\nnote: ${r.warning}` : ''}`);
      }
      const event = makeEvent(args.card, args.kind, args.facts, refs);
      if (!dir) return fail('no board folder is configured');
      const r = appendEvent(join(dir, 'events.jsonl'), event);
      if (r.error) return fail(r.error);
      const seq = addEvent(rw, { ...r.event, stream: refs.stream || null }, 'mcp');
      return text(`event ${seq ?? ''} added: ${r.event.card} ${r.event.kind} at ${r.event.at}`);
    }
    case 'find_matches': {
      const m = findMatches(db, { pr: one(args.pr), ticket: one(args.ticket), branch: one(args.branch), folder: one(args.folder), title: one(args.title), effort: one(args.effort) });
      const line = h => `${h.type} ${h.id}${h.effortId && h.type === 'item' ? ` on ${h.effortId}` : ''} · ${describeMatch(db, h)}`;
      return text(`${m.exact.length} exact, ${m.similar.length} similar\n` + [...m.exact.map(h => 'exact · ' + line(h)), ...m.similar.map(h => `similar ${h.score} · ` + line(h))].join('\n'));
    }
    case 'add_item': case 'attach_key': {
      if (!store) return fail(`${name} needs the SQLite store (this board is reading files)`);
      const { address, ...rest } = args;
      const r = runOp(rw, { op: name, actorKind: 'agent', actor: address || 'agent', args: rest });
      if (!r.ok) return fail(`${r.error}${r.matches ? '\n' + [...r.matches.exact, ...r.matches.similar].slice(0, 5).map(h => `  ${h.type} ${h.id}${h.effortId ? ` (effort ${h.effortId})` : ''} · ${describeMatch(db, h)}`).join('\n') : ''}`);
      wrote();
      return text(name === 'add_item' ? `${r.existing ? 'already on the card' : 'added'}: ${r.itemId} on ${r.effortId}` : r.added ? `attached to ${r.itemId}` : `${r.itemId} already has it`);
    }
    case 'evaluate_idea': case 'set_idea_status': {
      if (!store) return fail(`${name} needs the SQLite store (this board is reading files)`);
      const { role, address, ...rest } = args;
      const r = runOp(rw, { op: name, actorKind: 'agent', actor: address || 'agent', chief: { role, address }, args: rest });
      if (!r.ok) return fail(r.error);
      wrote();
      return text(r.unchanged ? `${r.itemId} was already ${r.status || 'in that status'}` : name === 'evaluate_idea' ? `evaluated: ${r.itemId}. The user sees it in the effort drawer and accepts or drops it.` : `${r.itemId} is ${r.status}`);
    }
    case 'archive_effort': case 'archive_item': {
      if (!store) return fail(`${name} needs the SQLite store (this board is reading files)`);
      const { role, address, ...rest } = args;
      const r = runOp(rw, { op: name, actorKind: 'agent', actor: address || 'agent', chief: { role, address }, args: rest });
      if (!r.ok) return fail(r.error);
      wrote();
      return text(r.already ? `${r.itemId} was already archived` : `archived by chief: ${r.itemId || r.effortId}. The user can Undo or Restore it.`);
    }
    case 'board_reply': {
      if (store) {
        const r = appendReplyToStore(rw, { id: String(args.id || ''), text: String(args.text ?? ''), sessions, source: 'mcp' });
        if (r.error) return fail(r.error);
        wrote();
        return text(`reply added to ${args.id} (${r.where})`);
      }
      if (!dir || !sessions) return fail('the board folder or sessions folder is not configured');
      const r = appendReply({ dir, sessions, id: String(args.id || ''), text: String(args.text ?? '') });
      if (r.error) return fail(r.error);
      rw.prepare('INSERT INTO replies (task_id, who, at, text, source) VALUES (?, ?, ?, ?, ?)').run(args.id, r.reply.who, r.reply.at, r.reply.text, 'mcp');
      return text(`reply added to ${args.id} (${r.where})`);
    }
    case 'board_ask': { // sessions and dir come from the server; with no card this creates a decision card, with one it opens a round (lib/asknew.mjs)
      if (!sessions) return fail('the sessions folder is not configured');
      let a = args;
      if (a.card !== undefined && a.card !== null && a.card !== '') { const c = resolveCardRef(rw, a.card); if (c.error) return fail(c.error); a = { ...a, card: c.id }; }
      const r = askNew({ rw, dir, sessions, store, args: a });
      if (!r.ok) return fail(r.error);
      onWrite();
      return text(r.text);
    }
    case 'finish': {
      if (!store) return fail('finish needs the SQLite store (this board is reading files)');
      return finishEffort(rw, { effort: args.effort, outcome: args.outcome, note: args.note, worktree: one(args.worktree), address: one(args.address) }).then(r => {
        if (r.error) return fail(r.error);
        wrote();
        if (!r.ok) return fail(`not finished: ${r.outcome} on ${r.effortId}. ${r.note || ''}\n` + r.missing.map(m => `${m.path}\n  - ${m.reasons.join('\n  - ')}`).join('\n'));
        return text(`${r.effortId} finished (${r.outcome}): ${r.removed.length ? `removed ${r.removed.join(', ')}` : r.gone.length ? `worktree already gone (${r.gone.join(', ')})` : 'no worktree to remove'}. Outcome recorded. Nothing was pushed, archived or moved.`);
      });
    }
    case 'send_message': {
      if (!store) return fail('messages need the SQLite store (this board is reading files)');
      if (/^run:/i.test(String(args.to || '').trim())) {
        if (!spawner) return fail('runs are not available here');
        return spawner.sendToRun({ to: String(args.to).trim().toLowerCase(), text: args.text, from: one(args.from), effort: one(args.effort) }).then(r => {
          if (!r.ok) return fail(r.error);
          wrote();
          return text(r.delivery === 'woken' ? `message ${r.id} to ${r.to}: the run had finished, so the board woke its session as ${r.runId} with your message. You get its result as a message from run:${r.runId}.` : `message ${r.id} to ${r.to}: stored. The run is still working; its Stop hook hands the message over when its current turn ends. If it finishes first, the board wakes it with the message.`);
        });
      }
      const r = sendMessage(rw, { to: args.to, text: args.text, from: one(args.from), effort: one(args.effort), dir });
      if (!r.ok) return fail(r.error);
      wrote();
      return text(`message ${r.id} to ${r.to}: stored, not typed anywhere. ${r.to} gets it at the end of its next turn, or when it calls check_inbox; if it is still unread in about 20 seconds and its terminal is live, the board types a one-line nudge (a count, not your text). If nobody holds ${r.to} yet it waits for the next agent that registers.`);
    }
    case 'check_inbox': {
      const r = checkInbox(rw, { role: one(args.role), address: one(args.address), run: one(args.run), session: one(args.session), limit: args.limit });
      if (!r.ok) return fail(r.error);
      if (r.messages.length) wrote();
      return text(`${r.messages.length} message${r.messages.length === 1 ? '' : 's'}\n` + r.messages.map(m => `${String(m.at).slice(0, 16)} · from ${m.from}${m.effort ? ` · effort ${m.effort}` : ''}\n  ${m.text}`).join('\n'));
    }
    case 'submit_proposal': {
      if (!store) return fail('proposals need the SQLite store (this board is reading files)');
      const r = submitProposal(rw, { effort: args.effort, title: args.title, text: args.text, sessions });
      if (!r.ok) return fail(r.error);
      if (dir) writeProposalFolder(rw, { dir, cardId: r.cardId });
      onWrite();
      return text(`${r.cardId}: proposal "${args.title}" is on the board for the user, attached to ${r.effortId}. They answer accept, change or stop; the answer reaches you through the board.`);
    }
    case 'request_review': {
      if (!store) return fail('request_review needs the SQLite store (this board is reading files)');
      const r = requestReview(rw, { effort: args.effort, pr: args.pr, note: args.note, card: one(args.card) });
      if (!r.ok) return fail(r.error);
      wrote();
      return text(`review requested on ${r.pr} for ${r.effortId}: ${r.created ? 'added as' : 'joined'} ${r.cardId}`);
    }
    case 'spawn_agent': {
      if (!store) return fail('spawn_agent needs the SQLite store (this board is reading files)');
      if (!spawner) return fail('spawning is not available here');
      return spawner.spawn(args).then(r => {
        if (!r.ok) { wrote(); return fail(r.error); }
        wrote();
        return text(`run ${r.id} started: ${r.profile} on ${r.effort}, ${r.login} login, in ${r.cwd}${r.createdWorktree ? ' (worktree created)' : ''}. session ${r.session}. When it ends you get a message from run:${r.id}; board_runs shows its status, stop_agent stops it.`);
      });
    }
    case 'board_runs': {
      if (!spawner) return fail('runs are not available here');
      const r = spawner.list({ id: one(args.id), effort: one(args.effort), status: one(args.status), limit: args.limit });
      if (!r.ok) return fail(r.error);
      if (r.detail) return text(r.detail);
      return text(`${r.runs.length} runs, newest first\n` + r.runs.map(x => `${x.id} · ${x.effort || '-'} · ${x.profile} · ${x.status} · ${x.login} · ${String(x.startedAt).slice(0, 16)}${x.endedAt ? ' to ' + String(x.endedAt).slice(11, 16) : ''}${x.parentRun ? ' · wake of ' + x.parentRun : ''}`).join('\n'));
    }
    case 'stop_agent': {
      if (!spawner) return fail('runs are not available here');
      return spawner.stop(args).then(r => { if (!r.ok) return fail(r.error); wrote(); return text(`run ${r.id} stopped`); });
    }
    case 'board_calls': {
      const rows = listCalls(db, { tool: one(args.tool), since: one(args.since), source: one(args.source), limit: args.limit });
      return text(`${rows.length} calls, newest first\n` + rows.map(c => `${String(c.at).slice(0, 19)} · ${c.tool} · ${c.source} · ${c.role || c.terminal || '-'} · ${c.ok ? 'ok' : 'error: ' + clip(c.error, 80)} · ${c.args || ''}`).join('\n'));
    }
    case 'memory_write': {
      if (!MEMORY_KINDS.includes(args.kind)) return fail('kind must be one of ' + MEMORY_KINDS.join(', '));
      if (!String(args.text || '').trim()) return fail('text is empty');
      const id = addMemory(rw, { kind: args.kind, scope: one(args.scope) || 'global', text: String(args.text).trim(), tags: one(args.tags), source: one(args.source), confidence: Number.isFinite(args.confidence) ? args.confidence : null });
      return text(`memory ${id} saved (${args.kind}, ${one(args.scope) || 'global'})`);
    }
    case 'memory_supersede': {
      try {
        const r = supersedeMemory(rw, { id: Number(args.id), text: String(args.text || '').trim(), kind: one(args.kind), scope: one(args.scope), tags: one(args.tags), source: one(args.source) });
        return text(`memory ${r.oldId} superseded by ${r.newId}`);
      } catch (e) { return fail(String(e && e.message || e)); }
    }
    case 'doc_put': {
      const r = args.supersedes !== undefined && args.supersedes !== null
        ? updateDocument(rw, args.supersedes, { title: args.title, body: args.body, author: one(args.author) })
        : putDocument(rw, { kind: args.kind, title: args.title, body: args.body, day: one(args.day), stream: one(args.stream), card: one(args.card), author: one(args.author) });
      if (!r.ok) return fail(r.error);
      onWrite();
      return text(r.changed === false ? `document ${r.id}: nothing changed, no new version` : r.previous ? `document ${r.id} written, a new version of ${r.previous} (the old text stays)` : `document ${r.id} written`);
    }
    case 'doc_get': {
      const d = getDocument(db, args.id);
      if (!d) return fail('no document ' + args.id);
      return text(`${docLine(d)}${d.supersedes ? ` · replaces ${d.supersedes}` : ''}${d.supersededBy ? ` · REPLACED by ${d.supersededBy}` : ''}\n\n${d.body}`);
    }
    case 'doc_list': {
      const rows = listDocuments(db, { kind: one(args.kind), day: one(args.day), stream: one(args.stream), card: one(args.card), limit: args.limit });
      return text(`${rows.length} documents, newest first\n` + rows.map(docLine).join('\n'));
    }
    case 'doc_search': {
      try {
        const rows = searchDocuments(db, args.query, { kind: one(args.kind), day: one(args.day), stream: one(args.stream), card: one(args.card), limit: args.limit });
        return text(`${rows.length} documents\n` + rows.map(d => `${docLine(d)}\n  ${clip(d.snippet, 160)}`).join('\n'));
      } catch (e) { return fail(String(e && e.message || e)); }
    }
    default: return fail('unknown tool ' + name);
  }
}

// A fresh instance per connection/request: the SDK's factory model. The deps are closed over, never re-opened here.
export function boardMcpServer({ db, rw = db, dir = null, sessions = null, store = false, skills = null, agents = null, spawner = null, log = undefined, onWrite = undefined, name = 'board', version = '0.1.0' } = {}) {
  const deps = { db, rw, dir, sessions, store, agents, spawner, log, onWrite };
  const server = new McpServer({ name, version });
  for (const tool of TOOLS) {
    server.registerTool(tool.name, { description: tool.description, inputSchema: tool.inputSchema }, async args => {
      try { return callTool(deps, tool.name, args || {}); }
      catch (e) { return fail(String(e && e.message || e)); }
    });
  }
  // A retired name is not in the tool list, but a call to it gets the board's own explanation instead of the protocol's "tool not found".
  server.setToolRequestHandlers();
  const sdkCall = server.server._getRequestHandler('tools/call');
  server.server.removeRequestHandler('tools/call');
  server.server.setRequestHandler('tools/call', (request, ctx) => (RETIRED.includes(request.params.name) ? callTool(deps, request.params.name, request.params.arguments || {}) : sdkCall(request, ctx)));
  if (skills) skills.attach(server);
  return server;
}
