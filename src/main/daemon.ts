import type { Server, Socket } from "node:net";
import { listenDaemon, onMessages, send, takesOver } from "../core/daemon.ts";
import { DAEMON_PROTOCOL, type DaemonMessage, type OpenPane } from "../shared/daemon-messages.ts";
import { isObject } from "../shared/guards.ts";
import type { PaneSnapshot, StartOptions } from "../shared/types.ts";

/** The daemon quits when it has had no pane for this time. */
const IDLE_MS = 15_000;
const QUIT_AFTER_SIGNAL_MS = 250;
const LAST_SNAPSHOT_MS = 500;
/** How often the daemon asks each page for its snapshot. */
const SNAPSHOT_MS = 1_000;

/** The timers of the daemon. Each gives a function that stops the timer. */
export interface Timers {
  after(ms: number, run: () => void): () => void;
  every(ms: number, run: () => void): () => void;
}

/** What the daemon gives to `openPane` for a pane: the `PaneOptions` of `src/main/pane.tsx`. */
export interface PaneConfig<P> {
  tty: string;
  cwd: string;
  env: Record<string, string>;
  fps: number | null;
  /** The page can take a document from outside. */
  ready(pane: P): void;
  /** The root of the pane stopped. `byUser` is true when the user ended mdb. */
  exit(code: number, byUser: boolean): void;
}

/**
 * What the daemon uses of Electron, of pixel, and of the process. `P` is the pane that `openPane`
 * gives. A unit test gives its own host, and thus runs the daemon with no Electron.
 */
export interface DaemonHost<P extends { stop(): void }> {
  /** The build stamp of this daemon. */
  build: number;
  timers: Timers;
  openPane(start: StartOptions, config: PaneConfig<P>): P;
  /** Lets an `mdb` command find the pane. Returns a function that withdraws the pane. */
  publishPane(pane: P, start: StartOptions, id: string): () => void;
  /** The snapshot of the page of the pane. Null when the page has none. */
  snapshot(pane: P): Promise<PaneSnapshot | null>;
  /** Calls `run` when a signal stops the process. */
  onStopSignal(run: () => void): void;
  /** Ends the process. */
  exit(): void;
}

/**
 * - `starting`: the pane CLI got `opened`, but the page cannot take a document yet.
 * - `ready`: the pane is in the registry, and the daemon asks its page for snapshots.
 * - `moving`: a newer daemon takes the pane. The pane CLI gets `move`, not `closed`.
 * - `closed`: `dispose` ran. The daemon holds nothing for the pane.
 */
type PaneState = "starting" | "ready" | "moving" | "closed";

/** One pane of the daemon: the connection of its pane CLI, and what the daemon holds for it. */
class DaemonPane<P extends { stop(): void }> {
  private state: PaneState = "starting";
  private shown: P | null = null;
  private withdraw: (() => void) | null = null;
  private stopSnapshots: (() => void) | null = null;
  private lastSnapshot = "";

  constructor(
    private readonly host: DaemonHost<P>,
    private readonly socket: Socket,
    private readonly message: OpenPane,
    private readonly id: string,
    private readonly disposed: () => void,
  ) {}

