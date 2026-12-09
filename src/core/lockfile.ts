import { linkSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";

const EMPTY_LOCK_MS = 1_000;

/**
 * Takes a lock file that holds a process id. When a different process holds the lock, `stale`
 * says if this process can take it over, from the holder's process id and the time of the lock.
 * Two processes can see the same stale lock at the same time. Thus the stale lock moves aside
 * first, and only the process that moved that same lock goes on.
 */
export function takeLockFile(
  lock: string,
  pid: number,
  stale: (holder: number, since: number) => boolean,
): boolean {
  if (create(lock, pid)) return true;
  let text: string;
  let since: number;
  try {
    text = readFileSync(lock, "utf8");
    since = statSync(lock).mtimeMs;
  } catch {
    return create(lock, pid);
  }
  // "wx" makes the file before it writes the id: a new empty lock has a holder that writes now.
  const holder = Number(text) || 0;
  if (holder <= 0 && Date.now() - since < EMPTY_LOCK_MS) return false;
  if (!stale(holder, since)) return false;
  const aside = `${lock}.${pid}.stale`;
  try {
    renameSync(lock, aside);
  } catch {
    return create(lock, pid);
  }
  let moved: string | null = null;
  try {
    moved = readFileSync(aside, "utf8");
  } catch {}
  if (moved !== text) {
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
