import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeAll, expect, test } from "vitest";
import { sendControl } from "../../src/core/control.ts";
import { FIX } from "../helpers.ts";
import {
  commandOf,
  draws,
  isDaemonOf,
  leftovers,
  logErrors,
  type PaneRecord,
  panesIn,
  sleep,
  type Smoke,
  type SmokePane,
  startSmoke,
  stopped,
} from "./run.ts";

// The real path, as in the command of the daemon.
const ROOT = realpathSync(join(import.meta.dirname, "..", ".."));
const BIN = join(ROOT, "bin", "mdb");
const DRAW_MS = 30_000;

let smoke: Smoke;
afterEach(() => smoke?.end());

beforeAll(() => {
  if (!existsSync(join(ROOT, "dist/cli/main.js")))
    throw new Error("Run pnpm build first, or use pnpm test:smoke.");
});

/** Sends a document to the pane, as an `mdb` command does, and waits for the pane to draw it. */
async function opens(pane: SmokePane, record: PaneRecord, path: string): Promise<void> {
  const from = pane.output().length;
  const message = { cmd: "open", path, root: dirname(path), heading: null, mode: "tab" } as const;
  expect(await sendControl(record.socket, message)).toEqual({
    ok: true,
    heading: null,
    result: "tab",
  });
  expect(await draws(pane, DRAW_MS, from), "the pane draws the document").toBe(true);
}

/** The registry has only the panes, and no CLI starts a daemon. */
async function settled(state: string): Promise<void> {
  const left = () => [
    ...leftovers(state),
    ...(existsSync(join(state, "mdb", "daemon.sock.starting")) ? ["daemon.sock.starting"] : []),
  ];
  await expect.poll(left, { timeout: 10_000 }).toEqual([]);
}

test("an mdb command removes the files that the panes of stopped processes left", async () => {
  smoke = startSmoke(join(ROOT, "build", "smoke", "sweep"));
  const dir = join(smoke.state, "mdb", "instances");
  mkdirSync(dir, { recursive: true });
  const dead = spawnSync("true").pid!;
  const file = (ending: string) => join(dir, `${dead}.${ending}`);
  writeFileSync(
    file("json"),
    JSON.stringify({ pid: dead, socket: file("sock"), tab: null, token: null, startedAt: 1 }),
  );
  writeFileSync(
    file("waiting"),
    JSON.stringify({ pid: dead, tab: null, token: null, since: 1, socket: file("queue.sock") }),
  );
  writeFileSync(file("queue.sock"), "");

  const pane = smoke.pane("pane", BIN, [FIX("README.md")]);
  expect(await draws(pane, DRAW_MS), "the pane draws").toBe(true);
  const panes = await panesIn(smoke.state, 1, DRAW_MS);
  expect(panes, "the pane registers").toHaveLength(1);
  await settled(smoke.state);
  expect(existsSync(file("json")), "the record of the stopped process is gone").toBe(false);
});

test.each([
  { mode: "daemon", daemon: true },
  { mode: "standalone", daemon: false },
])(
  "a pane that the terminal closes leaves no files, and the other pane stays ($mode)",
  async ({ mode, daemon }) => {
    smoke = startSmoke(join(ROOT, "build", "smoke", `close-${mode}`));
    const closes = smoke.pane("closes", BIN, [FIX("README.md")], daemon);
    expect(await draws(closes, DRAW_MS), "the first pane draws").toBe(true);
    const [first] = await panesIn(smoke.state, 1, DRAW_MS);
    expect(first, "the first pane registers").toBeDefined();
    const stays = smoke.pane("stays", BIN, [FIX("guide/setup.md")], daemon);
    expect(await draws(stays, DRAW_MS), "the second pane draws").toBe(true);
    const both = await panesIn(smoke.state, 2, DRAW_MS);
    const second = both.find((record) => record.id !== first!.id);
    expect(second, "the second pane registers").toBeDefined();
    expect(first!.pid === second!.pid, "one process shows the two panes").toBe(daemon);

    closes.stop();
    const files = () => readdirSync(join(smoke.state, "mdb", "instances")).sort();
    await expect
      .poll(files, { timeout: 10_000 })
      .toEqual([`${second!.id}.json`, `${second!.id}.sock`]);
    if (!daemon) expect(await stopped(first!.pid, 10_000), "its Electron stops").toBe(true);
    expect(stays.alive(), "the mdb command of the other pane runs").toBe(true);
    await opens(stays, second!, FIX("guide/no-heading.md"));
    expect(logErrors(smoke.state).errors).toEqual([]);
  },
);

