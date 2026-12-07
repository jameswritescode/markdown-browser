import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { dirname, join } from "node:path";
import type { PaneSnapshot, StartOptions } from "../shared/types.ts";
import { alive, instancesDir } from "./registry.ts";

/** The version of the messages between the pane CLI and the daemon. */
export const DAEMON_PROTOCOL = 1;

/** The pane CLI asks the daemon to show mdb in its terminal. */
export interface OpenPane {
  type: "open-pane";
  protocol: number;
  /** The terminal device of the pane. pixel reads keys from it and draws to it. */
  tty: string;
  cwd: string;
  /** The environment of the pane CLI. pixel finds the terminal and the render options in it. */
  env: Record<string, string>;
  start: StartOptions;
  fps: number | null;
}

export type DaemonMessage =
  | OpenPane
  /** The pane stopped, for example after ctrl+q. The pane CLI exits with the code. */
  | { type: "closed"; code: number }
  /** The tabs of the pane changed. The pane CLI keeps the last snapshot, for a crash. */
  | { type: "snapshot"; snapshot: PaneSnapshot }
  | { type: "error"; message: string };

export function daemonSocket(env: NodeJS.ProcessEnv = process.env): string {
  return join(dirname(instancesDir(env)), "daemon.sock");
}

/** Counts daemon crashes, so that a pane CLI stops when the daemon crashes again and again. */
export class Restarts {
  private times: number[] = [];

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** Records a crash at `now`, and says if the CLI may start the daemon again. */
  allow(now = Date.now()): boolean {
    this.times = this.times.filter((at) => now - at < this.windowMs);
    if (this.times.length >= this.max) return false;
    this.times.push(now);
    return true;
  }
}

/** A start that takes longer than this does not block a new start. */
const START_LOCK_MS = 20_000;

/**
 * Lets only one CLI start the daemon: two daemons that start at the same time can both take the
 * socket. Gives a function that releases the lock, or null when a different CLI starts the daemon
 * now. Then wait for the socket.
 */
export function claimStart(path: string, pid = process.pid): (() => void) | null {
  const lock = `${path}.starting`;
  mkdirSync(dirname(lock), { recursive: true });
  const take = () => {
    try {
      writeFileSync(lock, String(pid), { flag: "wx" });
      return true;
    } catch {
      return false;
    }
  };
  if (!take()) {
    let holder = 0;
    let since = 0;
    try {
      holder = Number(readFileSync(lock, "utf8"));
      since = statSync(lock).mtimeMs;
    } catch {}
    if (holder > 0 && alive(holder) && Date.now() - since < START_LOCK_MS) return null;
    rmSync(lock, { force: true });
    if (!take()) return null;
  }
  return () => {
    try {
      if (readFileSync(lock, "utf8") === String(pid)) rmSync(lock, { force: true });
    } catch {}
  };
}

export function send(socket: Socket, message: DaemonMessage): void {
  if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`);
}

/** Calls `handle` for each message on the socket. Returns a function that stops. */
export function onMessages(socket: Socket, handle: (message: DaemonMessage) => void): () => void {
  let buffer = "";
  const read = (chunk: Buffer | string) => {
    buffer += chunk.toString();
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      try {
        handle(JSON.parse(line) as DaemonMessage);
      } catch {}
    }
  };
  socket.on("data", read);
  return () => socket.off("data", read);
}

/** Connects to the daemon. Null when no daemon listens on the socket. */
export function connectDaemon(path: string): Promise<Socket | null> {
  return new Promise((done) => {
    const socket = createConnection(path);
    socket.once("connect", () => {
      socket.removeAllListeners("error");
      socket.on("error", () => {});
      done(socket);
    });
    socket.once("error", () => done(null));
  });
}

/**
 * Listens on the daemon socket. Fails with "already running" when a daemon answers on it. A socket
 * file with no daemon is left from a daemon that stopped, and is replaced.
 */
export async function listenDaemon(
  path: string,
  onConnection: (socket: Socket) => void,
): Promise<Server> {
  const running = await connectDaemon(path);
  if (running) {
    running.destroy();
    throw new Error(`an mdb daemon is already running on ${path}`);
  }
  mkdirSync(dirname(path), { recursive: true });
  rmSync(path, { force: true });
  const server = createServer((socket) => {
    socket.on("error", () => {});
    onConnection(socket);
  });
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(path, () => done(server));
  });
}
