import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, renameSync, statSync } from "node:fs";
import type { Socket } from "node:net";
import { dirname, join } from "node:path";
import {
  claimStart,
  connectDaemon,
  daemonSocket,
  onMessages,
  Restarts,
  restartStart,
  send,
} from "../core/daemon.ts";
import { claimProfile, profileBase } from "../core/profile.ts";
import { DAEMON_PROTOCOL, type OpenPane } from "../shared/daemon-messages.ts";
import type { PaneSnapshot } from "../shared/types.ts";
import { electronLaunch, linuxSandboxProblem } from "./electron.ts";
import type { PaneBackend } from "./pane-session.ts";
import { PACKAGE_ROOT, pixelDir } from "./paths.ts";
import { fail } from "./report.ts";

// The first start of a new Electron can take long: macOS checks the app first.
const DAEMON_START_MS = 60_000;
// How long a CLI waits for the daemon of a different CLI, before it starts a daemon again.
const TAKEOVER_MS = 10_000;

const LOG_MAX_BYTES = 1024 * 1024;

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * Opens the daemon log in `dir`, to add to it. A log of more than `max` bytes becomes
 * `daemon.log.1` first, in place of the one from before. Thus the logs do not grow without limit.
 */
export function openDaemonLog(dir: string, max = LOG_MAX_BYTES): number {
  mkdirSync(dir, { recursive: true });
  const log = join(dir, "daemon.log");
  try {
    if (statSync(log).size > max) renameSync(log, `${log}.1`);
  } catch {}
  return openSync(log, "a");
}

/** A pane that the daemon shows. */
export interface RunningPane {
  /** True when the pane stopped. */
  stopped(): boolean;
  /** The exit code of the pane. */
  exited: Promise<number>;
  stop(): void;
  /** True when the user ended mdb. False when the terminal or the daemon went away. */
  byUser(): boolean;
  /** When the daemon showed the pane, or null before. */
  openedAt(): number | null;
}

/**
 * Starts a daemon on the socket. `running` is false when it could not start, or stopped. `gaveWay`
 * is true when it stopped with no error: a different daemon has the socket, or a CLI of a newer
 * build told it to move.
 */
export type StartDaemon = (path: string) => { running(): boolean; gaveWay?(): boolean };

export interface DaemonClientOptions {
  /** The daemon socket. */
  path?: string;
  start?: StartDaemon;
  /** Gets each new snapshot of the pane. */
  onSnapshot?: (snapshot: PaneSnapshot) => void;
  /** How long to wait for the daemon of a different CLI, after the daemon of this CLI gave way. */
  takeoverMs?: number;
}

/**
 * Shows mdb in this pane through the daemon, and starts the daemon if none runs. Gives the exit
 * code when the pane cannot open. If the daemon stops, starts it again and shows the last
 * snapshot of the pane, at most 3 times in 60 seconds.
 */
