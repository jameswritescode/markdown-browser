import { app, type WebContents } from "@zenbu-labs/pixel/electron";
import { join } from "node:path";
import { buildStamp } from "../core/daemon.ts";
import { releaseProfile } from "../core/profile.ts";
import { isStdinKey } from "../shared/stdin-key.ts";
import type { PaneSnapshot } from "../shared/types.ts";
import { Daemon } from "./daemon.ts";
import { stdinDocs } from "./ipc.ts";
import { openPane, type Pane } from "./pane.tsx";
import { publishPane } from "./publish.ts";
import { remote } from "./remote.ts";

/** Runs the daemon in this Electron process, with the panes of pixel. */
export function runDaemon(path: string): Promise<void> {
  app.dock?.hide();
  // Without a listener, Electron quits when the last window closes: here, when the last pane does.
  app.on("window-all-closed", () => {});
  return new Daemon<Pane>({
    // This file is dist/main/main.js.
    build: buildStamp(join(__dirname, "..", "..")),
    timers: {
      after(ms, run) {
        const timer = setTimeout(run, ms);
        return () => clearTimeout(timer);
      },
      every(ms, run) {
        const timer = setInterval(run, ms);
        return () => clearInterval(timer);
      },
    },
    openPane,
    publishPane,
    snapshot: (pane) => snapshotOf(pane.contents()),
    onStopSignal(run) {
      for (const signal of ["SIGTERM", "SIGHUP"] as const) process.on(signal, run);
    },
    exit() {
      releaseProfile(app.getPath("userData"));
      app.exit(0);
    },
  }).listen(path);
}

/** The snapshot of the page, with the text of its stdin documents. Null when the page has none. */
async function snapshotOf(contents: WebContents | null): Promise<PaneSnapshot | null> {
  if (!contents || contents.isDestroyed()) return null;
  try {
    const snapshot = await remote(contents).snapshot();
    if (!snapshot) return null;
    const keys = snapshot.tabs.flatMap((tab) => tab.history.map((entry) => entry.path));
    const stdin = stdinDocs(contents, keys.filter(isStdinKey));
    return Object.keys(stdin).length ? { ...snapshot, stdin } : snapshot;
  } catch {
    return null;
  }
}
