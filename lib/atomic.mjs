// The one way the board writes a file a reader must never see half written: a mirror, a state file, a card or inbox record, a config copy.
// Write to a temp file in the same folder, fsync it, then rename it over the target (a rename inside one folder is atomic). The temp name is unique
// per process and call, so two writers never share one. A failed write leaves the target as it was and no temp file behind.
import { openSync, writeSync, fsyncSync, closeSync, renameSync, unlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

export function writeFileAtomic(file, data) {
  const tmp = `${file}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`;
  let fd;
  try {
    fd = openSync(tmp, 'w');
    writeSync(fd, data);
    fsyncSync(fd);
    closeSync(fd); fd = undefined;
    renameSync(tmp, file);
  } catch (e) {
    if (fd !== undefined) { try { closeSync(fd); } catch { /* already closed */ } }
    try { unlinkSync(tmp); } catch { /* never created */ }
    throw e;
  }
}
