import { createRequire } from "node:module";
import { join } from "node:path";
import { hasDisplay } from "../core/display.ts";

/** The file of pixel with its Linux sandbox check. pixel does not export it. */
export const SANDBOX_MODULE = "dist/sandbox.js";

/**
 * The Electron of pixel, and the Chromium options that pixel's own launcher adds. The daemon has
 * no terminal, so it cannot use that launcher, and must do the same.
 */
export function electronLaunch(
  pixel: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): { binary: string; chromiumArgs: string[] } {
  const dist = join(pixel, "electron", "dist");
  if (platform === "darwin")
    return { binary: join(dist, "Electron.app", "Contents", "MacOS", "pixel"), chromiumArgs: [] };
  // With no display, Chromium on Linux reports a screen of 1x1 unless it is told otherwise.
  return {
    binary: join(dist, "pixel"),
    chromiumArgs: hasDisplay(env, platform)
      ? []
      : ["--ozone-platform=headless", "--screen-info={8192x8192}"],
  };
}

/**
 * On Linux, checks that the Chromium sandbox can run, and sets up AppArmor for it when it cannot,
 * as pixel's launcher does. Gives the problem that is left, or null.
 */
export function linuxSandboxProblem(pixel: string, binary: string): string | null {
  if (process.platform !== "linux") return null;
  const sandbox = createRequire(join(pixel, "package.json"))(`./${SANDBOX_MODULE}`) as {
    linuxSandboxError(binary: string): string | null;
    apparmorSetup(binary: string): number;
  };
  if (!sandbox.linuxSandboxError(binary)) return null;
  sandbox.apparmorSetup(binary);
  return sandbox.linuxSandboxError(binary);
}
