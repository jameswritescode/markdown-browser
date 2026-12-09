import { linkSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";

/**
 * Takes a lock file that holds a process id. When a different process holds the lock, `stale`
 * says if this process can take it over, from the holder's process id and the time of the lock.
 * Two processes can see the same stale lock at the same time. Thus the stale lock moves aside
 * first, and only the process that moved that same lock goes on.
 */
const EMPTY_LOCK_MS = 1_000;

export function takeLockFile(
  lock: string,
  pid: number,
  stale: (holder: number, since: number) => boolean,
): boolean {
  if (create(lock, pid)) return true;
  let holder: number;
  let since: number;
  try {
    holder = Number(readFileSync(lock, "utf8"));
    since = statSync(lock).mtimeMs;
  } catch {
    return create(lock, pid);
  }
  // "wx" makes the file before it writes the id: a new empty lock has a holder that writes now.
  if (!(holder > 0) && Date.now() - since < EMPTY_LOCK_MS) return false;
  if (!stale(holder, since)) return false;
  const aside = `${lock}.${pid}.stale`;
  try {
    renameSync(lock, aside);
  } catch {
    return create(lock, pid);
  }
  let moved = Number.NaN;
  try {
    moved = Number(readFileSync(aside, "utf8"));
  } catch {}
  if (moved !== holder) {
    // A different process took the lock after the check. Give its lock back.
    try {
      linkSync(aside, lock);
    } catch {}
    rmSync(aside, { force: true });
    return false;
  }
  rmSync(aside, { force: true });
  return create(lock, pid);
}

function create(lock: string, pid: number): boolean {
  try {
    writeFileSync(lock, String(pid), { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}
