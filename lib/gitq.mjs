// One git call, no shell: the arguments go straight to execFile. -> { ok, out, err }.
import { execFile } from 'node:child_process';

export const git = (cwd, args, { timeout = 20000 } = {}) => new Promise(resolve => {
  execFile('git', cwd ? ['-C', cwd, ...args] : args, { timeout, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
    resolve({ ok: !error, out: String(stdout || '').trim(), err: String(stderr || (error && error.message) || '').trim() });
  });
});
