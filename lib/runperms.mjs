// A run that stops for a permission: the exact thing it wanted, and a normalized key to count repeats by.
// Key: the tool plus the command prefix (first two words of a Bash command) or the folder of a file path. The same key blocking runs three times
// is the signal to propose a settings rule. The board only PROPOSES the rule text in a decision card; it never edits a Claude settings file.
import { dirname } from 'node:path';

export const REPEAT_AT = 3;
const oneLine = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// The permission_denials entries of the final result message, as { tool, input }. The shape is the SDK's: { tool_name, tool_use_id, tool_input }.
export function denialsOf(result) {
  const list = result && Array.isArray(result.permission_denials) ? result.permission_denials : [];
  return list.filter(d => d && typeof d === 'object').map(d => ({ tool: String(d.tool_name || d.toolName || 'a tool'), input: d.tool_input ?? d.input ?? {} }));
}
const pathOf = input => (input && typeof input === 'object' ? input.file_path || input.path || input.notebook_path || null : null);

// What the worker wanted, exactly: the tool and its input, cut at 300 characters.
export function exactWhat({ tool, input }) {
  if (tool === 'Bash' && input && typeof input.command === 'string') return clip(`Bash: ${input.command}`, 300);
  const p = pathOf(input);
  if (p) return clip(`${tool}: ${p}`, 300);
  return clip(`${tool}: ${typeof input === 'string' ? input : JSON.stringify(input)}`, 300);
}
export function blockKey({ tool, input }) {
  if (tool === 'Bash') return `Bash:${oneLine(input && input.command).split(' ').slice(0, 2).join(' ')}`;
  const p = pathOf(input);
  return p ? `${tool}:${dirname(String(p))}/*` : tool;
}
// The rule that would allow the key, in Claude Code's permission rule syntax.
export function ruleFor(key) {
  if (key.startsWith('Bash:')) return `Bash(${key.slice(5)}:*)`;
  const m = /^([A-Za-z]+):(.*)\/\*$/.exec(key);
  return m ? `${m[1]}(${m[2]}/**)` : key;
}
