import {
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

/**
 * What the control socket understands. 2: folders (`path: null`) and stdin documents.
 * An mdb from before has no number.
 */
export const PROTOCOL = 2;

export interface InstanceInfo {
  pid: number;
  socket: string;
  tab: string | null;
  /**
   * The terminal device of the pane. With it, the CLI asks the terminal if the pane is still in
   * `tab`. An older mdb does not write it.
   */
  tty?: string;
  /** The wait token this mdb was started with, so the CLI that started it can find it. */
  token: string | null;
  protocol?: number;
  startedAt: number;
}

/** The folder where mdb keeps its state. */
export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.XDG_STATE_HOME;
  const base =
    configured && isAbsolute(configured)
      ? configured
      : join(env.HOME ?? homedir(), ".local", "state");
  return join(base, "mdb");
}

export function instancesDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDir(env), "instances");
}

/**
 * The control socket of a pane. `id` names the record and the socket. It is the process id when
 * the process shows one pane, and is different for each pane when one process shows many.
 */
export function instanceSocket(
  env: NodeJS.ProcessEnv = process.env,
  id = String(process.pid),
): string {
  return join(instancesDir(env), `${id}.sock`);
}

export function registerInstance(
  {
    tab,
    token,
    id = String(process.pid),
    tty,
  }: { tab: string | null; token: string | null; id?: string; tty?: string },
  env: NodeJS.ProcessEnv = process.env,
): InstanceInfo & { withdraw(): void } {
  const dir = instancesDir(env);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${id}.json`);
  const info: InstanceInfo = {
    pid: process.pid,
    socket: instanceSocket(env, id),
    tab,
    ...(tty && { tty }),
    token,
    protocol: PROTOCOL,
    startedAt: Date.now(),
  };
  writeRecord(file, info);
  return {
    ...info,
    withdraw() {
      rmSync(file, { force: true });
      rmSync(info.socket, { force: true });
    },
  };
}

/** True when a process with this id runs. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function listInstances(env: NodeJS.ProcessEnv = process.env): InstanceInfo[] {
  return readRecords<InstanceInfo>(env, ".json", (info) => {
    // A pane keeps its id when it moves to a new daemon. The new daemon can already listen on the
    // socket of the dead record: its socket is newer than the dead record.
    if (info?.socket) removeIfOlder(info.socket, info.startedAt);
  }).sort((a, b) => b.startedAt - a.startedAt);
}

/** Removes `file` if it is not newer than `time`. It moves aside first, as in `removeRecord`. */
function removeIfOlder(file: string, time: number): void {
  const aside = `${file}.${process.pid}.gone`;
  try {
    renameSync(file, aside);
  } catch {
    return;
  }
  try {
    if (statSync(aside).mtimeMs > time) linkSync(aside, file);
  } catch {}
  rmSync(aside, { force: true });
}

/** Writes a record in one step. A reader must never see a half-written record. */
export function writeRecord(file: string, record: unknown): void {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(record));
  renameSync(temporary, file);
}

/**
 * Removes the record in `file` that was read as `seen`, if the file still has that record. A
 * different process can write a new record with the same name after the read.
 */
export function removeRecord(file: string, seen: { pid: number } | null): boolean {
  const aside = `${file}.${process.pid}.gone`;
  try {
    renameSync(file, aside);
  } catch {
    return false;
  }
  let now: { pid?: unknown } | null = null;
  try {
    now = JSON.parse(readFileSync(aside, "utf8")) as { pid?: unknown };
  } catch {}
  // A record that the reader could not read can have been half written by a live process.
  const kept = seen ? now?.pid !== seen.pid : typeof now?.pid === "number" && alive(now.pid);
  if (kept) {
    try {
      linkSync(aside, file);
    } catch {}
    rmSync(aside, { force: true });
    return false;
  }
  rmSync(aside, { force: true });
  return true;
}

/**
 * The records in the instance folder whose names end in `suffix`. Removes the records of dead
 * processes and unreadable records, and gives each one to `removed` (null when unreadable).
 */
export function readRecords<T extends { pid: number }>(
  env: NodeJS.ProcessEnv,
  suffix: string,
  removed: (info: T | null) => void = () => {},
): T[] {
  const dir = instancesDir(env);
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(suffix));
  } catch {
    return [];
  }
  const found: T[] = [];
  for (const name of names) {
    const file = join(dir, name);
    let info: T | null = null;
    try {
      info = JSON.parse(readFileSync(file, "utf8")) as T;
    } catch {}
    if (info && typeof info.pid === "number" && alive(info.pid)) found.push(info);
    else if (removeRecord(file, info)) removed(info);
  }
  return found;
}