  open(): void {
    const { start, tty, cwd, env, fps } = this.message;
    try {
      this.shown = this.host.openPane(start, {
        tty,
        cwd,
        env,
        fps,
        ready: (pane) => this.ready(pane),
        exit: (code, byUser) => this.exited(code, byUser),
      });
    } catch (error) {
      this.dispose({
        type: "error",
        message: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    // The pane CLI stopped, for example because the user closed the pane.
    this.socket.on("close", () => this.stop());
    if (this.state !== "closed") send(this.socket, { type: "opened" });
  }

  /** Gives the pane to a newer daemon: the pane CLI connects again with the last snapshot. */
  move(): void {
    if (this.state === "moving" || this.state === "closed") return;
    this.state = "moving";
    // The snapshots come once a second. Send the last changes before the pane stops.
    const timeout = new Promise<null>((done) =>
      this.host.timers.after(LAST_SNAPSHOT_MS, () => done(null)),
    );
    const last = this.shown ? this.host.snapshot(this.shown) : null;
    void Promise.race([last, timeout]).then((snapshot) => {
      if (snapshot && this.state !== "closed") send(this.socket, { type: "snapshot", snapshot });
      this.stop();
    });
  }

  private ready(pane: P): void {
    // The page tells that it is ready each time it loads.
    if (this.state !== "starting") return;
    this.state = "ready";
    this.withdraw = this.host.publishPane(pane, this.message.start, this.id);
    this.stopSnapshots = this.host.timers.every(SNAPSHOT_MS, () => {
      void this.host.snapshot(pane).then((snapshot) => {
        const json = snapshot && JSON.stringify(snapshot);
        if (!json || json === this.lastSnapshot || this.state === "closed") return;
        this.lastSnapshot = json;
        send(this.socket, { type: "snapshot", snapshot: snapshot! });
      });
    });
  }

  /** Stops the root of the pane. pixel then tells that the pane exited, and that disposes it. */
  private stop(): void {
    if (this.state === "closed") return;
    const moving = this.state === "moving";
    try {
      this.shown?.stop();
    } catch (error) {
      const why = moving ? " for the move" : "";
      process.stderr.write(`mdb: could not stop a pane${why}: ${String(error)}\n`);
      this.dispose(moving ? { type: "move" } : { type: "closed", code: 1 });
    }
  }

  private exited(code: number, byUser: boolean): void {
    this.dispose(
      this.state === "moving"
        ? { type: "move" }
        : { type: "closed", code, ...(byUser && { quit: true }) },
    );
  }

  /** Ends the pane. All the cleanup of a pane is here, and runs one time. */
  private dispose(reply: DaemonMessage): void {
    if (this.state === "closed") return;
    this.state = "closed";
    this.stopSnapshots?.();
    // Before the answer: after "move", the pane CLI opens the pane in the new daemon, with the
    // same files in the registry.
    this.withdraw?.();
    send(this.socket, reply);
    this.socket.end();
    this.disposed();
  }
}

/**
 * One process for all the mdb panes of the user. Each pane CLI connects, sends `open-pane`, and
 * stays connected while its pane is open.
 */
export class Daemon<P extends { stop(): void }> {
  private readonly panes = new Set<DaemonPane<P>>();
  /** The number of the last pane that got its id from the daemon. */
  private lastId = 0;
  private server: Server | null = null;
  /** True after a newer build took over: the daemon takes no new panes, and quits. */
  private leaving = false;
  private stopIdle: (() => void) | null = null;

  constructor(private readonly host: DaemonHost<P>) {}

  async listen(path: string): Promise<void> {
    // pixel stops every root on SIGTERM and SIGHUP, and each pane CLI gets "closed". Quit soon
    // after, when those messages went out, so that the pane CLIs do not take it for a crash.
    this.host.onStopSignal(() => this.host.timers.after(QUIT_AFTER_SIGNAL_MS, () => this.quit()));
    try {
      this.server = await listenDaemon(path, (socket) => this.connected(socket));
    } catch (error) {
      // Another daemon started first. The pane CLIs connect to it.
      process.stderr.write(`mdb: ${error instanceof Error ? error.message : String(error)}\n`);
      this.quit();
      return;
    }
    this.waitIdle();
  }

  quit(): void {
    this.server?.close();
    this.host.exit();
  }

  private connected(socket: Socket): void {
    const stop = onMessages(
      socket,
      (message) => {
        if (message.type !== "open-pane") return;
        stop();
        const newer = takesOver(this.host.build, message.build);
        if (this.leaving || newer) {
          send(socket, { type: "move" });
          socket.end();
          if (newer) this.handOver();
          return;
        }
        // A pane CLI of an older build can connect after an upgrade.
        if (message.protocol > DAEMON_PROTOCOL) {
          send(socket, {
            type: "error",
            message: `the mdb daemon speaks protocol ${DAEMON_PROTOCOL}, not ${message.protocol}`,
          });
          socket.end();
          return;
        }
        this.open(socket, message);
      },
      // The CLI of an open-pane waits for an answer. A message of a kind that the daemon does
      // not know gets none.
      (value) => {
        if (!isObject(value) || value.type !== "open-pane") return;
        send(socket, {
          type: "error",
          message: "the mdb daemon cannot read the open-pane message",
        });
        socket.end();
      },
    );
  }

  private open(socket: Socket, message: OpenPane): void {
    this.stopIdle?.();
    const id = message.start.paneId ?? `${process.pid}-${++this.lastId}`;
    const pane: DaemonPane<P> = new DaemonPane(this.host, socket, message, id, () => {
      this.panes.delete(pane);
      if (this.panes.size > 0) return;
      if (this.leaving) this.quit();
      else this.waitIdle();
    });
    this.panes.add(pane);
    pane.open();
  }

  /** Gives all panes to a newer daemon: each pane CLI connects again with its snapshot. */
  private handOver(): void {
    if (this.leaving) return;
    this.leaving = true;
    this.server?.close();
    for (const pane of this.panes) pane.move();
    if (this.panes.size === 0) this.quit();
  }

  private waitIdle(): void {
    this.stopIdle?.();
    this.stopIdle = this.host.timers.after(IDLE_MS, () => this.panes.size === 0 && this.quit());
  }
}
