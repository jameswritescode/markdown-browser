import type { StartOptions } from "../shared/types.ts";
import { runDaemon } from "./daemon.ts";
import { openPane } from "./pane.tsx";
import { publishPane } from "./publish.ts";

const options = JSON.parse(process.argv[2] ?? "null") as StartOptions | { daemon: string } | null;
if (!options) throw new Error("mdb: start options missing; run mdb through bin/mdb.js");

if ("daemon" in options) void runDaemon(options.daemon);
else {
  let withdraw: (() => void) | null = null;
  openPane(options, {
    ready(pane) {
      withdraw ??= publishPane(pane, options, options.paneId);
    },
  });
  process.on("exit", () => withdraw?.());
}
