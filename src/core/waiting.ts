import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isBoolean, isNumber, isObject, isString, orMissing, orNull } from "../shared/guards.ts";
import { instancesDir, paneFile, panePaths } from "./pane-paths.ts";
import { alive, readRecords, sweepRecords, writeRecord } from "./registry.ts";

/**
 * An mdb that waits for its pane before it starts, for example a new Rex pane that waits for its
 * real size. The CLI that opened the pane finds the record, and does not give up on the pane.
 */
export interface WaitingInfo {
  /** The `mdb` command in the pane. */
  pid: number;
  /** The pane (`waitingPaneId`). An older mdb does not write it. */
  paneId?: string;
  tab: string | null;
  token: string | null;
  since: number;
  /** A control socket that takes documents for the pane until it starts. */
  socket?: string;
  /** The pane is ready, and mdb starts in it now. The record stays until mdb registers. */
  ready?: boolean;
}

function isWaiting(value: unknown): value is WaitingInfo {
  return (
    isObject(value) &&
    isNumber(value.pid) &&
    orMissing(isString)(value.paneId) &&
    orNull(isString)(value.tab) &&
    orNull(isString)(value.token) &&
    isNumber(value.since) &&
    orMissing(isString)(value.socket) &&
    orMissing(isBoolean)(value.ready)
  );
}

// A new pane that the user can see gets its size in about half a second.
const LONG_WAIT_MS = 2_000;

/**
 * The pane of a waiting record. A record of an older mdb does not name its pane: the id of a pane
 * is the process id of the `mdb` command in it.
 */
export function waitingPaneId(info: Pick<WaitingInfo, "paneId" | "pid">): string {
  return info.paneId ?? String(info.pid);
}

/** Writes the waiting record of the `mdb` command `pid`, which waits for the pane `paneId`. */
export function markWaiting(
  {
    pid = process.pid,
    paneId = String(pid),
    tab,
    token,
    socket,
  }: { pid?: number; paneId?: string; tab: string | null; token: string | null; socket?: string },
  env: NodeJS.ProcessEnv = process.env,
): { withdraw(): void; ready(): void } {
  mkdirSync(instancesDir(env), { recursive: true });
  const file = panePaths(paneId, env).waiting;
  const info: WaitingInfo = {
    pid,
    paneId,
    tab,
    token,
    since: Date.now(),
    ...(socket && { socket }),
  };
  writeRecord(file, info);
  let withdrawn = false;
  return {
    withdraw: () => {
      withdrawn = true;
      rmSync(file, { force: true });
    },
    ready: () => {
      if (!withdrawn) writeRecord(file, { ...info, ready: true });
    },
  };
}

/**
 * The `mdb` commands that run and wait for their pane. It removes nothing: `sweepWaiting` removes
 * what stopped commands left.
 */
export function listWaiting(env: NodeJS.ProcessEnv = process.env): WaitingInfo[] {
  return readRecords(env, "waiting", isWaiting);
}

/** Removes the waiting records and the queue sockets of `mdb` commands that stopped. */
export function sweepWaiting(env: NodeJS.ProcessEnv = process.env): void {
  // An mdb that stopped before its pane started leaves its queue socket.
  sweepRecords(env, "waiting", isWaiting, (info) => {
    if (info?.socket) rmSync(info.socket, { force: true });
  });
  // A record can go before its socket, for example when a reader cannot read it. The name of a
  // queue socket gives the pane, which is the process id of its mdb, so the socket of a stopped
  // mdb goes too.
  const dir = instancesDir(env);
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {}
  for (const name of names) {
    const file = paneFile(name);
    if (file?.kind === "queue" && /^\d+$/.test(file.id) && !alive(Number(file.id)))
      rmSync(join(dir, name), { force: true });
  }
}

/** True while the pane waits for the terminal. A ready pane starts now, so time counts again. */
export function stillWaits(info: WaitingInfo): boolean {
  return !info.ready;
}

/** True when the mdb has waited long enough that the CLI should say so. */
export function longWait(info: WaitingInfo, now: number = Date.now()): boolean {
  return !info.ready && now - info.since > LONG_WAIT_MS;
}
