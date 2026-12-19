import type { Server } from "node:net";
import { openRequest, serveControl } from "../core/control.ts";
import { instanceSocket, registerInstance } from "../core/registry.ts";
import type { StartOptions } from "../shared/types.ts";
import type { Pane } from "./pane.tsx";

/**
 * Lets an `mdb` command find the pane: serves its control socket, and writes its record. Call it
 * only when the page can take a message, so a caller never finds a pane that cannot open a
 * document yet. Returns a function that withdraws the pane.
 */
export function publishPane(pane: Pane, start: StartOptions, id = String(process.pid)): () => void {
  let server: Server | null = null;
  let withdraw: (() => void) | null = null;
  let withdrawn = false;
  serveControl(instanceSocket(process.env, id), async (message) => {
    if (message.cmd !== "open") return { error: `unknown command ${String(message.cmd)}` };
    const contents = pane.contents();
    if (!contents) return { error: "mdb has no page" };
    const request = openRequest(message);
    const result = (await contents.executeJavaScript(
      `window.mdbRemote.open(${JSON.stringify(request)})`,
    )) as { heading: boolean | null; result: string };
    return { ok: true, ...result };
  }).then(
    (listening) => {
      server = listening;
      if (withdrawn) return void listening.close();
      withdraw = registerInstance({
        tab: start.tab,
        token: start.waitToken,
        id,
        tty: pane.root.tty,
      }).withdraw;
    },
    (error: unknown) => process.stderr.write(`mdb: control socket: ${String(error)}\n`),
  );
  return () => {
    withdrawn = true;
    server?.close();
    withdraw?.();
  };
}
