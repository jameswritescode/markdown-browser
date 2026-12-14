import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, test } from "vitest";
import { electronLaunch, SANDBOX_MODULE } from "../src/cli/electron.ts";
import { pixelDir } from "../src/cli/paths.ts";

test("the daemon starts the Electron of pixel on macOS", () => {
  expect(electronLaunch("/p", "darwin", {})).toEqual({
    binary: "/p/electron/dist/Electron.app/Contents/MacOS/pixel",
    chromiumArgs: [],
  });
});

test("the daemon starts the Electron of pixel on Linux, with no screen when there is no display", () => {
  expect(electronLaunch("/p", "linux", {})).toEqual({
    binary: "/p/electron/dist/pixel",
    chromiumArgs: ["--ozone-platform=headless", "--screen-info={8192x8192}"],
  });
  for (const env of [{ DISPLAY: ":0" }, { WAYLAND_DISPLAY: "wayland-0" }])
    expect(electronLaunch("/p", "linux", env)).toEqual({
      binary: "/p/electron/dist/pixel",
      chromiumArgs: [],
    });
});

test("pixel still has the Linux sandbox check that the daemon start uses", () => {
  // pixel does not export it: an upgrade of pixel can move it.
  const file = join(pixelDir(), SANDBOX_MODULE);
  expect(existsSync(file)).toBe(true);
  const sandbox = createRequire(import.meta.url)(file) as Record<string, unknown>;
  expect(typeof sandbox.linuxSandboxError).toBe("function");
  expect(typeof sandbox.apparmorSetup).toBe("function");
});
