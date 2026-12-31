import {
  isBoolean,
  isNumber,
  isObject,
  isPaneSnapshot,
  isStartOptions,
  isString,
  mapOf,
  orMissing,
  orNull,
} from "./guards.ts";
import type { PaneSnapshot, StartOptions } from "./types.ts";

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

/** A message between the pane CLI and the daemon: one line of JSON. */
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

function isOpenPane(value: unknown): value is OpenPane {
  if (!isObject(value) || !isNumber(value.protocol) || !isNumber(value.build)) return false;
  // The daemon reads only the protocol and the build of a newer open-pane: it refuses the
  // message, or gives its panes to the newer build.
  if (value.protocol > DAEMON_PROTOCOL) return true;
  return (
    isString(value.tty) &&
    isString(value.cwd) &&
    mapOf(isString)(value.env) &&
    isStartOptions(value.start) &&
    orNull(isNumber)(value.fps)
  );
}

function isDaemonMessage(value: unknown): value is DaemonMessage {
  if (!isObject(value)) return false;
  switch (value.type) {
    case "open-pane":
      return isOpenPane(value);
    case "closed":
      return isNumber(value.code) && orMissing(isBoolean)(value.quit);
    case "opened":
    case "move":
      return true;
    case "snapshot":
      return isPaneSnapshot(value.snapshot);
    case "error":
      return isString(value.message);
    default:
      return false;
  }
}

/** The message in a value from the socket. Null when this mdb cannot read it. */
export function daemonMessage(value: unknown): DaemonMessage | null {
  return isDaemonMessage(value) ? value : null;
}
