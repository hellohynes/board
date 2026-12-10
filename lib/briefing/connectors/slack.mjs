import { SLACK } from './tools.mjs';
import { frame, daysAgoDate, isObj, isIso, str } from './common.mjs';

function task(now) {
  const ms = Date.parse(now);
  const d3 = daysAgoDate(ms, 3), d5 = daysAgoDate(ms, 5);
  return `Read the user's own Slack (this login's workspace). Find out who the user is with slack_read_user_profile (no arguments: it defaults to the current user) and keep their user id and display name.

Part 1, data.items: direct messages, group DMs, @mentions of the user and threads the user is part of, from the last 3 days (after:${d3}). Use slack_search_public_and_private with response_format "concise" where you can. Typical searches: filters "is:dm after:${d3}" with channel_types "im,mpim"; filters "after:${d3}" with keywords for the user's mention; messages in threads the user wrote in. Leave out messages the user wrote themselves and messages from bots. Keep at most 20 items, newest first. Open at most 12 threads in total.
For each item you mark addressedToMe true (a question or request aimed at the user, a DM to them, or a mention of them) you MUST open the thread or the surrounding messages (slack_read_thread, or slack_read_channel for a DM) and check whether the user already answered there (iReplied) and whether the user reacted to it (iReacted, via slack_get_reactions or the thread's reactions). Set both truthfully; never guess. If the user is not addressed (they only sit in the thread or channel), addressedToMe is false and you need not open it.
A group DM is kind "dm". Item: {"workspace":"workspace name","kind":"dm|mention|thread","fromName":"sender's display name","fromAvatar":null,"fromIsBot":false,"channel":"#name, or DM, or Group DM (names)","text":"the message text, verbatim, at most 600 characters","ts":"ISO 8601 UTC of the message","permalink":"full URL","addressedToMe":true,"iReplied":false,"iReacted":false,"isQuestion":true}
isQuestion is true when the message asks the user something. addressedToMe, iReplied, iReacted, isQuestion and fromIsBot are always true or false, never null. If a search result carries no permalink, build it as https://<workspace domain>.slack.com/archives/<channel id>/p<ts digits without the dot> (take the domain from other permalinks you saw); null only if the channel id is unknown.

Part 2, data.mine: messages the user wrote in the last 5 days (from:<@their user id> after:${d5}), at most 20, newest first. Item: {"channel":"...","text":"at most 240 characters","ts":"ISO 8601 UTC","permalink":"full URL"}

Set data to {"items":[...],"mine":[...]}. "checked" is the number of messages you looked at in total.`;
}

function check(data) {
  const problems = [], notes = [];
  for (const k of ['items', 'mine']) if (!Array.isArray(data[k])) problems.push(`data.${k} is missing`);
  (Array.isArray(data.items) ? data.items : []).forEach((it, i) => {
    const at = `items[${i}]`;
    if (!isObj(it)) { problems.push(`${at} is not an object`); return; }
    for (const k of ['kind', 'fromName', 'channel', 'text']) if (!str(it[k])) problems.push(`${at} has no ${k}`);
    if (str(it.kind) && !['dm', 'mention', 'thread'].includes(it.kind)) problems.push(`${at} has kind ${JSON.stringify(it.kind)}`);
    if (!isIso(it.ts)) problems.push(`${at} has no valid ts`);
    for (const k of ['addressedToMe', 'iReplied', 'iReacted', 'isQuestion', 'fromIsBot']) if (typeof it[k] !== 'boolean') problems.push(`${at} ${k} is not a boolean`);
    if (!str(it.permalink)) notes.push(`slack: item ${i} has no permalink`);
  });
  (Array.isArray(data.mine) ? data.mine : []).forEach((m, i) => { if (!isObj(m) || !str(m.text) || !isIso(m.ts)) problems.push(`mine[${i}] needs text and ts`); });
  return { problems, notes };
}

export default {
  source: 'slack', staleMs: 30 * 60e3, intervalMs: 30 * 60e3, model: 'sonnet', timeoutMs: 8 * 60e3, maxBudgetUsd: 5,
  logins: [{ org: 'dialpad', label: 'Dialpad', configDir: null }, { org: 'ada', label: 'Ada', configDir: '~/.claude-ada' }],
  connectors: ['claude.ai Slack'],
  tools: SLACK, arrays: ['items', 'mine'], primary: ['items', 'mine'],
  prompt: ({ now, login }) => frame({ source: 'slack', org: login.org, orgLabel: login.label, now, task: task(now) }),
  check,
  summary: c => `${c.items || 0} items (last 3 days), ${c.mine || 0} of my messages (last 5 days)`,
};
