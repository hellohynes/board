// Who is this process? A pid alone is not an identity: after a reboot, or when a wrapper is SIGKILLed, the number can belong to another process.
// The board records the process start time and command line next to the pid when it starts a run, and signals only a process that still matches both.
import { execFileSync } from 'node:child_process';

const ps = (pid, field) => execFileSync('ps', ['-o', `${field}=`, '-p', String(pid)], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\s+/g, ' ').trim();

// -> { start, command } for a live process, null when there is no such process, undefined when ps itself could not answer.
export function procIdentity(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const start = ps(pid, 'lstart'), command = ps(pid, 'command');
    return start && command ? { start, command } : null;
  } catch (e) { return e && e.status === 1 ? null : undefined; }
}

// 'same' | 'gone' | 'other' | 'unverified' (the row has no recorded identity, or ps could not answer: the process may be alive, but it is never signalled).
export function sameProcess(pid, recorded) {
  const now = procIdentity(pid);
  if (now === null) return 'gone';
  if (now === undefined || !recorded || !recorded.start || !recorded.command) return 'unverified';
  return now.start === recorded.start && now.command === recorded.command ? 'same' : 'other';
}
