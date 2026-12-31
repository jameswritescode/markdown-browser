import type { Launch } from "../core/args.ts";
import { sendControl } from "../core/control.ts";
import type { LostDocument, Queue } from "../core/queue.ts";
import { panePaths } from "../core/pane-paths.ts";
import { listInstances, paneIdOf } from "../core/registry.ts";
import { listWaiting, longWait, stillWaits, type WaitingInfo } from "../core/waiting.ts";
import type { ControlOk, OpenMessage } from "../shared/control-messages.ts";
import type { StdinContent } from "../shared/remote.ts";

export const REGISTER_TIMEOUT_MS = 15_000;
// The daemon shows a pane, and then loads its page while it shows the next panes.
const DAEMON_REGISTER_MS = 60_000;
// A pane that does not register this long after it is ready does not take documents.
const QUEUE_GIVE_UP_MS = 30_000;
export const WAITING_NOTE = "mdb starts when the terminal shows the pane";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** What the delivery uses of the process of the `mdb` command. */
export interface DeliverIo {
  /** The environment. It names the state folder. */
  env: NodeJS.ProcessEnv;
  /** Writes one line for the user, to stderr. */
  warn(line: string): void;
}

const PROCESS_IO: DeliverIo = {
  get env() {
    return process.env;
  },
  warn: (line) => void process.stderr.write(`${line}\n`),
};

/** The control message that opens the document of `launch`, or the stdin document. */
export function openMessage(
  launch: Launch,
  content: StdinContent | null,
  token: string | null = null,
): OpenMessage {
  return {
    cmd: "open",
    path: content ? content.key : launch.start.openPath,
    root: launch.start.root,
    heading: launch.start.heading,
    mode: launch.replace ? "replace" : "tab",
    ...(content ? { content } : {}),
    ...(token ? { token } : {}),
  };
}

/**
 * Waits for the mdb with this token to register, then sends it the stdin document. Null when
 * mdb quit first. With `openedAt` (the daemon), the time limit counts from when the daemon showed
 * the pane: it shows the panes one after another, and many panes can start at the same time.
 */
export async function sendWhenStarted(
  token: string,
  launch: Launch,
  content: StdinContent,
  stopped: () => boolean,
  openedAt: (() => number | null) | null = null,
  io: DeliverIo = PROCESS_IO,
): Promise<{ reply: ControlOk } | { problem: string } | null> {
  const limit = openedAt ? DAEMON_REGISTER_MS : REGISTER_TIMEOUT_MS;
  let deadline = Date.now() + limit;
  let told = false;
  const extend = startingDeadline();
  while (Date.now() < deadline) {
    if (stopped()) return null;
    if (openedAt) deadline = (openedAt() ?? Date.now()) + limit;
    const waiting = listWaiting(io.env).find((found) => found.token === token);
    deadline = extend(deadline, waiting);
    if (waiting && stillWaits(waiting)) {
      if (!told && longWait(waiting)) {
        io.warn(`mdb: ${WAITING_NOTE}`);
        told = true;
      }
    }
    const instance = listInstances(io.env).find((found) => found.token === token);
    if (instance) {
      try {
        const reply = await sendControl(instance.socket, openMessage(launch, content, token));
        return "error" in reply ? { problem: `mdb: ${reply.error}` } : { reply };
      } catch (error) {
        return {
          problem: `mdb: the new mdb did not take the document: ${(error as Error).message}`,
        };
      }
    }
    await sleep(100);
  }
  return { problem: `mdb: mdb did not start within ${limit / 1000}s` };
}

/**
 * Moves the deadline on while the mdb of a new pane runs: with no limit while the pane waits for
 * the terminal to show it, and for the time a daemon start can take once the pane is ready.
 */
function startingDeadline() {
  let readyAt: number | null = null;
  return (deadline: number, waiting: WaitingInfo | undefined): number => {
    if (!waiting) return deadline;
    const now = Date.now();
    if (!waiting.ready) {
      readyAt = null;
      return Math.max(deadline, now + REGISTER_TIMEOUT_MS);
    }
    readyAt ??= now;
    return Math.max(deadline, Math.min(now, readyAt + DAEMON_REGISTER_MS) + REGISTER_TIMEOUT_MS);
  };
}

/**
 * Waits for the mdb that a split started in `tab`: "registered" when its pane is registered,
 * "waiting" when it waits for the terminal to show the pane, and null when it did not start.
 * `before` has the sockets of the panes from before the split.
 */
export async function waitForSplit(
  tab: string | null,
  before: Set<string>,
  splitAt: number,
): Promise<"registered" | "waiting" | null> {
  let deadline = Date.now() + REGISTER_TIMEOUT_MS;
  const extend = startingDeadline();
  while (Date.now() < deadline) {
    if (listInstances().some((instance) => !before.has(instance.socket) && instance.tab === tab))
      return "registered";
    const waits = listWaiting().filter((found) => found.tab === tab && found.since >= splitAt);
    if (waits.some((found) => longWait(found))) return "waiting";
    deadline = extend(deadline, waits.find((found) => !found.ready) ?? waits[0]);
    await sleep(100);
  }
  return null;
}

/**
 * Waits until the pane is registered, and stops the wait then: a later mdb command finds the
 * pane itself. Then gives the pane the documents that came while it waited, in order. A pane
 * that does not register within `giveUpMs` after the daemon showed it (`openedAt`) takes no more
 * documents, but gets the kept ones if it registers later. Gives the documents that the pane did
 * not get.
 */
export async function deliverQueued(
  paneId: string,
  queue: Queue | null,
  stopWaiting: () => void,
  stopped: () => boolean,
  openedAt: (() => number | null) | null,
  giveUpMs = QUEUE_GIVE_UP_MS,
  io: Pick<DeliverIo, "env"> = PROCESS_IO,
): Promise<LostDocument[]> {
  const registered = () => listInstances(io.env).some((instance) => paneIdOf(instance) === paneId);
  const begun = Date.now();
  const deadline = () => (openedAt?.() ?? (openedAt ? Date.now() : begun)) + giveUpMs;
  while (!stopped() && Date.now() < deadline() && !registered()) await sleep(100);
  if (!registered()) {
    stopWaiting();
    while (!stopped() && !registered()) await sleep(500);
  }
  if (!registered()) {
    const reason = "the mdb pane closed before it started";
    return (queue?.kept() ?? []).map((message) => ({ message, reason }));
  }
  // Until the kept documents are in the pane, later documents go through the queue too, in order.
  const lost = (await queue?.deliverTo(panePaths(paneId, io.env).socket)) ?? [];
  stopWaiting();
  return lost;
}
