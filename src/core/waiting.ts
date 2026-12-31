import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isBoolean, isNumber, isObject, isString, orMissing, orNull } from "../shared/guards.ts";
import { alive, instancesDir, readRecords, writeRecord } from "./registry.ts";

/**
 * An mdb that waits for its pane before it starts, for example a new Rex pane that waits for its
 * real size. The CLI that opened the pane finds the record, and does not give up on the pane.
 */
export interface WaitingInfo {
  pid: number;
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
    orNull(isString)(value.tab) &&
    orNull(isString)(value.token) &&
    isNumber(value.since) &&
    orMissing(isString)(value.socket) &&
    orMissing(isBoolean)(value.ready)
  );
}

// Not ".json": an older mdb lists every ".json" file as an instance.
const WAITING = ".waiting";
// A new pane that the user can see gets its size in about half a second.
const LONG_WAIT_MS = 2_000;

export function markWaiting(
  { tab, token, socket }: { tab: string | null; token: string | null; socket?: string },
  env: NodeJS.ProcessEnv = process.env,
): { withdraw(): void; ready(): void } {
  const dir = instancesDir(env);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${process.pid}${WAITING}`);
  const info: WaitingInfo = {
    pid: process.pid,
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

const QUEUE_SOCKET = /^(\d+)\.queue\.sock$/;

export function listWaiting(env: NodeJS.ProcessEnv = process.env): WaitingInfo[] {
  // An mdb that stopped before its pane started leaves its queue socket.
  const found = readRecords(env, WAITING, isWaiting, (info) => {
    if (info?.socket) rmSync(info.socket, { force: true });
  });
  // A record can go before its socket, for example when a reader cannot read it. The name of a
  // queue socket gives the process id, so the socket of a stopped mdb goes too.
  const dir = instancesDir(env);
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {}
  for (const name of names) {
    const pid = QUEUE_SOCKET.exec(name)?.[1];
    if (pid && !alive(Number(pid))) rmSync(join(dir, name), { force: true });
  }
  return found;
}

/** True while the pane waits for the terminal. A ready pane starts now, so time counts again. */
export function stillWaits(info: WaitingInfo): boolean {
  return !info.ready;
}

/** True when the mdb has waited long enough that the CLI should say so. */
export function longWait(info: WaitingInfo, now: number = Date.now()): boolean {
  return !info.ready && now - info.since > LONG_WAIT_MS;
}
