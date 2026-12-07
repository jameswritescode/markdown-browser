import type { Server, Socket } from "node:net";
import { app, type WebContents } from "@zenbu-labs/pixel/electron";
import { DAEMON_PROTOCOL, listenDaemon, type OpenPane, onMessages, send } from "../core/daemon.ts";
import { releaseProfile } from "../core/profile.ts";
import { isStdinKey } from "../shared/stdin-key.ts";
import type { PaneSnapshot } from "../shared/types.ts";
import { stdinDocs } from "./ipc.ts";
import { openPane } from "./pane.tsx";
import { publishPane } from "./publish.ts";

/** The daemon quits when it has had no pane for this time. */
const IDLE_MS = 15_000;
/** How often the daemon asks each page for its snapshot. */
const SNAPSHOT_MS = 1_000;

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

  const quit = () => {
    server?.close();
    releaseProfile(app.getPath("userData"));
    app.exit(0);
  };
  const waitIdle = () => {
    clearTimeout(idle);
    idle = setTimeout(() => panes === 0 && quit(), IDLE_MS);
  };

  const open = (socket: Socket, message: OpenPane) => {
    panes++;
    clearTimeout(idle);
    const id = `${process.pid}-${++count}`;
    let withdraw: (() => void) | null = null;
    let snapshots: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    const end = (reply: Parameters<typeof send>[1]) => {
      if (closed) return;
      closed = true;
      clearInterval(snapshots);
      withdraw?.();
      send(socket, reply);
      socket.end();
      if (--panes === 0) waitIdle();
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
        exit: (code) => end({ type: "closed", code }),
      });
      // The pane CLI stopped, for example because the user closed the pane.
      socket.on("close", () => !closed && pane.stop());
    } catch (error) {
      end({ type: "error", message: error instanceof Error ? error.message : String(error) });
    }
  };

  try {
    server = await listenDaemon(path, (socket) => {
      const stop = onMessages(socket, (message) => {
        if (message.type !== "open-pane") return;
        stop();
        if (message.protocol !== DAEMON_PROTOCOL) {
          send(socket, {
            type: "error",
            message: `the mdb daemon speaks protocol ${DAEMON_PROTOCOL}, not ${message.protocol}`,
          });
          socket.end();
          return;
        }
        open(socket, message);
      });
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
    const snapshot = (await contents.executeJavaScript("window.mdbRemote?.snapshot()")) as
      | PaneSnapshot
      | undefined;
    if (!snapshot) return null;
    const keys = snapshot.tabs.flatMap((tab) => tab.history.map((entry) => entry.path));
    const stdin = stdinDocs(contents, keys.filter(isStdinKey));
    return Object.keys(stdin).length ? { ...snapshot, stdin } : snapshot;
  } catch {
    return null;
  }
}
