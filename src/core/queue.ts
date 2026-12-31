import type { Server } from "node:net";
import type { ControlReply, OpenMessage } from "../shared/control-messages.ts";
import { sendControl, serveControl } from "./control.ts";

/** A document that the pane did not take, and why. */
export interface LostDocument {
  message: OpenMessage;
  reason: string;
}

/** A control socket that keeps the documents for a pane that has not started. */
export interface Queue {
  socket: string;
  /**
   * Gives the kept documents to the pane on `pane`, in order, and gives the documents that the
   * pane did not take. A document that comes later, on a connection that was already open, goes
   * to the pane too, with the reply of the pane.
   */
  deliverTo(pane: string): Promise<LostDocument[]>;
  /** The documents that wait for the pane. */
  kept(): OpenMessage[];
  /**
   * Stops taking connections. The kept documents stay, for a pane that starts late. After
   * `deliverTo`, a connection that is open still goes to the pane. Before it, a document that
   * comes on an open connection gets an error: the pane closed before it started.
   */
  close(): void;
}

export async function queueDocuments(socket: string): Promise<Queue | null> {
  const kept: OpenMessage[] = [];
  let target: string | null = null;
  let closed = false;
  // One document at a time, so that the pane opens them in the order they came.
  let chain: Promise<unknown> = Promise.resolve();
  const forward = (pane: string, message: OpenMessage): Promise<ControlReply> => {
    const sent = chain.then(() => sendControl(pane, message));
    chain = sent.catch(() => {});
    return sent;
  };
  let server: Server;
  try {
    server = await serveControl(socket, async (message) => {
      if (target) return forward(target, message);
      if (closed) return { error: "the new mdb pane closed before it started" };
      kept.push(message);
      return { ok: true, heading: null, result: "queued" };
    });
  } catch {
    return null;
  }
  return {
    socket,
    async deliverTo(pane) {
      target = pane;
      const replies = await Promise.all(
        kept.splice(0).map((message) =>
          forward(pane, message).then(
            (reply): LostDocument | null =>
              "error" in reply ? { message, reason: String(reply.error) } : null,
            (error: unknown): LostDocument => ({
              message,
              reason: error instanceof Error ? error.message : String(error),
            }),
          ),
        ),
      );
      return replies.filter((lost) => lost !== null);
    },
    kept: () => [...kept],
    close() {
      closed = true;
      server.close();
    },
  };
}
