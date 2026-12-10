// sources.md: one table of every source, so the user can see what is connected, what was fetched and what went wrong.
import { orgLabel } from './util.mjs';

const cell = v => String(v ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
export function sourcesMarkdown(table, { generatedAt = null } = {}) {
  const lines = ['# Briefing sources', '', ...(generatedAt ? [`Built ${generatedAt}.`, ''] : []), '| Source | Org | Status | Fetched at | What was fetched | Errors |', '| --- | --- | --- | --- | --- | --- |'];
  for (const r of table) lines.push(`| ${cell(r.source)} | ${cell(orgLabel(r.org) || r.org)} | ${cell(r.status)} | ${cell(r.fetchedAt || '')} | ${cell(r.fetched)} | ${cell((r.errors || []).join('; '))} |`);
  return lines.join('\n') + '\n';
}
