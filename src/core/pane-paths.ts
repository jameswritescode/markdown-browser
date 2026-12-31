import { homedir } from "node:os";
import { basename, isAbsolute, join } from "node:path";

/** The folder where mdb keeps its state. */
export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.XDG_STATE_HOME;
  const base =
    configured && isAbsolute(configured)
      ? configured
      : join(env.HOME ?? homedir(), ".local", "state");
  return join(base, "mdb");
}

/** The folder with the files of the panes: the instance folder. */
export function instancesDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDir(env), "instances");
}

/**
 * The files of a pane in the instance folder: its registry record, its control socket, the record
 * of the `mdb` command that waits for the pane, and the socket of the queue of that command.
 */
export type PaneFile = "record" | "socket" | "waiting" | "queue";

// These names are on disk, and an mdb of a different build reads them. Do not change them. The
// queue is first, because its ending also ends in ".sock".
const ENDINGS: Record<PaneFile, string> = {
  queue: ".queue.sock",
  socket: ".sock",
  record: ".json",
  // Not ".json": an older mdb lists every ".json" file as an instance.
  waiting: ".waiting",
};

/**
 * The paths of the files of the pane `id`. The id is the process id of the `mdb` command in the
 * pane. Thus the pane keeps its files when a different daemon shows it.
 */
export function panePaths(
  id: string,
  env: NodeJS.ProcessEnv = process.env,
): Record<PaneFile, string> {
  const dir = instancesDir(env);
  return {
    record: join(dir, `${id}${ENDINGS.record}`),
    socket: join(dir, `${id}${ENDINGS.socket}`),
    waiting: join(dir, `${id}${ENDINGS.waiting}`),
    queue: join(dir, `${id}${ENDINGS.queue}`),
  };
}

/** The pane and the kind of a file in the instance folder, from its name. Null for other files. */
export function paneFile(path: string): { id: string; kind: PaneFile } | null {
  const name = basename(path);
  for (const [kind, ending] of Object.entries(ENDINGS) as [PaneFile, string][]) {
    if (name.endsWith(ending) && name.length > ending.length)
      return { id: name.slice(0, -ending.length), kind };
  }
  return null;
}
