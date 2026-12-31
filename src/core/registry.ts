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
import { join } from "node:path";
import { isNumber, isObject, isString, orMissing, orNull } from "../shared/guards.ts";
import { instancesDir, type PaneFile, paneFile, panePaths } from "./pane-paths.ts";

/**
 * What the control socket understands. 2: folders (`path: null`) and stdin documents.
 * An mdb from before has no number.
 */
export const PROTOCOL = 2;

export interface InstanceInfo {
  /** The process that shows the pane: the daemon, or the Electron of the pane. */
  pid: number;
  /** The pane (`paneIdOf`). An older mdb does not write it. */
  paneId?: string;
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

function isInstance(value: unknown): value is InstanceInfo {
  return (
    isObject(value) &&
    isNumber(value.pid) &&
    orMissing(isString)(value.paneId) &&
    isString(value.socket) &&
    orNull(isString)(value.tab) &&
    orMissing(isString)(value.tty) &&
    orNull(isString)(value.token) &&
    orMissing(isNumber)(value.protocol) &&
    isNumber(value.startedAt)
  );
}

/**
 * The pane of a record. A record of an older mdb does not name its pane: then the name of its
 * control socket gives the pane. Null when the socket has a different name.
 */
export function paneIdOf(info: Pick<InstanceInfo, "paneId" | "socket">): string | null {
  if (info.paneId !== undefined) return info.paneId;
  const file = paneFile(info.socket);
  return file?.kind === "socket" ? file.id : null;
}

/**
 * Writes the record of the pane `id`. The id is the process id when the process shows one pane,
 * and is different for each pane when one process shows many.
 */
export function registerInstance(
  {
    tab,
    token,
    id = String(process.pid),
    tty,
  }: { tab: string | null; token: string | null; id?: string; tty?: string },
  env: NodeJS.ProcessEnv = process.env,
): InstanceInfo & { withdraw(): void } {
  mkdirSync(instancesDir(env), { recursive: true });
  const { record: file, socket } = panePaths(id, env);
  const info: InstanceInfo = {
    pid: process.pid,
    paneId: id,
    socket,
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

/**
 * The panes that a running process shows, newest first. It removes nothing: many `mdb` commands
 * list the panes many times each second. `sweepInstances` removes what stopped processes left.
 */
export function listInstances(env: NodeJS.ProcessEnv = process.env): InstanceInfo[] {
  return readRecords(env, "record", isInstance).sort((a, b) => b.startedAt - a.startedAt);
}

/** Removes the records of panes whose process stopped, and their control sockets. */
export function sweepInstances(env: NodeJS.ProcessEnv = process.env): void {
  sweepRecords(env, "record", isInstance, (info) => {
    // A pane keeps its id when it moves to a new daemon. The new daemon can already listen on the
    // socket of the dead record: its socket is newer than the dead record.
    if (info?.socket) removeIfOlder(info.socket, info.startedAt);
  });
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
  let pid: unknown;
  try {
    const now: unknown = JSON.parse(readFileSync(aside, "utf8"));
    if (isObject(now)) pid = now.pid;
  } catch {}
  // A record that the reader could not read can have been half written by a live process.
  const kept = seen ? pid !== seen.pid : isNumber(pid) && alive(pid);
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
 * The files of one kind in the instance folder, each with its record. The record is null when the
 * file is unreadable, or when `valid` does not take it.
 */
function recordFiles<T>(
  env: NodeJS.ProcessEnv,
  kind: PaneFile,
  valid: (value: unknown) => value is T,
): { file: string; info: T | null }[] {
  const dir = instancesDir(env);
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => paneFile(name)?.kind === kind);
  } catch {
    return [];
  }
  return names.map((name) => {
    const file = join(dir, name);
    let info: T | null = null;
    try {
      const value: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (valid(value)) info = value;
    } catch {}
    return { file, info };
  });
}

const runs = (info: { pid: number } | null): boolean => info !== null && alive(info.pid);

/** The records of one kind that `valid` takes, and whose process runs. It removes nothing. */
export function readRecords<T extends { pid: number }>(
  env: NodeJS.ProcessEnv,
  kind: PaneFile,
  valid: (value: unknown) => value is T,
): T[] {
  return recordFiles(env, kind, valid).flatMap(({ info }) => (info && runs(info) ? [info] : []));
}

/**
 * Removes the records of one kind whose process stopped, and the unreadable records, and gives
 * each one to `removed` (null when unreadable). A record that `valid` does not take is unreadable.
 */
export function sweepRecords<T extends { pid: number }>(
  env: NodeJS.ProcessEnv,
  kind: PaneFile,
  valid: (value: unknown) => value is T,
  removed: (info: T | null) => void = () => {},
): void {
  for (const { file, info } of recordFiles(env, kind, valid)) {
    if (!runs(info) && removeRecord(file, info)) removed(info);
  }
}