export async function openInDaemon(
  pane: Omit<OpenPane, "type" | "protocol">,
  stdin: { sent(): boolean; resend(): void } = { sent: () => false, resend: () => {} },
  {
    path = daemonSocket(),
    start = startDaemon,
    onSnapshot,
    takeoverMs = TAKEOVER_MS,
  }: DaemonClientOptions = {},
): Promise<number | RunningPane> {
  // The last daemon that this CLI started, until a daemon shows the pane.
  let own: ReturnType<StartDaemon> | null = null;
  const connect = () => connectOrStart(path, (to) => (own = start(to)), takeoverMs);
  /**
   * Connects again after a daemon dropped the pane before it showed it. If the daemon of this CLI
   * gave way, a CLI of a newer build starts its own daemon: wait for that daemon first, so that
   * this CLI does not start a daemon of an older build again.
   */
  const connectAgain = async () => {
    const gaveWay = own?.gaveWay?.() === true;
    own = null;
    return (gaveWay && (await waitForDaemon(path, takeoverMs))) || (await connect());
  };
  const first = await connect();
  if (!first)
    return fail(
      `mdb: the mdb daemon did not start. Its log is ${join(dirname(path), "daemon.log")}`,
    );
  const restarts = new Restarts(3, 60_000);
  // A daemon that dies can take a connection for a moment. That is not a new crash.
  const early = new Restarts(10, 60_000);
  const moves = new Restarts(5, 60_000);
  let snapshot: PaneSnapshot | null = null;
  let finished = false;
  let stopping = false;
  let byUser = false;
  // The daemon of this connection showed the pane. Then a move comes from a different CLI.
  let opened = false;
  let openedAt: number | null = null;
  let current = first;
  const exited = new Promise<number>((done) => {
    const finish = (code: number) => {
      finished = true;
      done(code);
    };
    const attach = (socket: Socket) => {
      current = socket;
      let moved = false;
      // A move that answers this open-pane comes from this CLI: it starts the new daemon.
      opened = false;
      openedAt = null;
      onMessages(socket, (message) => {
        if (message.type === "closed") {
          byUser = message.quit === true;
          finish(message.code);
        } else if (message.type === "error") finish(fail(`mdb: ${message.message}`));
        else if (message.type === "snapshot") {
          snapshot = message.snapshot;
          onSnapshot?.(snapshot);
        } else if (message.type === "opened") {
          own = null;
          opened = true;
          openedAt = Date.now();
        } else if (message.type === "move") moved = true;
      });
      socket.on("close", async () => {
        if (finished) return;
        if (stopping) return finish(1);
        let next: Socket | null;
        if (moved) {
          if (!moves.allow()) return finish(fail("mdb: the mdb daemon moved 5 times in 60s"));
          // The daemon of an older build quits. The CLI that asked for the upgrade starts the new
          // daemon. The others wait for it, so that they do not start a daemon of an older build.
          await sleep(100);
          next = (opened && (await waitForDaemon(path, DAEMON_START_MS))) || (await connectAgain());
        } else if (!opened) {
          if (!early.allow())
            return finish(
              fail("mdb: the mdb daemon stopped 10 times in 60s before it showed the pane"),
            );
          await sleep(100);
          next = await connectAgain();
        } else {
          if (!restarts.allow()) return finish(fail("mdb: the mdb daemon stopped 3 times in 60s"));
          // A daemon that was killed goes away in a moment: do not connect to it again.
          await sleep(100);
          next = await connect();
        }
        if (!next) return finish(fail("mdb: the mdb daemon stopped, and did not start again"));
        // The CLI stopped the pane while it waited for the daemon.
        if (stopping || finished) {
          next.destroy();
          return finish(1);
        }
        attach(next);
        const restart = restartStart(pane.start, snapshot, stdin.sent());
        send(next, { type: "open-pane", protocol: DAEMON_PROTOCOL, ...pane, start: restart.start });
        if (restart.resend) stdin.resend();
      });
    };
    attach(first);
  });
  send(first, { type: "open-pane", protocol: DAEMON_PROTOCOL, ...pane });
  return {
    stopped: () => finished,
    byUser: () => byUser,
    openedAt: () => openedAt,
    exited,
    stop: () => {
      stopping = true;
      current.destroy();
    },
  };
}

/** The pane of an `mdb` command, without the start options: the session makes those. */
export type PaneSettings = Omit<OpenPane, "type" | "protocol" | "start">;

/**
 * The backend that shows the pane in the daemon. `settings` gives the pane when the session opens
 * it, or null when the command has no terminal to show mdb in.
 */
export function daemonBackend(
  settings: () => PaneSettings | null,
  options: Omit<DaemonClientOptions, "onSnapshot"> = {},
): PaneBackend {
  return {
    snapshots: true,
    async open(start, events) {
      const pane = settings();
      if (!pane) return fail("mdb: no terminal to show mdb in");
      const running = await openInDaemon(
        { ...pane, start },
        { sent: events.stdinSent, resend: events.resendStdin },
        { ...options, onSnapshot: events.snapshot },
      );
      if (typeof running === "number") return running;
      return {
        stopped: running.stopped,
        stop: running.stop,
        openedAt: running.openedAt,
        exited: running.exited.then((code) => ({ code, byUser: running.byUser() })),
      };
    },
  };
}

