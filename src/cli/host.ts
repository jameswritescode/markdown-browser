import { detect, type Pane, type Run, type Terminal } from "@zenbu-labs/pixel/terminal";
import type { Render } from "../shared/types.ts";
import { rexHost } from "./rex.ts";

/** The terminal that mdb runs in, and what mdb must do differently there. */
export interface Host {
  /** Finds the caller's pane and opens new panes. Null when mdb cannot script the terminal. */
  terminal: Terminal | null;
  /** How pixel draws when the user does not choose. */
  render: Render;
  /** The tab of the pane that mdb runs in, for an mdb with no --tab. */
  tab(): Promise<string | null>;
  /** Resolves when the pane is ready for pixel to start. This can take a long time. */
  ready(): Promise<void>;
}

const PIXEL_CHOOSES: Render = { fps: null, frames: null, present: null };

/** The terminals where mdb must do more than pixel does, by the name that pixel gives them. */
const HOSTS = new Map<string, (terminal: Terminal) => Host>([["rex", rexHost]]);

/** `run` runs the commands of the terminal. Without it, pixel runs them. */
export function findHost(env: NodeJS.ProcessEnv, run?: Run): Host {
  const terminal = detect(env, run);
  const own = terminal && HOSTS.get(terminal.name);
  return terminal && own ? own(terminal) : pixelHost(terminal, env);
}

/**
 * The pane that this process runs in. The CLI that opens a pane and the mdb in a pane both find
 * the tab with it, so that they give the tab the same name.
 */
export async function currentPane(terminal: Terminal, tty: string | null): Promise<Pane | null> {
  return (await terminal.getCurrentPane?.({ tty, cwd: process.cwd() })) ?? null;
}

/**
 * The terminals that find the pane from a variable of the pane, with one command of their own.
 * For other terminals, pixel must script the app, and that is too slow for each start of mdb.
 */
const FINDS_PANE = new Set(["tmux", "wezterm", "kitty"]);

/** Every terminal where pixel does all the work. */
export function pixelHost(terminal: Terminal | null, env: NodeJS.ProcessEnv): Host {
  return {
    terminal,
    render: PIXEL_CHOOSES,
    async tab() {
      const known = env.CMUX_WORKSPACE_ID ?? env.HERDR_TAB_ID;
      if (known || !terminal || !FINDS_PANE.has(terminal.name)) return known ?? null;
      return (await currentPane(terminal, null).catch(() => null))?.tab ?? null;
    },
    ready: async () => {},
  };
}

export function withDefaults(render: Render, defaults: Render): Render {
  return {
    fps: render.fps ?? defaults.fps,
    frames: render.frames ?? defaults.frames,
    present: render.present ?? defaults.present,
  };
}
