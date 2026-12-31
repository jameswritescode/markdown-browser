// The Program Resume Protocol (OSC 7577): a program tells its terminal the command that starts it
// again. After the terminal starts again, it runs that command in the same pane.
// https://www.superlogical.com/rex/docs/build/program-resume
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { isObject, isPaneSnapshot, isString } from "../shared/guards.ts";
import type { PaneSnapshot, StartOptions } from "../shared/types.ts";
import { isRender, type Launch, type Render } from "./args.ts";
import { instancesDir } from "./registry.ts";

/** The terminal gives its token in this variable. Only a program that has it can report. */
const RESUME_TOKEN = "OSC7577_TOKEN";

const REPORT_MAX_BYTES = 2048;
const ARGV_MAX = 64;

/** A terminal rejects a report with a control character (C0, DEL, or C1). */
function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

/**
 * The token of the terminal, or null when the terminal does not start programs again. Removes the
 * token from `env`: a process that has the token can report, so no child process must get it.
 */
export function takeResumeToken(env: NodeJS.ProcessEnv): string | null {
  const token = env[RESUME_TOKEN];
  delete env[RESUME_TOKEN];
  return token && /^[A-Za-z0-9_-]{22,64}$/.test(token) ? token : null;
}

export interface ResumeCommand {
  /** The program is an absolute path, or a name that the terminal finds on the PATH. */
  argv: string[];
  cwd?: string;
}

const base64 = (text: string) => Buffer.from(text, "utf8").toString("base64");

/**
 * The escape sequence that tells the terminal the command of the process `pid`, or with "clear",
 * that the process has no command any more. `time` is in seconds. Null when the terminal would
 * reject the command: then send no report.
 */
export function resumeReport(
  owner: { pid: number; time: number },
  command: ResumeCommand | "clear",
  token: string,
): string | null {
  let body = `pid=${owner.pid}:time=${owner.time}`;
  if (command === "clear") body += ":clear=1";
  else {
    const { argv, cwd } = command;
    const program = argv[0];
    if (!program || argv.length > ARGV_MAX) return null;
    if (!isAbsolute(program) && (program.startsWith("-") || program.includes("/"))) return null;
    if (cwd !== undefined && !isAbsolute(cwd)) return null;
    if ([...argv, cwd ?? ""].some(hasControl)) return null;
    body += `:argv=${argv.map(base64).join(",")}`;
    if (cwd !== undefined) body += `:cwd=${base64(cwd)}`;
  }
  const mac = createHash("sha256").update(`${body}:${token}`).digest("hex");
  const report = `\x1b]7577;${body}:mac=${mac}\x1b\\`;
  return Buffer.byteLength(report) <= REPORT_MAX_BYTES ? report : null;
}

/** A state that was not saved or loaded for this time is removed. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** What a resumed mdb starts from. It is in a file, because a report has no room for it. */
export interface ResumeState {
  /** The document and the options that mdb started with. */
  start: Pick<StartOptions, "root" | "openPath" | "background" | "heading">;
  render: Render;
  /** The tabs of the pane. Missing until the page gives its first snapshot. */
  snapshot?: PaneSnapshot;
}

/** The launch of an mdb that the terminal started again: the first start, in the pane of now. */
export function resumedLaunch(launch: Launch, state: ResumeState): Launch {
  const { fps, frames, present } = state.render;
  return {
    ...launch,
    start: { ...launch.start, ...state.start },
    render: {
      fps: fps ?? launch.render.fps,
      frames: frames ?? launch.render.frames,
      present: present ?? launch.render.present,
    },
  };
}

/** The folder of the states that a resumed mdb starts from. Only the user can read it. */
export function resumeDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(dirname(instancesDir(env)), "resume");
}

/** The id names a file, so it must not have a path in it. */
export function validResumeId(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

const resumeFile = (id: string, env: NodeJS.ProcessEnv) => join(resumeDir(env), `${id}.json`);

/** Saves the state of a pane in one step, for the mdb that the terminal starts with `id`. */
export function saveResume(id: string, state: ResumeState, env = process.env): void {
  if (!validResumeId(id)) return;
  const file = resumeFile(id, env);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  chmodSync(dirname(file), 0o700);
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify({ version: 1, ...state }), { mode: 0o600 });
  renameSync(temporary, file);
}

/** The saved state of `id`. Null when there is no good file: then mdb starts as usual. */
export function loadResume(id: string, env = process.env): ResumeState | null {
  if (!validResumeId(id)) return null;
  const file = resumeFile(id, env);
  try {
    const state: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isObject(state) || state.version !== 1) return null;
    const { start, render } = state;
    if (!isObject(start) || !isString(start.root) || !isRender(render)) return null;
    const snapshot = isPaneSnapshot(state.snapshot) ? state.snapshot : null;
    if (state.snapshot && !snapshot) return null;
    // A state that is in use does not become old.
    const now = new Date();
    utimesSync(file, now, now);
    const { root, openPath, background, heading } = start;
    return {
      start: {
        root,
        openPath: isString(openPath) ? openPath : null,
        background: background === "solid" ? "solid" : "transparent",
        heading: isString(heading) ? heading : null,
      },
      render,
      ...(snapshot && { snapshot }),
    };
  } catch {
    return null;
  }
}

export function removeResume(id: string, env = process.env): void {
  if (validResumeId(id)) rmSync(resumeFile(id, env), { force: true });
}

/** Removes the states of panes that are gone for a long time. */
export function expireResumes(env = process.env, now = Date.now()): void {
  const dir = resumeDir(env);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const file = join(dir, name);
    try {
      if (now - statSync(file).mtimeMs > KEEP_MS) rmSync(file, { force: true });
    } catch {}
  }
}
