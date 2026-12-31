import { runDaemon } from "./daemon-host.ts";
import { openPane } from "./pane.tsx";
import { publishPane } from "./publish.ts";
import { startArgument } from "./start-argument.ts";

const options = startArgument(process.argv[2]);
if (!options) throw new Error("mdb: start options missing; run mdb through bin/mdb");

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