test("a pane comes back in a new daemon after the daemon is killed", async () => {
  smoke = startSmoke(join(ROOT, "build", "smoke", "crash"));
  const pane = smoke.pane("pane", BIN, [FIX("README.md")]);
  expect(await draws(pane, DRAW_MS), "the pane draws").toBe(true);
  const [first] = await panesIn(smoke.state, 1, DRAW_MS);
  expect(first, "the pane registers").toBeDefined();
  expect(isDaemonOf(first!.pid, smoke.state), "the daemon of this test shows the pane").toBe(true);

  process.kill(first!.pid, "SIGKILL");
  expect(await stopped(first!.pid, 10_000), "the daemon stops").toBe(true);
  // The output file gets the last bytes of the killed daemon. The mdb command waits for the same
  // time before it starts a new daemon, so the new daemon does not draw yet.
  await sleep(100);
  const from = pane.output().length;

  expect(await draws(pane, DRAW_MS, from), "the pane draws again").toBe(true);
  const [again] = await panesIn(smoke.state, 1, DRAW_MS, first!.pid);
  expect(again?.id, "the pane keeps its id").toBe(first!.id);
  expect(isDaemonOf(again!.pid, smoke.state), "a new daemon shows the pane").toBe(true);
  expect(pane.alive(), "the mdb command of the pane runs").toBe(true);
  await opens(pane, again!, FIX("guide/setup.md"));
  await settled(smoke.state);
  expect(logErrors(smoke.state).errors).toEqual([]);
});

test("the panes move to the daemon of a newer build", async () => {
  smoke = startSmoke(join(ROOT, "build", "smoke", "upgrade"));
  // A copy of the build, with a newer build stamp. It is in the repository, so that it finds
  // the packages of the repository.
  const newer = join(ROOT, "build", "smoke", "upgrade", "newer");
  for (const part of ["bin", "dist", "package.json"])
    cpSync(join(ROOT, part), join(newer, part), { recursive: true });
  const bundle = join("dist", "main", "main.js");
  const later = new Date(statSync(join(ROOT, bundle)).mtimeMs + 1000);
  utimesSync(join(newer, bundle), later, later);

  const one = smoke.pane("one", BIN, [FIX("README.md")]);
  expect(await draws(one, DRAW_MS), "the first pane draws").toBe(true);
  const [first] = await panesIn(smoke.state, 1, DRAW_MS);
  expect(first, "the first pane registers").toBeDefined();
  expect(commandOf(first!.pid), "the daemon has the build of the repository").toContain(
    join(ROOT, bundle),
  );
  const from = one.output().length;

  const two = smoke.pane("two", join(newer, "bin", "mdb"), [FIX("guide/setup.md")]);
  const moved = await panesIn(smoke.state, 2, DRAW_MS, first!.pid);
  expect(
    moved.map((record) => record.id),
    "the first pane keeps its id",
  ).toContain(first!.id);
  expect(new Set(moved.map((record) => record.pid)).size, "one daemon shows the panes").toBe(1);
  expect(commandOf(moved[0]!.pid), "the daemon has the newer build").toContain(join(newer, bundle));
  expect(await stopped(first!.pid, 10_000), "the old daemon stops").toBe(true);
  expect(await draws(one, DRAW_MS, from), "the first pane draws again").toBe(true);
  expect(await draws(two, DRAW_MS), "the second pane draws").toBe(true);
  expect([one.alive(), two.alive()], "the mdb commands of the panes run").toEqual([true, true]);
  await opens(
    one,
    moved.find((record) => record.id === first!.id)!,
    FIX("guide/no-heading.md"),
  );
  await settled(smoke.state);
  expect(logErrors(smoke.state).errors).toEqual([]);
});
