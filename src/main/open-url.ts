import { spawn } from "node:child_process";
import { shell } from "@zenbu-labs/pixel/electron";
import { hasDisplay } from "../core/display.ts";
import { ORPHAN_SCRIPT, orphanProblem, rexOpenCommand } from "../core/open-url.ts";
import type { OpenResult } from "../shared/types.ts";

type Env = Record<string, string | undefined>;

/** Runs the command. Gives null on success, or else what the command wrote about its problem. */
function problemOf(command: string[], env: Env): Promise<string | null> {
  return new Promise((done) => {
    // Rex opens an argument that names a file as a file. No file in the root folder has the name
    // of a URL.
    const child = spawn("/bin/sh", ["-c", ORPHAN_SCRIPT, "sh", ...command], {
      env,
      cwd: "/",
      stdio: ["ignore", "pipe", "ignore"],
    });
    let output = "";
    child.stdout.on("data", (data) => (output = (output + data).slice(-4000)));
    child.on("error", (error) => done(error.message));
    // The pipe closes when the command ends, which is after the shell ends.
    child.stdout.on("close", () => done(orphanProblem(output)));
  });
}

/** Opens a web link for the user of the pane with the environment `env`. */
export async function openUrl(url: string, env: Env = process.env): Promise<OpenResult> {
  const rex = rexOpenCommand(url, env);
  const problem = rex ? await problemOf(rex, env) : null;
  if (rex && problem === null) return { opened: true };
  if (hasDisplay(process.env, process.platform)) {
    const opened = await shell.openExternal(url).then(
      () => true,
      () => false,
    );
    if (opened) return { opened };
  }
  return problem ? { opened: false, problem } : { opened: false };
}
