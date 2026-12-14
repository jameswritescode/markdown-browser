import { type StdinContent, sendControl } from "../core/control.ts";
import type { LostDocument, Queue } from "../core/queue.ts";
import { instanceSocket, listInstances } from "../core/registry.ts";
import { listWaiting, longWait, stillWaits } from "../core/waiting.ts";
import type { Launch } from "../shared/types.ts";

export const REGISTER_TIMEOUT_MS = 15_000;
// The daemon shows a pane, and then loads its page while it shows the next panes.
const DAEMON_REGISTER_MS = 60_000;
// A pane that does not register this long after it is ready does not take documents.
const QUEUE_GIVE_UP_MS = 30_000;
export const WAITING_NOTE = "mdb starts when the terminal shows the pane";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** The control message that opens the document of `launch`, or the stdin document. */
export function openMessage(
  launch: Launch,
  content: StdinContent | null,
  token: string | null = null,
) {
  return {
    cmd: "open" as const,
    path: content ? content.key : launch.start.openPath,
    root: launch.start.root,
    heading: launch.start.heading,
    mode: launch.replace ? ("replace" as const) : ("tab" as const),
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
): Promise<{ reply: Record<string, unknown> } | { problem: string } | null> {
  const limit = openedAt ? DAEMON_REGISTER_MS : REGISTER_TIMEOUT_MS;
  let deadline = Date.now() + limit;
  let told = false;
  while (Date.now() < deadline) {
    if (stopped()) return null;
    if (openedAt) deadline = (openedAt() ?? Date.now()) + limit;
    // While the mdb of the new pane runs, it has its own time limits: a pane can wait for its
    // size until the terminal shows it, and a ready pane can take 60s to start the daemon.
    const waiting = listWaiting().find((found) => found.token === token);
    if (waiting) deadline = Math.max(deadline, Date.now() + REGISTER_TIMEOUT_MS);
    if (waiting && stillWaits(waiting)) {
      if (!told && longWait(waiting)) {
        process.stderr.write(`mdb: ${WAITING_NOTE}\n`);
        told = true;
      }
    }
    const instance = listInstances().find((found) => found.token === token);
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
  while (Date.now() < deadline) {
    if (listInstances().some((instance) => !before.has(instance.socket) && instance.tab === tab))
      return "registered";
    const waits = listWaiting().filter((found) => found.tab === tab && found.since >= splitAt);
    if (waits.some((found) => longWait(found))) return "waiting";
    // The mdb of the pane runs and has its own time limits, for example to start the daemon.
    if (waits.length) deadline = Math.max(deadline, Date.now() + REGISTER_TIMEOUT_MS);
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
): Promise<LostDocument[]> {
  const socket = instanceSocket(process.env, paneId);
  const registered = () => listInstances().some((instance) => instance.socket === socket);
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
  const lost = (await queue?.deliverTo(socket)) ?? [];
  stopWaiting();
  return lost;
}
