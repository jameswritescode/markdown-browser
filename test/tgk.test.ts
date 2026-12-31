import { expect, test } from "vitest";
import { tgkCommand, usesTgk } from "../src/cli/tgk.ts";
import type { StartOptions } from "../src/shared/types.ts";

const start = { root: "/d", openPath: "/d/a.md" } as StartOptions;
const none = { fps: null, frames: null, present: null };
const HOST = "/pkg/spike/tgk-host/target/release/mdb-tgk-host";
const PAGE = "/pkg/spike/build/page/index.html";
const MANIFEST = "/pkg/spike/runtime/manifest.json";
const LADYBIRD = "/pkg/spike/runtime/Ladybird.app/Contents/MacOS/tgk-ladybird-host";
const files = (...present: string[]) => ({
  exists: (path: string) => present.includes(path),
  read: (path: string) => {
    if (path !== MANIFEST || !present.includes(path)) throw new Error("no file");
    return JSON.stringify({ host: "Ladybird.app/Contents/MacOS/tgk-ladybird-host" });
  },
});

test("only MDB_ENGINE=tgk selects the tgk engine", () => {
  expect(usesTgk({ MDB_ENGINE: "tgk" })).toBe(true);
  expect(usesTgk({})).toBe(false);
  expect(usesTgk({ MDB_ENGINE: "" })).toBe(false);
  expect(usesTgk({ MDB_ENGINE: "pixel" })).toBe(false);
});

test("the tgk command starts the host of the spike with the start options", () => {
  const command = tgkCommand("/pkg", start, none, {}, files(HOST, PAGE, MANIFEST, LADYBIRD));
  expect(command).toEqual({
    binary: HOST,
    args: [JSON.stringify(start)],
    env: { MDB_SPIKE_BUILD: "/pkg/spike/build", TGK_LADYBIRD_HOST: LADYBIRD },
  });
});

test("the tgk command keeps the host and the Ladybird runtime that the user set", () => {
  const env = { MDB_TGK_HOST: "/x/host", TGK_LADYBIRD_HOST: "/x/ladybird" };
  const command = tgkCommand("/pkg", start, none, env, files("/x/host", PAGE));
  expect(command).toEqual({
    binary: "/x/host",
    args: [JSON.stringify(start)],
    env: { MDB_SPIKE_BUILD: "/pkg/spike/build" },
  });
});

test("the tgk command gives the frame rate and the frame transport to the host", () => {
  const render = { fps: 60, frames: "inline" as const, present: null };
  const command = tgkCommand("/pkg", start, render, {}, files(HOST, PAGE, MANIFEST, LADYBIRD));
  expect("env" in command && command.env).toMatchObject({
    MDB_TGK_FPS: "60",
    MDB_TGK_TRANSPORT: "inline",
  });
});

test("the tgk command tells what is not built", () => {
  const all = [HOST, PAGE, MANIFEST, LADYBIRD];
  const without = (path: string) =>
    tgkCommand("/pkg", start, none, {}, files(...all.filter((file) => file !== path)));
  expect(without(HOST)).toEqual({
    problem: `mdb: the tgk engine has no host at ${HOST}. Refer to spike/README.md`,
  });
  expect(without(PAGE)).toEqual({
    problem: "mdb: the tgk engine has no page in /pkg/spike/build. Refer to spike/README.md",
  });
  for (const file of [MANIFEST, LADYBIRD])
    expect(without(file)).toEqual({
      problem:
        "mdb: the tgk engine has no Ladybird runtime in /pkg/spike/runtime. Refer to spike/README.md",
    });
});
