import { statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { isNumber, isObject, isString, orNull } from "../shared/guards.ts";
import type { Background, StartOptions } from "../shared/types.ts";
import { isMarkdownPath } from "./scan.ts";

export type Direction = "right" | "left" | "down" | "up";

/** How pixel sends frames to the terminal: shared memory, a file, or in the escape codes. */
export type Frames = "shared" | "file" | "inline";

/** What pixel sends for a new frame: the whole frame, the changed parts, or a kitty animation frame. */
export type Present = "full" | "patched" | "animation";

/** How pixel draws. Null leaves the choice to pixel. */
export interface Render {
  fps: number | null;
  frames: Frames | null;
  present: Present | null;
}

export interface Launch {
  start: StartOptions;
  split: Direction | null;
  size: number | null;
  fresh: boolean;
  /** Show the file in the reused pane's current tab, not a new tab. */
  replace: boolean;
  /** Read markdown from stdin (`-`). */
  stdin: boolean;
  /** The stdin document's title, from `--title`. */
  title: string | null;
  /** A file or folder was named. A plain pipe then is not read. */
  pathGiven: boolean;
  render: Render;
  /** The id of the saved tabs to start from (`--resume`), when the terminal starts mdb again. */
  resume: string | null;
}

const DIRECTIONS: readonly string[] = ["right", "left", "down", "up"];
const FRAMES: readonly string[] = ["shared", "file", "inline"];
const PRESENTS: readonly string[] = ["full", "patched", "animation"];

/** True for render options that came from a file. */
export function isRender(value: unknown): value is Render {
  if (!isObject(value)) return false;
  const { fps, frames, present } = value;
  return (
    orNull(isNumber)(fps) &&
    (frames === null || (isString(frames) && FRAMES.includes(frames))) &&
    (present === null || (isString(present) && PRESENTS.includes(present)))
  );
}
/** The options that take a value. */
export const VALUE_FLAGS = new Set([
  "--split",
  "--size",
  "--heading",
  "--tab",
  "--title",
  "--wait-token",
  "--fps",
  "--frames",
  "--present",
  "--resume",
]);

export function parseArgs(
  argv: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Launch | { error: string } {
  let background: Background = env.MDB_BACKGROUND === "solid" ? "solid" : "transparent";
  let fresh = false;
  let replace = false;
  let stdin = false;
  const values = new Map<string, string>();
  const paths: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const [flag, inline] = arg.startsWith("--") ? splitFlag(arg) : [arg, undefined];
    if (arg === "--solid") background = "solid";
    else if (arg === "--new") fresh = true;
    else if (arg === "--replace") replace = true;
    else if (arg === "-") stdin = true;
    else if (VALUE_FLAGS.has(flag)) {
      // The next option is not a value. An option with no value has the empty value, which no
      // option takes.
      const value = inline ?? argv[i + 1] ?? "";
      const given = !value.startsWith("--");
      if (inline === undefined && given && i + 1 < argv.length) i++;
      values.set(flag, given ? value : "");
    } else if (arg.startsWith("-")) return { error: `mdb: unknown option ${arg}` };
    else paths.push(arg);
  }

  let split: Direction | null = null;
  if (values.has("--split")) {
    const raw = values.get("--split");
    if (raw === undefined || !DIRECTIONS.includes(raw))
      return { error: "mdb: --split takes right, left, down, or up" };
    split = raw as Direction;
  }
  let size: number | null = null;
  if (values.has("--size")) {
    size = Number(values.get("--size"));
    if (!Number.isFinite(size) || size < 0.2 || size > 0.95)
      return { error: "mdb: --size takes a number between 0.2 and 0.95" };
  }
  for (const flag of ["--heading", "--tab", "--title", "--wait-token", "--resume"]) {
    if (values.has(flag) && !values.get(flag)) return { error: `mdb: ${flag} takes a value` };
  }
  const render = renderOptions(values, env);
  if ("error" in render) return render;
  const heading = values.get("--heading") ?? null;
  const tab = values.get("--tab") ?? null;
  const title = values.get("--title") ?? null;
  const waitToken = values.get("--wait-token") ?? null;
  const resume = values.get("--resume") ?? null;
  const launch = (root: string, openPath: string | null): Launch => ({
    start: { root, openPath, background, heading, tab, waitToken },
    split,
    size,
    fresh,
    replace,
    stdin,
    title,
    pathGiven: paths.length > 0,
    render,
    resume,
  });

  if (title !== null && paths.length > 0) return { error: "mdb: --title needs markdown on stdin" };
  if (stdin)
    return paths.length > 0 ? { error: "mdb: - takes no file or folder" } : launch(cwd, null);
  if (paths.length > 1) return { error: `mdb: expected one file or folder, got ${paths.length}` };
  const given = paths[0];
  if (given === undefined) return launch(cwd, null);
  const target = resolve(cwd, given);
  let isDirectory: boolean;
  try {
    isDirectory = statSync(target).isDirectory();
  } catch {
    return { error: `mdb: ${given}: no such file or folder` };
  }
  if (isDirectory) return launch(target, null);
  if (!isMarkdownPath(target)) return { error: `mdb: ${given}: not a markdown file` };
  return launch(dirname(target), target);
}

function renderOptions(
  values: Map<string, string>,
  env: NodeJS.ProcessEnv,
): Render | { error: string } {
  const given = (flag: string, variable: string): [string, string | undefined] =>
    values.has(flag) ? [flag, values.get(flag)] : [variable, env[variable]];

  const [fpsFrom, fpsText] = given("--fps", "MDB_FPS");
  let fps: number | null = null;
  if (fpsText !== undefined) {
    fps = Number(fpsText);
    if (fpsText === "" || !Number.isFinite(fps) || fps < 1 || fps > 240)
      return { error: `mdb: ${fpsFrom} takes a number from 1 to 240` };
  }
  const [framesFrom, frames] = given("--frames", "MDB_FRAMES");
  if (frames !== undefined && !FRAMES.includes(frames))
    return { error: `mdb: ${framesFrom} takes shared, file, or inline` };
  const [presentFrom, present] = given("--present", "MDB_PRESENT");
  if (present !== undefined && !PRESENTS.includes(present))
    return { error: `mdb: ${presentFrom} takes full, patched, or animation` };
  return {
    fps,
    frames: (frames as Frames | undefined) ?? null,
    present: (present as Present | undefined) ?? null,
  };
}

function splitFlag(arg: string): [string, string | undefined] {
  const at = arg.indexOf("=");
  return at < 0 ? [arg, undefined] : [arg.slice(0, at), arg.slice(at + 1)];
}
