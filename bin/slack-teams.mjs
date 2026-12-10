#!/usr/bin/env node
// Sets the Slack team id the People section needs for app links (slack://...). Reads only the id of the named workspace from the
// Slack desktop app's local state, then stores { host: id } in the board store's meta key slack_teams.
// Usage: node bin/slack-teams.mjs --host dialpad.slack.com [--db <board.db>] [--dry-run]
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseSlackTeams } from '../lib/briefing/deeplink.mjs';

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const host = String(arg('--host') || '').toLowerCase();
if (!/^[a-z0-9-]+\.slack\.com$/.test(host)) { console.error('usage: slack-teams.mjs --host <workspace>.slack.com [--db board.db] [--dry-run]'); process.exit(2); }
const state = JSON.parse(readFileSync(join(homedir(), 'Library/Application Support/Slack/storage/root-state.json'), 'utf8'));
const domain = host.replace(/\.slack\.com$/, '');
let id = null;
(function walk(o) { if (!o || typeof o !== 'object' || id) return; if (o.domain === domain && /^T[A-Z0-9]+$/.test(o.id || '')) { id = o.id; return; } for (const v of Object.values(o)) walk(v); })(state);
if (!id) { console.error(`no team id found for ${host}; Slack rows keep web links`); process.exit(1); }
if (process.argv.includes('--dry-run')) { console.log(`${host} -> ${id}`); process.exit(0); }
const dbPath = arg('--db') || join(import.meta.dirname, '..', 'board.db');
const db = new DatabaseSync(dbPath);
const row = db.prepare("SELECT value FROM meta WHERE key = 'slack_teams'").get();
const teams = { ...parseSlackTeams(row && row.value), [host]: id };
db.prepare("INSERT INTO meta (key, value) VALUES ('slack_teams', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(teams));
console.log(`slack_teams in ${dbPath}: ${Object.keys(teams).join(', ')}`);
