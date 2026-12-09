import type { Server } from "node:net";
import { type ControlReply, type OpenMessage, sendControl, serveControl } from "./control.ts";

/** A control socket that keeps the documents for a pane that has not started. */
export interface Queue {
  socket: string;
  /**
   * Gives the kept documents to the pane on `pane`, in order. A document that comes later, on a
   * connection that was already open, goes to the pane too, with the reply of the pane.
   */
  deliverTo(pane: string): Promise<void>;
  /**
   * Stops taking connections. After `deliverTo`, a connection that is open still goes to the
   * pane. Before it, a document that comes now gets an error: the pane closed before it started.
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
      await Promise.all(kept.splice(0).map((message) => forward(pane, message).catch(() => {})));
    },
    close() {
      closed = true;
      server.close();
    },
  };
}
