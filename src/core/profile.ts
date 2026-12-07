import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { alive } from "./registry.ts";

/** The name that pixel gives the app, from the package name. */
const APP_NAME = "jamesnewton-mdb";
const LOCK = "mdb.lock";
const MAX_FOLDERS = 32;

export interface Profile {
  /** The Electron user data folder. */
  dir: string;
  release(): void;
  /** Gives the folder to another process, for example the daemon that this CLI starts. */
  handOver(pid: number): void;
}

/** The user data folder that Electron uses for mdb when nobody chooses one. */
export function profileBase(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  const home = env.HOME ?? homedir();
  if (platform === "darwin") return join(home, "Library", "Application Support", APP_NAME);
  return join(env.XDG_CONFIG_HOME ?? join(home, ".config"), APP_NAME);
}

/**
 * Claims a user data folder that no running mdb uses: `base`, then `base-2`, and so on. Electron
 * processes that use one folder at the same time share one disk cache, and that can crash them.
 * A folder is in use while its lock names a running process. When all folders are in use, gives
 * a new temporary folder, which `release` removes.
 */
export function claimProfile(
  base: string,
  { pid = process.pid, max = MAX_FOLDERS }: { pid?: number; max?: number } = {},
): Profile {
  for (let i = 1; i <= max; i++) {
    const dir = i === 1 ? base : `${base}-${i}`;
    const lock = join(dir, LOCK);
    try {
      mkdirSync(dir, { recursive: true });
      if (!takeLock(lock, pid)) continue;
    } catch {
      continue;
    }
    return {
      dir,
      release: () => {
        if (holds(lock, pid)) rmSync(lock, { force: true });
      },
      handOver: (next) => writeFileSync(lock, String(next)),
    };
  }
  const dir = mkdtempSync(join(tmpdir(), "mdb-"));
  return { dir, release: () => rmSync(dir, { recursive: true, force: true }), handOver: () => {} };
}

/**
 * Releases the folder if `pid` holds it. The folder stays, because Chromium writes to it while it
 * quits. The next mdb that needs a folder uses it again.
 */
export function releaseProfile(dir: string, pid = process.pid): void {
  if (holds(join(dir, LOCK), pid)) rmSync(join(dir, LOCK), { force: true });
}

function holds(lock: string, pid: number): boolean {
  try {
    return readFileSync(lock, "utf8") === String(pid);
  } catch {
    return false;
  }
}

function takeLock(lock: string, pid: number): boolean {
  try {
    writeFileSync(lock, String(pid), { flag: "wx" });
    return true;
  } catch {}
  const holder = Number(readFileSync(lock, "utf8"));
  if (holder > 0 && alive(holder)) return false;
  // The holder stopped. Remove its lock and try once more, so that only one new mdb wins.
  rmSync(lock, { force: true });
  try {
    writeFileSync(lock, String(pid), { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}
