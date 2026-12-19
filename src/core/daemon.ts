import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { dirname, join } from "node:path";
import type { PaneSnapshot, StartOptions } from "../shared/types.ts";
import { takeLockFile } from "./lockfile.ts";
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
  /** The build stamp of the CLI. A daemon of an older build gives its panes to a new daemon. */
  build: number;
}

export type DaemonMessage =
  | OpenPane
  /**
   * The pane stopped. The pane CLI exits with the code. `quit` is true when the user ended mdb,
   * for example with ctrl+q, and not when the terminal went away.
   */
  | { type: "closed"; code: number; quit?: boolean }
  /** The daemon shows the pane. */
  | { type: "opened" }
  /**
   * The daemon quits, because a newer build takes over. Connect again: a CLI whose pane was not
   * open yet starts the new daemon, and the others wait for it.
   */
  | { type: "move" }
  /** The tabs of the pane changed. The pane CLI keeps the last snapshot, for a crash. */
  | { type: "snapshot"; snapshot: PaneSnapshot }
  | { type: "error"; message: string };

/**
 * The start options for a pane that comes back in a new daemon, and if the pane CLI must send its
 * stdin document again. The pane always comes back with the tabs of its snapshot. A pane that
 * waits for a stdin document (`waitToken`) keeps its token while no snapshot shows that the
 * document came: no snapshot yet, or a tab still waits (`waiting`). Thus the CLI that sends the
 * document finds the pane. `sent` is true when this pane CLI sent it already.
 */
export function restartStart(
  start: StartOptions,
  snapshot: PaneSnapshot | null,
  sent: boolean,
): { start: StartOptions; resend: boolean } {
  const hasStdin = Object.keys(snapshot?.stdin ?? {}).length > 0;
  const waits =
    start.waitToken !== null && !hasStdin && (!snapshot || snapshot.waiting !== undefined);
  const next = { ...start, ...(snapshot && { snapshot }), ...(!waits && { waitToken: null }) };
  return { start: next, resend: waits && sent };
}

/** The build of the mdb in `packageRoot`: the time of its main bundle, or 0 when it is missing. */
export function buildStamp(packageRoot: string): number {
  try {
    return statSync(join(packageRoot, "dist", "main", "main.js")).mtimeMs;
  } catch {
    return 0;
  }
}

/**
 * True when a daemon of build `own` gives its panes to the build of a CLI. Only a newer build
 * takes over. Thus two copies of mdb, for example a global one and a development one, do not
 * take the panes from each other again and again.
 */
export function takesOver(own: number, theirs: number): boolean {
  return theirs > own;
}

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

  /** Records a crash at `now`, and says if the CLI may start the daemon again: not at crash `max`. */
  allow(now = Date.now()): boolean {
    this.times = this.times.filter((at) => now - at < this.windowMs);
    if (this.times.length + 1 >= this.max) return false;
    this.times.push(now);
    return true;
  }
}

/** A start that takes longer than this does not block a new start. */
const START_LOCK_MS = 70_000;

/**
 * Lets only one CLI start the daemon: two daemons that start at the same time can both take the
 * socket. Gives a function that releases the lock, or null when a different CLI starts the daemon
 * now. Then wait for the socket.
 */
export function claimStart(path: string, pid = process.pid): (() => void) | null {
  const lock = `${path}.starting`;
  mkdirSync(dirname(lock), { recursive: true });
  const taken = takeLockFile(
    lock,
    pid,
    (holder, since) => !(holder > 0 && alive(holder) && Date.now() - since < START_LOCK_MS),
  );
  if (!taken) return null;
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
      let message: DaemonMessage;
      try {
        message = JSON.parse(line) as DaemonMessage;
      } catch {
        continue;
      }
      handle(message);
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
 * file with no daemon is left from a daemon that stopped, and is replaced. The file is removed
 * only after a listen fails, so that a daemon that starts at the same time keeps its socket.
 */
export async function listenDaemon(
  path: string,
  onConnection: (socket: Socket) => void,
): Promise<Server> {
  mkdirSync(dirname(path), { recursive: true });
  const listen = () => {
    const server = createServer((socket) => {
      socket.on("error", () => {});
      onConnection(socket);
    });
    return new Promise<Server>((done, fail) => {
      server.once("error", fail);
      server.listen(path, () => done(server));
    });
  };
  try {
    return await listen();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") throw error;
  }
  const running = await connectDaemon(path);
  if (running) {
    running.destroy();
    throw new Error(`an mdb daemon is already running on ${path}`);
  }
  rmSync(path, { force: true });
  return listen();
}
