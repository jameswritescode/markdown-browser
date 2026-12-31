import type { Server, Socket } from "node:net";
import { app, type WebContents } from "@zenbu-labs/pixel/electron";
import { join } from "node:path";
import { buildStamp, listenDaemon, onMessages, send, takesOver } from "../core/daemon.ts";
import { releaseProfile } from "../core/profile.ts";
import { DAEMON_PROTOCOL, type DaemonMessage, type OpenPane } from "../shared/daemon-messages.ts";
import { isObject } from "../shared/guards.ts";
import { isStdinKey } from "../shared/stdin-key.ts";
import type { PaneSnapshot } from "../shared/types.ts";
import { stdinDocs } from "./ipc.ts";
import { openPane } from "./pane.tsx";
import { publishPane } from "./publish.ts";
import { remote } from "./remote.ts";

/** The daemon quits when it has had no pane for this time. */
const IDLE_MS = 15_000;
const QUIT_AFTER_SIGNAL_MS = 250;
const LAST_SNAPSHOT_MS = 500;
/** How often the daemon asks each page for its snapshot. */
const SNAPSHOT_MS = 1_000;
/** This file is dist/main/main.js. */
const BUILD = buildStamp(join(__dirname, "..", ".."));

/**
 * One Electron process for all the mdb panes of the user. Each pane CLI connects, sends
 * `open-pane`, and stays connected while its pane is open.
 */
export async function runDaemon(path: string): Promise<void> {
  app.dock?.hide();
  // Without a listener, Electron quits when the last window closes: here, when the last pane does.
  app.on("window-all-closed", () => {});

  let panes = 0;
  let count = 0;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let server: Server | null = null;
  /** True after a newer build took over: the daemon takes no new panes, and quits. */
  let leaving = false;
  const movers = new Set<() => void>();

  const quit = () => {
    server?.close();
    releaseProfile(app.getPath("userData"));
    app.exit(0);
  };
  /** Gives all panes to a newer daemon: each pane CLI connects again with its snapshot. */
  const handOver = () => {
    if (leaving) return;
    leaving = true;
    server?.close();
    for (const move of movers) move();
    if (panes === 0) quit();
  };
  // pixel stops every root on SIGTERM and SIGHUP, and each pane CLI gets "closed". Quit soon
  // after, when those messages went out, so that the pane CLIs do not take it for a crash.
  for (const signal of ["SIGTERM", "SIGHUP"] as const)
    process.on(signal, () => setTimeout(quit, QUIT_AFTER_SIGNAL_MS));
  const waitIdle = () => {
    clearTimeout(idle);
    idle = setTimeout(() => panes === 0 && quit(), IDLE_MS);
  };

  const open = (socket: Socket, message: OpenPane) => {
    panes++;
    clearTimeout(idle);
    const id = message.start.paneId ?? `${process.pid}-${++count}`;
    let withdraw: (() => void) | null = null;
    let snapshots: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    let moving = false;
    let move = () => {};
    const end = (reply: DaemonMessage) => {
      if (closed) return;
      closed = true;
      clearInterval(snapshots);
      movers.delete(move);
      withdraw?.();
      send(socket, reply);
      socket.end();
      if (--panes === 0) {
        if (leaving) quit();
        else waitIdle();
      }
    };
    try {
      const pane = openPane(message.start, {
        tty: message.tty,
        cwd: message.cwd,
        env: message.env,
        fps: message.fps,
        ready(ready) {
          withdraw ??= publishPane(ready, message.start, id);
          if (snapshots) return;
          let last = "";
          snapshots = setInterval(() => {
            void snapshotOf(ready.contents()).then((snapshot) => {
              const json = snapshot && JSON.stringify(snapshot);
              if (!json || json === last || closed) return;
              last = json;
              send(socket, { type: "snapshot", snapshot: snapshot! });
            });
          }, SNAPSHOT_MS);
        },
        exit: (code, quit) =>
          end(moving ? { type: "move" } : { type: "closed", code, ...(quit && { quit }) }),
      });
      // The pane CLI stopped, for example because the user closed the pane.
      socket.on("close", () => !closed && pane.stop());
      // The pane CLI gets "move", not "closed", and connects again.
      move = () => {
        moving = true;
        // The snapshots come once a second. Send the last changes before the pane stops.
        const timeout = new Promise<null>((done) => setTimeout(() => done(null), LAST_SNAPSHOT_MS));
        void Promise.race([snapshotOf(pane.contents()), timeout]).then((snapshot) => {
          if (snapshot && !closed) send(socket, { type: "snapshot", snapshot });
          try {
            pane.stop();
          } catch (error) {
            process.stderr.write(`mdb: could not stop a pane for the move: ${String(error)}\n`);
            end({ type: "move" });
          }
        });
      };
      movers.add(move);
      send(socket, { type: "opened" });
    } catch (error) {
      end({ type: "error", message: error instanceof Error ? error.message : String(error) });
    }
  };

  try {
    server = await listenDaemon(path, (socket) => {
      // The CLI of an open-pane waits for an answer. A message of a kind that the daemon does
      // not know gets none, as before.
      const refuse = (value: unknown) => {
        if (!isObject(value) || value.type !== "open-pane") return;
        send(socket, {
          type: "error",
          message: "the mdb daemon cannot read the open-pane message",
        });
        socket.end();
      };
      const stop = onMessages(
        socket,
        (message) => {
          if (message.type !== "open-pane") return;
          stop();
          const newer = takesOver(BUILD, message.build);
          if (leaving || newer) {
            send(socket, { type: "move" });
            socket.end();
            if (newer) handOver();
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
          open(socket, message);
        },
        refuse,
      );
    });
  } catch (error) {
    // Another daemon started first. The pane CLIs connect to it.
    process.stderr.write(`mdb: ${error instanceof Error ? error.message : String(error)}\n`);
    releaseProfile(app.getPath("userData"));
    app.exit(0);
    return;
  }
  waitIdle();
}

/** The snapshot of the page, with the text of its stdin documents. Null when the page has none. */
async function snapshotOf(contents: WebContents | null): Promise<PaneSnapshot | null> {
  if (!contents || contents.isDestroyed()) return null;
  try {
    const snapshot = await remote(contents).snapshot();
    if (!snapshot) return null;
    const keys = snapshot.tabs.flatMap((tab) => tab.history.map((entry) => entry.path));
    const stdin = stdinDocs(contents, keys.filter(isStdinKey));
    return Object.keys(stdin).length ? { ...snapshot, stdin } : snapshot;
  } catch {
    return null;
  }
}
