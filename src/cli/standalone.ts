import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { claimProfile, profileBase } from "../core/profile.ts";
import type { StartOptions } from "../shared/types.ts";
import type { PaneBackend, ShownPane } from "./pane-session.ts";
import { PACKAGE_ROOT, pixelDir } from "./paths.ts";

/**
 * The backend that shows the pane in its own Electron (MDB_DAEMON=0). It gives no snapshots, and
 * cannot tell who ended mdb. `keys` is the stdin of pixel, which reads keys from it.
 */
export function standaloneBackend(keys: "inherit" | number, env: NodeJS.ProcessEnv): PaneBackend {
  return { snapshots: false, open: async (start) => startStandalone(start, keys, env) };
}

/** Shows mdb in this pane in its own Electron, through the pixel command. */
function startStandalone(
  start: StartOptions,
  keys: "inherit" | number,
  env: NodeJS.ProcessEnv,
): ShownPane {
  // This process runs as long as mdb, so it holds the folder for mdb.
  const profile = claimProfile(profileBase());
  process.on("exit", () => profile.release());
  const child = spawn(
    process.execPath,
    [pixelBin(), PACKAGE_ROOT, "--", JSON.stringify(start), `--user-data-dir=${profile.dir}`],
    { stdio: [keys, "inherit", "inherit"], env },
  );
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, () => child.kill(signal));
  return {
    exited: new Promise((done) =>
      child.on("exit", (code, signal) => done({ code: code ?? (signal ? 128 : 0) })),
    ),
    stopped: () => child.exitCode !== null,
    stop: () => child.kill("SIGTERM"),
  };
}

function pixelBin(): string {
  const pixelPackage = JSON.parse(readFileSync(join(pixelDir(), "package.json"), "utf8")) as {
    bin: { pixel: string };
  };
  return join(pixelDir(), pixelPackage.bin.pixel);
}
