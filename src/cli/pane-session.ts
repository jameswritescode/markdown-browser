import { randomUUID } from "node:crypto";
import type { Launch } from "../core/args.ts";
import { panePaths } from "../core/pane-paths.ts";
import { queueDocuments } from "../core/queue.ts";
import type { ResumeState } from "../core/resume.ts";
import { markWaiting } from "../core/waiting.ts";
import type { StdinContent } from "../shared/remote.ts";
import type { PaneSnapshot, StartOptions } from "../shared/types.ts";
import { deliverQueued, sendWhenStarted } from "./deliver.ts";
import type { Host } from "./host.ts";
import type { Resume } from "./resume.ts";

/** How a pane ended. A backend that cannot tell who ended mdb gives no `byUser`. */
export interface PaneExit {
  code: number;
  /** True when the user ended mdb. False when the terminal or the backend went away. */
  byUser?: boolean;
}

/** A pane that a backend shows. */
export interface ShownPane {
  /** True when the pane stopped. */
  stopped(): boolean;
  stop(): void;
  exited: Promise<PaneExit>;
  /**
   * Only for a backend that shows the panes one after another: when it showed this pane, or null
   * before. The time that the pane has to register then counts from there, and is longer.
   */
  openedAt?(): number | null;
}

/** What the session and the backend tell each other while the pane is open. */
export interface PaneEvents {
  /** The tabs of the pane changed. */
  snapshot(snapshot: PaneSnapshot): void;
  /** True when the session sent the stdin document of this command to the pane. */
  stdinSent(): boolean;
  /** The pane came back, and waits for the stdin document again. */
  resendStdin(): void;
}

/** What shows mdb in the pane: the daemon, or an Electron of the pane only (`MDB_DAEMON=0`). */
export interface PaneBackend {
  /**
   * True when the backend gives the tabs of the pane (`snapshot`). Only then can the terminal
   * start mdb again with its tabs.
   */
  readonly snapshots: boolean;
  /** Shows mdb in the pane. Gives the exit code when the pane cannot open. */
  open(start: StartOptions, events: PaneEvents): Promise<number | ShownPane>;
}

/** What the session uses of the process of the `mdb` command. */
export interface SessionIo {
  /** The environment. It names the state folder. */
  env: NodeJS.ProcessEnv;
  /** The process id of the `mdb` command. It is the id of the pane. */
  pid: number;
  /** Writes one line for the user, to stderr. */
  warn(line: string): void;
  /** Tells the terminal the command that starts this mdb again (`startResume`). */
  startResume(launch: Launch, token: string | null, resumed: ResumeState | null): Resume | null;
}

export interface PaneSession {
  launch: Launch;
  /** The stdin document of this command, which the session sends to the pane. */
  content: StdinContent | null;
  host: Pick<Host, "ready" | "tab">;
  backend: PaneBackend;
  /** The token of the terminal, and the state when the terminal started this mdb again. */
  resumed: { token: string | null; state: ResumeState | null };
}

/**
 * Shows mdb in the pane of this `mdb` command, from the wait for the pane to its end, and gives
 * the exit code. While the pane starts, the session keeps the documents of later `mdb` commands,
 * and tells those commands that it waits (the queue and the waiting record). When the pane is
 * registered, it gives the pane the documents, and its own stdin document.
 */
export async function runPaneSession(
  { launch, content, host, backend, resumed }: PaneSession,
  io: SessionIo,
): Promise<number> {
  // The terminal can start again while mdb waits for its pane, so mdb reports now. pixel does not
  // draw yet.
  const resume = backend.snapshots ? io.startResume(launch, resumed.token, resumed.state) : null;
  const restored = backend.snapshots && !content ? resumed.state?.snapshot : undefined;
  // Until the pane starts, a later mdb command in this tab gives its documents to this CLI.
  const paneId = String(io.pid);
  const queue = await queueDocuments(panePaths(paneId, io.env).queue);
  // The CLI that opened this pane ignores a short wait.
  const waiting = markWaiting(
    {
      paneId,
      pid: io.pid,
      tab: launch.start.tab,
      token: launch.start.waitToken,
      ...(queue && { socket: queue.socket }),
    },
    io.env,
  );
  const stopWaiting = () => {
    waiting.withdraw();
    queue?.close();
  };
  try {
    await host.ready();
  } catch (error) {
    stopWaiting();
    throw error;
  }
  waiting.ready();
  const token = content ? randomUUID() : null;
  const tab = launch.start.tab ?? (await host.tab());
  const start: StartOptions = content
    ? { ...launch.start, tab, openPath: null, waitToken: token, paneId }
    : { ...launch.start, tab, paneId, ...(restored && { snapshot: restored }) };

  let delivered = false;
  // The pane, for a stdin document that the session sends again after the pane came back.
  let shown: ShownPane | null = null;
  const stopped = () => shown?.stopped() ?? false;
  const openedAt = () => shown?.openedAt?.() ?? null;
  const sendStdin = (pane: ShownPane) =>
    sendWhenStarted(token!, launch, content!, stopped, pane.openedAt ? openedAt : null, io);
  const pane = await backend.open(start, {
    snapshot: (snapshot) => resume?.save(snapshot),
    stdinSent: () => delivered,
    resendStdin: () => {
      if (content && token && shown) void sendStdin(shown);
    },
  });
  if (typeof pane === "number") {
    stopWaiting();
    return pane;
  }
  shown = pane;
  const lost = deliverQueued(
    paneId,
    queue,
    stopWaiting,
    stopped,
    pane.openedAt ? openedAt : null,
    undefined,
    io,
  );
  // The command that sent a lost document was told that it opens later. Say why only after
  // pixel gives the terminal back.
  const exited = pane.exited.then(async ({ code, byUser }) => {
    // pixel gave the terminal back. Only the user ends the record: a pane that stopped for a
    // different reason can be a pane that the terminal took away, and it must come back.
    if (byUser) resume?.clear();
    for (const { message, reason } of await lost) {
      const name = message.content ? (message.content.title ?? "stdin") : message.path;
      io.warn(`mdb: did not open ${name}: ${reason}`);
    }
    return code;
  });
  if (!content || !token) return exited;
  // Say why only after pixel gives the terminal back.
  const sent = await sendStdin(pane);
  const problem = sent && "problem" in sent ? sent.problem : null;
  delivered = !problem;
  if (problem) pane.stop();
  const code = await exited;
  if (!problem) return code;
  io.warn(problem);
  return 1;
}
