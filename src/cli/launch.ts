import { isAbsolute } from "node:path";
import { type Direction, type Launch, type Render, VALUE_FLAGS } from "../core/args.ts";
import { type InstanceInfo, PROTOCOL, paneIdOf } from "../core/registry.ts";
import { type WaitingInfo, waitingPaneId } from "../core/waiting.ts";
import type { ControlOk, ControlResult } from "../shared/control-messages.ts";

/**
 * A pane that takes a document: a pane that runs, on its control socket, or a pane that starts,
 * on the queue of its `mdb` command. It has no process: a different process serves each kind.
 */
export interface OpenTarget {
  socket: string;
  tab: string | null;
  tty?: string;
  protocol?: number;
  startedAt: number;
}

export type Action =
  | { kind: "here" }
  | { kind: "reuse"; instance: OpenTarget }
  | { kind: "split"; direction: Direction };

export interface Situation {
  tty: boolean;
  tab: string | null;
  instances: OpenTarget[];
}

export function chooseAction(launch: Launch, situation: Situation): Action {
  const direction = launch.split ?? (situation.tty ? null : "right");
  if (direction === null) return { kind: "here" };
  if (!launch.fresh && situation.tab !== null) {
    const instance = situation.instances.find((found) => found.tab === situation.tab);
    // An mdb from before folder and stdin tabs can take only a file.
    const fits = launch.start.openPath !== null || (instance?.protocol ?? 0) >= PROTOCOL;
    if (instance && fits) return { kind: "reuse", instance };
  }
  return { kind: "split", direction };
}

export function splitCommand(
  node: string,
  bin: string,
  launch: Launch,
  tab: string | null,
  waitToken: string | null = null,
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const { start } = launch;
  // The terminal starts the new pane with its own environment, not with the environment of this CLI.
  const variables: string[] = [];
  if (env.MDB_DAEMON === "0") variables.push("MDB_DAEMON=0");
  if (env.XDG_STATE_HOME && isAbsolute(env.XDG_STATE_HOME))
    variables.push(`XDG_STATE_HOME=${env.XDG_STATE_HOME}`);
  const command = variables.length ? ["/usr/bin/env", ...variables] : [];
  command.push(node, bin, start.openPath ?? start.root);
  if (waitToken) command.push(`--wait-token=${waitToken}`);
  if (start.background === "solid") command.push("--solid");
  if (start.heading) command.push(`--heading=${start.heading}`);
  if (launch.render.fps !== null) command.push(`--fps=${launch.render.fps}`);
  if (launch.render.frames !== null) command.push(`--frames=${launch.render.frames}`);
  if (launch.render.present !== null) command.push(`--present=${launch.render.present}`);
  if (tab) command.push("--tab", tab);
  return command;
}

/** The variables that tell pixel how to draw. */
export function pixelEnv(render: Render): Record<string, string> {
  const env: Record<string, string> = {};
  if (render.fps !== null) env.PIXEL_FPS = String(render.fps);
  // pixel's native engine reads terminal-browser's names for these settings.
  if (render.frames !== null) env.TERMINAL_BROWSER_FRAMES = render.frames;
  if (render.present !== null) env.TERMINAL_BROWSER_PRESENT = render.present;
  return env;
}

const hasFlag = (argv: string[], long: string, short: string): boolean =>
  argv.some((arg, i) => (arg === long || arg === short) && !VALUE_FLAGS.has(argv[i - 1] ?? ""));

export function wantsHelp(argv: string[]): boolean {
  return hasFlag(argv, "--help", "-h");
}

/** `mdb version` is the command only when it is alone: `mdb ./version` opens a folder. */
export function wantsVersion(argv: string[]): boolean {
  return (argv.length === 1 && argv[0] === "version") || hasFlag(argv, "--version", "-v");
}

export function wantsSkill(argv: string[]): boolean {
  return argv[0] === "skill" && argv[1] === "install";
}

/** A folder with the name `comments` opens with `mdb ./comments`. */
export function wantsComments(argv: string[]): boolean {
  return argv[0] === "comments";
}

/**
 * The panes that can take a document: the running ones, and the new ones that wait to start and
 * take documents for later. Newest first, so a document goes to the newest pane of a tab.
 */
export function panesToUse(instances: InstanceInfo[], waiting: WaitingInfo[]): OpenTarget[] {
  const queues = waiting.filter((info) => info.socket !== undefined);
  const later = queues.map((info): OpenTarget => ({
    socket: info.socket!,
    tab: info.tab,
    protocol: PROTOCOL,
    startedAt: info.since,
  }));
  // A pane that registered, but still gives its kept documents to the pane, takes the next ones
  // in its queue too: then they open in order.
  const queued = new Set(queues.map(waitingPaneId));
  const running = instances.filter((pane) => !queued.has(paneIdOf(pane) ?? ""));
  return [...running, ...later].sort((a, b) => b.startedAt - a.startedAt);
}

/** A pane as the terminal lists it. `tty` is null when the terminal does not know the device. */
export interface ListedPane {
  tab: string;
  tty: string | null;
}

/**
 * The panes without those that left `tab`. A record keeps the tab in which its pane started, but
 * the user can move the pane to a different tab, or to a different session of the terminal. Then
 * a document that mdb sends there does not show in the tab of the caller. `listed` has the panes
 * that the terminal shows now, or null when the terminal cannot list them. A pane stays when mdb
 * cannot tell where it is.
 */
export function panesInTab(
  panes: OpenTarget[],
  tab: string,
  listed: ListedPane[] | null,
): OpenTarget[] {
  const shown = listed?.filter((pane) => pane.tab === tab) ?? [];
  if (shown.length === 0 || shown.some((pane) => pane.tty === null)) return panes;
  const devices = new Set(shown.map((pane) => pane.tty));
  return panes.filter((pane) => pane.tab !== tab || !pane.tty || devices.has(pane.tty));
}

/** The line the CLI prints after a reused mdb pane answers. */
export function reuseLine(result: ControlResult | undefined, shown: string): string {
  if (result === "queued")
    return `mdb: will open ${shown} in the new mdb pane when the terminal shows it`;
  if (result === "tab") return `mdb: opened ${shown} in a tab in the mdb pane`;
  if (result === "switched") return `mdb: switched to ${shown} in the mdb pane`;
  if (result === "updated") return `mdb: updated ${shown} in the mdb pane`;
  // "replaced", or an mdb from before tabs, which replaces the document.
  return `mdb: showing ${shown} in the mdb pane`;
}

/** The warning for a heading that matched nothing in the document mdb opened. */
export function headingWarning(reply: ControlOk, heading: string | null): string | null {
  return heading && reply.heading === false ? `mdb: no heading matches "${heading}"` : null;
}

export function isGone(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return code === "ENOENT" || code === "ECONNREFUSED";
}
