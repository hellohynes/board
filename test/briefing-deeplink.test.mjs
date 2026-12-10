import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deepLink, parseSlackTeams } from '../lib/briefing/deeplink.mjs';

const teams = { 'dialpad.slack.com': 'T0YS8AK7X' };

test('a Slack permalink opens the app on that message; without the workspace team id it stays a web link', () => {
  assert.equal(deepLink('https://dialpad.slack.com/archives/D0C48MLEGKS/p1796845305496249', { slackTeams: teams }), 'slack://channel?team=T0YS8AK7X&id=D0C48MLEGKS&message=1796845305.496249');
  assert.equal(deepLink('https://dialpad.slack.com/archives/C01/p1796845305496249?thread_ts=1796800000.000100&cid=C01', { slackTeams: teams }), 'slack://channel?team=T0YS8AK7X&id=C01&message=1796845305.496249&thread_ts=1796800000.000100');
  assert.equal(deepLink('https://dialpad.slack.com/archives/D0C48MLEGKS/p1796845305496249'), null, 'no team id known');
  assert.equal(deepLink('https://other.slack.com/archives/C01/p1796845305496249', { slackTeams: teams }), null, 'another workspace');
  assert.equal(deepLink('https://dialpad.slack.com/team/U123', { slackTeams: teams }), null, 'not a message permalink');
});

test('a Linear issue URL opens the Linear app; sources with no app stay web links', () => {
  assert.equal(deepLink('https://linear.app/ada-support/issue/loop-4418/some-title'), 'linear://ada-support/issue/LOOP-4418');
  assert.equal(deepLink('https://linear.app/ada-support/project/x'), null);
  for (const u of ['https://github.com/dialpad/dialtone/pull/1800', 'https://dialpad.atlassian.net/browse/DP-1', 'https://docs.google.com/document/d/x', 'not a url', null]) assert.equal(deepLink(u, { slackTeams: teams }), null, String(u));
});

test('the Slack teams setting is JSON of host to team id; anything else reads as none', () => {
  assert.deepEqual(parseSlackTeams('{"Dialpad.slack.com":"T0YS8AK7X"}'), teams);
  assert.deepEqual(parseSlackTeams('{"evil.example.com":"T0YS8AK7X","dialpad.slack.com":"x y"}'), {});
  assert.deepEqual(parseSlackTeams('nope'), {});
  assert.deepEqual(parseSlackTeams(null), {});
});
