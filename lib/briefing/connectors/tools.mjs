// The tools a connector run may call, and the ones it may never call. The run is read-only everywhere: `allow` is the whole
// list passed to --allowedTools (with --permission-mode dontAsk anything else is refused), and `deny` names every write tool of the
// same connectors, so a wrong allow entry still cannot post, send, create, edit or delete.
const t = (server, names) => names.map(n => `mcp__${server}__${n}`);

export const CALENDAR = {
  server: 'claude_ai_Google_Calendar',
  allow: t('claude_ai_Google_Calendar', ['list_calendars', 'list_events', 'get_event', 'search_events']),
  deny: t('claude_ai_Google_Calendar', ['create_event', 'update_event', 'delete_event', 'respond_to_event', 'suggest_time']),
};
export const SLACK = {
  server: 'claude_ai_Slack',
  allow: t('claude_ai_Slack', ['slack_search_public_and_private', 'slack_search_public', 'slack_search_users', 'slack_read_user_profile', 'slack_read_channel', 'slack_read_thread', 'slack_get_reactions', 'slack_list_user_channels', 'slack_search_channels']),
  deny: t('claude_ai_Slack', ['slack_send_message', 'slack_send_message_draft', 'slack_schedule_message', 'slack_add_reaction', 'slack_create_canvas', 'slack_update_canvas', 'slack_create_conversation', 'slack_create_list', 'slack_add_list_record', 'slack_update_list', 'slack_update_list_record', 'slack_add_list_comment', 'slack_update_list_comment', 'slack_get_file_upload_url', 'slack_complete_file_upload']),
};
export const DRIVE = {
  server: 'claude_ai_Google_Drive',
  allow: t('claude_ai_Google_Drive', ['search_files', 'list_recent_files', 'get_file_metadata', 'read_file_content']),
  deny: t('claude_ai_Google_Drive', ['create_file', 'update_file', 'copy_file', 'trash_file', 'share_file', 'request_access']),
};
export const DOCS = {
  server: 'claude_ai_Google_Docs_MCP',
  allow: t('claude_ai_Google_Docs_MCP', ['read_doc']),
  deny: t('claude_ai_Google_Docs_MCP', ['update_doc']),
};
export const ATLASSIAN = {
  server: 'claude_ai_Atlassian_MCP',
  allow: t('claude_ai_Atlassian_MCP', ['atlassianUserInfo', 'getAccessibleAtlassianResources', 'searchConfluence', 'getConfluenceContent', 'search', 'getPeopleInfo', 'discover', 'executeRead']),
  deny: t('claude_ai_Atlassian_MCP', ['executeWrite', 'executeDestructive', 'createConfluenceContent', 'updateConfluenceContent', 'showConfluenceEditor', 'createJiraIssue', 'editJiraIssue', 'transitionJiraIssue', 'addOrEditJiraIssueComment', 'addGraphContext']),
};
export const GMAIL = {
  server: 'claude_ai_Gmail',
  allow: t('claude_ai_Gmail', ['search_threads', 'get_thread', 'get_message']),
  deny: t('claude_ai_Gmail', ['send_message', 'reply', 'forward', 'create_draft', 'update_draft', 'delete_draft', 'create_label', 'update_label', 'delete_label', 'label_message', 'label_thread', 'unlabel_message', 'unlabel_thread', 'update_message_labels', 'apply_sensitive_message_label', 'apply_sensitive_thread_label', 'mark_message_spam', 'mark_thread_spam', 'unmark_message_spam', 'unmark_thread_spam', 'trash_message', 'trash_thread', 'untrash_message', 'untrash_thread', 'download_gmail_attachment']),
};

// Words in a tool's name that mean it changes something. The test checks that no allowed tool has one.
const WRITE_WORDS = new Set(['send', 'reply', 'forward', 'create', 'update', 'delete', 'trash', 'untrash', 'share', 'copy', 'request', 'respond', 'suggest', 'add', 'label', 'unlabel', 'mark', 'unmark', 'apply', 'schedule', 'upload', 'complete', 'transition', 'edit', 'show', 'write', 'post', 'react', 'move', 'merge', 'submit', 'save', 'toggle', 'set', 'archive', 'executewrite', 'executedestructive', 'download']);
export const writeWords = name => String(name).split('__').pop().replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase().split('_').filter(w => WRITE_WORDS.has(w));

export const merge = (...groups) => ({ allow: groups.flatMap(g => g.allow), deny: groups.flatMap(g => g.deny) });
