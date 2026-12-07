import type { Server, Socket } from "node:net";
import { app } from "@zenbu-labs/pixel/electron";
import { DAEMON_PROTOCOL, listenDaemon, type OpenPane, onMessages, send } from "../core/daemon.ts";
import { releaseProfile } from "../core/profile.ts";
import { openPane } from "./pane.tsx";
import { publishPane } from "./publish.ts";

/** The daemon quits when it has had no pane for this time. */
const IDLE_MS = 15_000;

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
    let closed = false;
    const end = (reply: Parameters<typeof send>[1]) => {
      if (closed) return;
      closed = true;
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
