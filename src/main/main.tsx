import { openRequest, serveControl } from "../core/control.ts";
import { instanceSocket, registerInstance } from "../core/registry.ts";
import type { StartOptions } from "../shared/types.ts";
import { openPane } from "./pane.tsx";

const options = JSON.parse(process.argv[2] ?? "null") as StartOptions | null;
if (!options) throw new Error("mdb: start options missing; run mdb through bin/mdb.js");

let registered = false;

openPane(options, {
  // Register only when the page can take a message, so a caller never finds an mdb
  // that cannot open a document yet.
  ready(pane) {
    if (registered) return;
    registered = true;
    serveControl(instanceSocket(), async (message) => {
      if (message.cmd !== "open") return { error: `unknown command ${String(message.cmd)}` };
      const contents = pane.contents();
      if (!contents) return { error: "mdb has no page" };
      const request = openRequest(message);
      const result = (await contents.executeJavaScript(
        `window.mdbRemote.open(${JSON.stringify(request)})`,
      )) as { heading: boolean | null; result: string };
      return { ok: true, ...result };
    }).then(
      () => {
        const instance = registerInstance({ tab: options.tab, token: options.waitToken });
        process.on("exit", () => instance.withdraw());
      },
      (error: unknown) => process.stderr.write(`mdb: control socket: ${String(error)}\n`),
    );
  },
});