/** Connects to the daemon when it answers, within `ms`. */
async function waitForDaemon(path: string, ms: number): Promise<Socket | null> {
  const deadline = Date.now() + ms;
  let socket = await connectDaemon(path);
  while (!socket && Date.now() < deadline) {
    await sleep(100);
    socket = await connectDaemon(path);
  }
  return socket;
}

/** Connects to the daemon. Only one CLI starts it; the others wait for its socket. */
async function connectOrStart(
  path: string,
  start: StartDaemon,
  takeoverMs: number,
): Promise<Socket | null> {
  let socket = await connectDaemon(path);
  const deadline = Date.now() + DAEMON_START_MS;
  while (!socket && Date.now() < deadline) {
    const release = claimStart(path);
    if (release) {
      // A daemon can have started after the first connect.
      socket = await connectDaemon(path);
      if (!socket) {
        const started = start(path);
        // A daemon that stopped does not answer any more: try no longer.
        while (!socket && started.running() && Date.now() < deadline) {
          await sleep(100);
          socket = await connectDaemon(path);
        }
        // A daemon that lost the start to a different daemon stops: connect to the winner.
        if (!socket && !started.running()) {
          socket = await connectDaemon(path);
          release();
          if (socket || !started.gaveWay?.()) return socket;
          // A CLI of a newer build told the daemon to move before this CLI connected. That CLI
          // starts its own daemon now, which is not there yet. Without the lock, it can start.
          const left = deadline - Date.now();
          socket = await waitForDaemon(path, Math.min(takeoverMs, left));
          continue;
        }
      }
      release();
    } else {
      await sleep(100);
      socket = await connectDaemon(path);
    }
  }
  return socket;
}

/**
 * Starts the daemon in the background. It holds its own user data folder. The pixel command needs
 * a terminal, and the daemon has none. Thus this starts pixel's Electron with pixel's bootstrap,
 * as the pixel command does.
 */
function startDaemon(path: string): ReturnType<StartDaemon> {
  const profile = claimProfile(profileBase());
  // The daemon serves many panes: the settings of this pane go in its open-pane message.
  const env = { ...process.env };
  for (const name of [
    "ELECTRON_RUN_AS_NODE",
    "PIXEL_TTY",
    "PIXEL_PANE",
    "PIXEL_FPS",
    "TERMINAL_BROWSER_FRAMES",
    "TERMINAL_BROWSER_PRESENT",
  ])
    delete env[name];
  const pixel = pixelDir();
  const { binary: electron, chromiumArgs } = electronLaunch(pixel);
  if (!existsSync(electron)) {
    profile.release();
    process.stderr.write(`mdb: Electron is missing (${electron}). Install mdb again.\n`);
    return { running: () => false };
  }
  const sandbox = linuxSandboxProblem(pixel, electron);
  if (sandbox) {
    profile.release();
    process.stderr.write(`mdb: ${sandbox}\n`);
    return { running: () => false };
  }
  const log = openDaemonLog(dirname(path));
  const child = spawn(
    electron,
    [
      join(pixel, "dist", "bootstrap.js"),
      join(PACKAGE_ROOT, "dist", "main", "main.js"),
      ...chromiumArgs,
      JSON.stringify({ daemon: path }),
      `--user-data-dir=${profile.dir}`,
    ],
    { detached: true, stdio: ["ignore", log, log], env, cwd: PACKAGE_ROOT },
  );
  // The daemon has its own copy. This CLI runs as long as its pane, and must not keep an old log.
  closeSync(log);
  let failed = false;
  child.on("error", (error) => {
    failed = true;
    profile.release();
    process.stderr.write(`mdb: the mdb daemon did not start: ${error.message}\n`);
  });
  if (child.pid) profile.handOver(child.pid);
  else profile.release();
  child.unref();
  return {
    running: () => !failed && child.exitCode === null && child.signalCode === null,
    gaveWay: () => !failed && child.exitCode === 0,
  };
}
