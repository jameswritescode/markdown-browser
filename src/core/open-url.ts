import { join } from "node:path";

type Env = Record<string, string | undefined>;

/**
 * In a Rex pane, the command that opens a URL on the computer where the user sits. That can be a
 * different computer from the one that mdb runs on. Null out of Rex.
 */
export function rexOpenCommand(url: string, env: Env): string[] | null {
  if (!env.REX_BLOCK) return null;
  return [env.REX_BIN_DIR ? join(env.REX_BIN_DIR, "rex") : "rex", "open", url];
}

const PROBLEM_MAX = 200;

/** What a command that failed tells the user: the last line that it wrote, without "Error:". */
export function openProblem(stderr: string): string | null {
  const line = stderr.trim().split("\n").at(-1)?.trim() ?? "";
  return line.replace(/^error:\s*/i, "").slice(0, PROBLEM_MAX) || null;
}

/**
 * A script for `sh -c` that runs its arguments as a command with no parent, and writes what the
 * command wrote, and then its exit code. `rex open` looks for a parent that listens on a port, and
 * asks the app of the user to forward that port. The parent would be the mdb daemon, which listens
 * on a DevTools port.
 */
export const ORPHAN_SCRIPT = '("$@" 2>&1; echo "exit:$?") &';

/** From the output of `ORPHAN_SCRIPT`: null if the command ended with success, or its problem. */
export function orphanProblem(output: string): string | null {
  const end = output.lastIndexOf("exit:");
  if (end !== -1 && output.slice(end).trim() === "exit:0") return null;
  return openProblem(end === -1 ? output : output.slice(0, end)) ?? "";
}
