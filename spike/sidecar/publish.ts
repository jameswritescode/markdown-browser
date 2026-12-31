import type { Server } from "node:net";
import { type OpenRequest, openRequest, serveControl } from "../../src/core/control.ts";
import { instanceSocket, registerInstance } from "../../src/core/registry.ts";

/** An open that the page must do. The page answers with `opened` and the same number. */
export interface PageOpen {
  open: number;
  request: OpenRequest;
}

export interface PaneRecord {
  id: string;
  tab: string | null;
  token: string | null;
  tty?: string;
}

/**
 * Lets an `mdb` command find the pane, as `src/main/publish.ts` does for an Electron pane: it
 * serves the control socket and writes the record. The page is in a different process here, so
 * each open has a number.
 */
export class PaneControl {
  private readonly send: (open: PageOpen) => void;
  private readonly env: NodeJS.ProcessEnv;
  private server: Server | null = null;
  private withdraw: (() => void) | null = null;
  private published = false;
  private closed = false;
  private count = 0;
  private readonly waiting = new Map<
    number,
    { done: (result: object) => void; fail: (error: Error) => void }
  >();

  constructor(send: (open: PageOpen) => void, env: NodeJS.ProcessEnv = process.env) {
    this.send = send;
    this.env = env;
  }

  /** Call it only when the page can take a message. */
  async publish(pane: PaneRecord): Promise<void> {
    if (this.published) return;
    this.published = true;
    const server = await serveControl(instanceSocket(this.env, pane.id), async (message) => {
      if (message.cmd !== "open") return { error: `unknown command ${String(message.cmd)}` };
      const request = openRequest(message);
      const result = await new Promise<object>((done, fail) => {
        const open = ++this.count;
        this.waiting.set(open, { done, fail });
        this.send({ open, request });
      });
      return { ok: true, ...result };
    });
    if (this.closed) return void server.close();
    this.server = server;
    this.withdraw = registerInstance(pane, this.env).withdraw;
  }

  /** The answer of the page to one open. */
  opened(open: number, result: object | null, problem?: string): void {
    const waiting = this.waiting.get(open);
    if (!waiting) return;
    this.waiting.delete(open);
    if (result) waiting.done(result);
    else waiting.fail(new Error(problem ?? "mdb could not open the document"));
  }

  close(): void {
    this.closed = true;
    this.server?.close();
    this.withdraw?.();
    this.withdraw = null;
  }
}
