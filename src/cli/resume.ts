import { randomUUID } from "node:crypto";
import { accessSync, constants, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { Launch } from "../core/args.ts";
import {
  expireResumes,
  type ResumeState,
  removeResume,
  resumeReport,
  saveResume,
  validResumeId,
} from "../core/resume.ts";
import type { PaneSnapshot } from "../shared/types.ts";
import { BIN } from "./paths.ts";

/** What the terminal has, to start this mdb again with its tabs after the terminal started again. */
export interface Resume {
  /** Saves the tabs of the pane for the mdb that the terminal starts again. */
  save(snapshot: PaneSnapshot): void;
  /** The user ended mdb: the terminal must not start it again. */
  clear(): void;
}

interface ResumeOptions {
  env?: NodeJS.ProcessEnv;
  /** Writes to the terminal. Use it only while pixel does not draw there. */
  write?: (text: string) => void;
  /** The start of the command that runs this mdb. */
  program?: string[];
}

/**
 * The start of the command that runs the mdb of `bin` again. The name `mdb` is best: it stays
 * correct when mdb or Node gets a new version, and a terminal can have a rule for it. It is
 * correct only when the first mdb on the PATH is this mdb.
 */
export function resumeProgram(bin: string, path: string | undefined): string[] {
  for (const dir of (path ?? "").split(":")) {
    if (!isAbsolute(dir)) continue;
    let found: string;
    try {
      found = realpathSync(join(dir, "mdb"));
    } catch {
      continue;
    }
    if (found === realpathSync(bin)) return ["mdb"];
    break;
  }
  try {
    accessSync(bin, constants.X_OK);
    return [bin];
  } catch {
    return [process.execPath, bin];
  }
}

/**
 * Tells the terminal the command that starts this mdb again (OSC 7577), and saves what that mdb
 * starts from. `token` is the token of the terminal, and `resumed` is the state that this mdb
 * started from. Null when the terminal does not start programs again, or cannot take the command.
 */
export function startResume(
  launch: Launch,
  token: string | null,
  resumed: ResumeState | null,
  {
    env = process.env,
    write = (text) => void process.stdout.write(text),
    program = resumeProgram(BIN, env.PATH),
  }: ResumeOptions = {},
): Resume | null {
  if (!token) return null;
  const id = launch.resume !== null && validResumeId(launch.resume) ? launch.resume : randomUUID();
  const owner = () => ({ pid: process.pid, time: Math.floor(Date.now() / 1000) });
  // The command is short and has no options, so that a rule of the terminal can name all of it.
  // The options are in the state.
  const command = { argv: [...program, "--resume", id], cwd: process.cwd() };
  const report = resumeReport(owner(), command, token);
  if (!report) return null;
  write(report);
  const { root, openPath, background, heading } = launch.start;
  const started: ResumeState = {
    start: { root, openPath, background, heading },
    render: launch.render,
  };
  // The state is a convenience: mdb runs on when the state folder cannot take it.
  const quietly = (work: () => void) => {
    try {
      work();
    } catch {}
  };
  quietly(() => expireResumes(env));
  if (!resumed) quietly(() => saveResume(id, started, env));
  return {
    save: (snapshot) => quietly(() => saveResume(id, { ...started, snapshot }, env)),
    clear() {
      quietly(() => removeResume(id, env));
      write(resumeReport(owner(), "clear", token)!);
    },
  };
}
