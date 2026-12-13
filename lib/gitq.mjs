// One git call, no shell: the arguments go straight to execFile. -> { ok, out, err, timedOut }.
import { execFile } from 'node:child_process';

// env: extra variables on top of the process's own (the content check points git at a throwaway object folder).
export const git = (cwd, args, { timeout = 20000, env } = {}) => new Promise(resolve => {
  execFile('git', cwd ? ['-C', cwd, ...args] : args, { timeout, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8', ...(env ? { env: { ...process.env, ...env } } : {}) }, (error, stdout, stderr) => {
    resolve({ ok: !error, timedOut: !!(error && error.killed), out: String(stdout || '').trim(), err: String(stderr || (error && error.message) || '').trim() });
  });
});
