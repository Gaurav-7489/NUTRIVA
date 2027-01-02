import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export class DatabaseInUseError extends Error {
  override readonly name = 'DatabaseInUseError';
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * The embedded database must have exactly one owner. Two processes on the same files would each
 * keep their own copy in memory and silently lose the other's writes.
 */
export function acquireLock(path: string): () => void {
  mkdirSync(dirname(path), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(path, String(process.pid), { flag: 'wx' });
      return () => rmSync(path, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const owner = Number.parseInt(readFileSync(path, 'utf8'), 10);
    if (Number.isInteger(owner) && isRunning(owner)) {
      throw new DatabaseInUseError(
        `The demo database is already open in process ${owner}. Stop that process first. ` +
          `If it is not a NUTRIVA process, delete ${path} and try again.`,
      );
    }
    // The owner was killed without cleaning up. PostgreSQL recovers from its log on opening.
    rmSync(path, { force: true });
  }
  throw new DatabaseInUseError(`Another process took ${path} while this one was starting.`);
}
