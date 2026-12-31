import { mkdtempSync, rmSync } from "node:fs";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { connectDaemon, onMessages } from "../src/core/daemon.ts";
import { Daemon, type DaemonHost, type PaneConfig, type Timers } from "../src/main/daemon.ts";
import {
  DAEMON_PROTOCOL,
  type DaemonMessage,
  type OpenPane,
} from "../src/shared/daemon-messages.ts";
import type { PaneSnapshot, StartOptions } from "../src/shared/types.ts";

const BUILD = 10;

let state: string;
let path: string;
const daemons: Daemon<FakePane>[] = [];
const sockets: Socket[] = [];
beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), "mdb-daemon-"));
  path = join(state, "daemon.sock");
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});
afterEach(() => {
  for (const socket of sockets.splice(0)) socket.destroy();
  for (const daemon of daemons.splice(0)) daemon.quit();
  vi.restoreAllMocks();
  rmSync(state, { recursive: true, force: true });
});

const start: StartOptions = {
  root: "/r",
  openPath: "/r/a.md",
  background: "transparent",
  heading: null,
  tab: null,
  waitToken: null,
  paneId: "101",
};
const snapshot: PaneSnapshot = { version: 1, active: 0, tabs: [] };
const changed: PaneSnapshot = { version: 1, active: 1, tabs: [] };

function openPane(over: Partial<OpenPane> = {}): OpenPane {
  return {
    type: "open-pane",
    protocol: DAEMON_PROTOCOL,
    tty: "/dev/ttys999",
    cwd: "/r",
    env: { TERM: "xterm-kitty" },
    start,
    fps: 30,
    build: BUILD,
    ...over,
  };
}

/** Lets the promises of the daemon settle. */
const settle = () => new Promise((done) => setImmediate(done));

/** Timers that run only when the test moves the time. */
function fakeTimers(): Timers & { advance(ms: number): void } {
  let now = 0;
  let timers: { at: number; every: number | null; run: () => void }[] = [];
  const add = (ms: number, every: number | null, run: () => void) => {
    const timer = { at: now + ms, every, run };
    timers.push(timer);
    return () => {
      timers = timers.filter((other) => other !== timer);
    };
  };
  return {
    after: (ms, run) => add(ms, null, run),
    every: (ms, run) => add(ms, ms, run),
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const next = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!next) break;
        now = next.at;
        if (next.every === null) timers = timers.filter((timer) => timer !== next);
        else next.at += next.every;
        next.run();
      }
      now = end;
    },
  };
}

/** A pane of the test, in the place of a pixel root with its page. */
interface FakePane {
  start: StartOptions;
  config: PaneConfig<FakePane>;
  stops: number;
  /** What the page gives for its snapshot. With "never", the page does not answer. */
  snapshot: PaneSnapshot | null | "never";
  /** Stops the root, as pixel does: the pane exits before `stop` returns. */
  stop(): void;
}

function fakeHost(build = BUILD) {
  const timers = fakeTimers();
  const host = {
    build,
    timers,
    panes: [] as FakePane[],
    published: [] as string[],
    withdrawn: [] as string[],
    exits: 0,
    /** How many times the daemon asked a page for its snapshot. */
    asks: 0,
    /** Sends a signal that stops the process. */
    signal: () => {},
    /** `openPane` fails with this message. */
    openFails: null as string | null,
    openPane(paneStart: StartOptions, config: PaneConfig<FakePane>): FakePane {
      if (host.openFails) throw new Error(host.openFails);
      const pane: FakePane = {
        start: paneStart,
        config,
        stops: 0,
        snapshot: null,
        stop() {
          pane.stops++;
          config.exit(0, false);
        },
      };
      host.panes.push(pane);
      return pane;
    },
    publishPane(_pane: FakePane, _start: StartOptions, id: string) {
      host.published.push(id);
      return () => host.withdrawn.push(id);
    },
    snapshot(pane: FakePane) {
      host.asks++;
      return pane.snapshot === "never"
        ? new Promise<PaneSnapshot | null>(() => {})
        : Promise.resolve(pane.snapshot);
    },
    onStopSignal(run: () => void) {
      host.signal = run;
    },
    exit() {
      host.exits++;
    },
  };
  return host satisfies DaemonHost<FakePane>;
}
type FakeHost = ReturnType<typeof fakeHost>;

async function startDaemon(host = fakeHost()): Promise<FakeHost> {
  const daemon = new Daemon<FakePane>(host);
  daemons.push(daemon);
  await daemon.listen(path);
  return host;
}

/** A connection to the daemon, as a pane CLI has. */
interface Cli {
  socket: Socket;
  messages: DaemonMessage[];
  closed: boolean;
  send(message: unknown): void;
}

async function connect(message?: unknown): Promise<Cli> {
  const socket = (await connectDaemon(path))!;
  sockets.push(socket);
  const cli: Cli = {
    socket,
    messages: [],
    closed: false,
    send: (value) => socket.write(`${JSON.stringify(value)}\n`),
  };
  onMessages(socket, (received) => cli.messages.push(received));
  socket.on("close", () => (cli.closed = true));
  if (message) cli.send(message);
  return cli;
}

/** Opens a pane, and waits until the daemon shows it. */
async function show(host: FakeHost, paneId = "101"): Promise<{ cli: Cli; pane: FakePane }> {
  const count = host.panes.length;
  const cli = await connect(openPane({ start: { ...start, paneId } }));
  await expect.poll(() => cli.messages).toEqual([{ type: "opened" }]);
  expect(host.panes).toHaveLength(count + 1);
  return { cli, pane: host.panes[count]! };
}

test("the daemon shows a pane with the terminal of the pane CLI, and answers `opened`", async () => {
  const host = await startDaemon();
  const { pane } = await show(host);
  expect(pane.start).toEqual(start);
  expect(pane.config).toMatchObject({
    tty: "/dev/ttys999",
    cwd: "/r",
    env: { TERM: "xterm-kitty" },
    fps: 30,
  });
});

test("a pane is in the registry only when its page is ready, and one time", async () => {
  const host = await startDaemon();
  const { pane } = await show(host);
  expect(host.published).toEqual([]);
  pane.config.ready(pane);
  expect(host.published).toEqual(["101"]);
  // The page loads again.
  pane.config.ready(pane);
  expect(host.published).toEqual(["101"]);
  expect(host.withdrawn).toEqual([]);
});

test("a pane CLI of an older mdb, which sends no pane id, gets an id from the daemon", async () => {
  const host = await startDaemon();
  const { paneId: _, ...old } = start;
  await connect(openPane({ start: old }));
  await connect(openPane({ start: old }));
  await expect.poll(() => host.panes.length).toBe(2);
  for (const pane of host.panes) pane.config.ready(pane);
  expect(host.published).toEqual([`${process.pid}-1`, `${process.pid}-2`]);
});

test("the pane CLI gets `closed` with `quit` when the user ended mdb", async () => {
  const host = await startDaemon();
  const { cli, pane } = await show(host);
  pane.config.ready(pane);
  pane.config.exit(0, true);
  await expect
    .poll(() => cli.messages)
    .toEqual([{ type: "opened" }, { type: "closed", code: 0, quit: true }]);
  await expect.poll(() => cli.closed).toBe(true);
  expect(host.withdrawn).toEqual(["101"]);
  expect(pane.stops).toBe(0);
});

test("the pane CLI gets `closed` with no `quit` when the root of the pane stopped", async () => {
  const host = await startDaemon();
  const { cli, pane } = await show(host);
  pane.config.ready(pane);
  pane.config.exit(129, false);
  // pixel can tell two times that a root stopped.
  pane.config.exit(1, true);
  await expect.poll(() => cli.closed).toBe(true);
  expect(cli.messages).toEqual([{ type: "opened" }, { type: "closed", code: 129 }]);
  expect(host.withdrawn).toEqual(["101"]);
});

test("the daemon stops the pane of a pane CLI that went away, and leaves the other panes", async () => {
  const host = await startDaemon();
  const gone = await show(host, "101");
  const other = await show(host, "102");
  gone.pane.config.ready(gone.pane);
  other.pane.config.ready(other.pane);
  gone.cli.socket.destroy();
  await expect.poll(() => gone.pane.stops).toBe(1);
  expect(host.withdrawn).toEqual(["101"]);
  expect(other.pane.stops).toBe(0);
  expect(other.cli.messages).toEqual([{ type: "opened" }]);
  expect(other.cli.closed).toBe(false);
});

test("a pane that closes before its page is ready has nothing in the registry", async () => {
  const host = await startDaemon();
  const { cli, pane } = await show(host);
  pane.config.exit(1, false);
  await expect.poll(() => cli.closed).toBe(true);
  pane.config.ready(pane);
  expect(host.published).toEqual([]);
  expect(host.withdrawn).toEqual([]);
});

test("the pane CLI gets a snapshot each second, only when it changed", async () => {
  const host = await startDaemon();
  const { cli, pane } = await show(host);
  pane.snapshot = snapshot;
  // The daemon does not ask a page that is not ready.
  host.timers.advance(5_000);
  expect(host.asks).toBe(0);
  pane.config.ready(pane);
  host.timers.advance(999);
  expect(host.asks).toBe(0);
  host.timers.advance(1);
  expect(host.asks).toBe(1);
  // The same snapshot.
  host.timers.advance(1_000);
  await settle();
  pane.snapshot = changed;
  host.timers.advance(1_000);
  await expect
    .poll(() => cli.messages)
    .toEqual([
      { type: "opened" },
      { type: "snapshot", snapshot },
      { type: "snapshot", snapshot: changed },
    ]);
});

test("the pane CLI gets no snapshot while the page restores one, and none after the pane closed", async () => {
  const host = await startDaemon();
  const { cli, pane } = await show(host);
  pane.config.ready(pane);
  // A page that restores a snapshot gives none.
  pane.snapshot = null;
  host.timers.advance(1_000);
  await settle();
  pane.snapshot = snapshot;
  host.timers.advance(1_000);
  await settle();
  pane.config.exit(0, true);
  pane.snapshot = changed;
  host.timers.advance(5_000);
  expect(host.asks).toBe(2);
  await expect.poll(() => cli.closed).toBe(true);
  expect(cli.messages).toEqual([
    { type: "opened" },
    { type: "snapshot", snapshot },
    { type: "closed", code: 0, quit: true },
  ]);
});

test("the daemon gives its panes to a newer build, and quits", async () => {
  const host = await startDaemon();
  const one = await show(host, "101");
  const two = await show(host, "102");
  one.pane.config.ready(one.pane);
  two.pane.config.ready(two.pane);
  one.pane.snapshot = snapshot;
  two.pane.snapshot = "never";

  const newer = await connect(openPane({ build: BUILD + 1 }));
  await expect.poll(() => newer.closed).toBe(true);
  expect(newer.messages).toEqual([{ type: "move" }]);
  expect(host.panes).toHaveLength(2);
  expect(await connectDaemon(path)).toBeNull();

  // The last snapshot, then "move".
  await expect.poll(() => one.cli.closed).toBe(true);
  expect(one.cli.messages).toEqual([
    { type: "opened" },
    { type: "snapshot", snapshot },
    { type: "move" },
  ]);
  expect(one.pane.stops).toBe(1);
  expect(host.withdrawn).toEqual(["101"]);

  // The daemon waits 500 ms for the last snapshot of a page.
  expect(two.pane.stops).toBe(0);
  expect(host.exits).toBe(0);
  host.timers.advance(499);
  await settle();
  expect(two.pane.stops).toBe(0);
  host.timers.advance(1);
  await expect.poll(() => two.cli.closed).toBe(true);
  expect(two.cli.messages).toEqual([{ type: "opened" }, { type: "move" }]);
  expect(two.pane.stops).toBe(1);
  expect(host.withdrawn).toEqual(["101", "102"]);
  expect(host.exits).toBe(1);
});

test("a daemon with no pane quits at once when a newer build comes", async () => {
  const host = await startDaemon();
  const newer = await connect(openPane({ build: BUILD + 1 }));
  await expect.poll(() => newer.closed).toBe(true);
  expect(newer.messages).toEqual([{ type: "move" }]);
  expect(host.exits).toBe(1);
});

test("a build that is not newer does not take over", async () => {
  const host = await startDaemon();
  const same = await connect(openPane({ build: BUILD }));
  const older = await connect(openPane({ build: BUILD - 1, start: { ...start, paneId: "102" } }));
  await expect.poll(() => same.messages).toEqual([{ type: "opened" }]);
  await expect.poll(() => older.messages).toEqual([{ type: "opened" }]);
  expect(host.panes).toHaveLength(2);
  expect(host.exits).toBe(0);
});

test("a daemon that gives its panes away takes no new pane", async () => {
  const host = await startDaemon();
  const { pane } = await show(host);
  pane.snapshot = "never";
  const late = await connect();
  const newer = await connect(openPane({ build: BUILD + 1 }));
  await expect.poll(() => newer.closed).toBe(true);
  late.send(openPane({ start: { ...start, paneId: "102" } }));
  await expect.poll(() => late.closed).toBe(true);
  expect(late.messages).toEqual([{ type: "move" }]);
  expect(host.panes).toHaveLength(1);
});

test("a pane that does not stop for the move still moves", async () => {
  const host = await startDaemon();
  const { cli, pane } = await show(host);
  pane.config.ready(pane);
  pane.stop = () => {
    throw new Error("no terminal");
  };
  await connect(openPane({ build: BUILD + 1 }));
  await expect.poll(() => cli.closed).toBe(true);
  expect(cli.messages).toEqual([{ type: "opened" }, { type: "move" }]);
  expect(host.withdrawn).toEqual(["101"]);
  expect(host.exits).toBe(1);
  expect(process.stderr.write).toHaveBeenCalledWith(
    "mdb: could not stop a pane for the move: Error: no terminal\n",
  );
});

test("the daemon quits 15 seconds after its last pane closed", async () => {
  const host = await startDaemon();
  const one = await show(host, "101");
  const two = await show(host, "102");
  // The time with no pane before the first one does not count.
  host.timers.advance(60_000);
  expect(host.exits).toBe(0);

  one.pane.config.exit(0, true);
  host.timers.advance(60_000);
  expect(host.exits).toBe(0);

  two.pane.config.exit(0, true);
  host.timers.advance(14_999);
  expect(host.exits).toBe(0);
  host.timers.advance(1);
  expect(host.exits).toBe(1);
});

test("a daemon that never gets a pane quits after 15 seconds", async () => {
  const host = await startDaemon();
  host.timers.advance(14_999);
  expect(host.exits).toBe(0);
  host.timers.advance(1);
  expect(host.exits).toBe(1);
});

test("a new pane stops the wait for the idle quit", async () => {
  const host = await startDaemon();
  const first = await show(host, "101");
  first.pane.config.exit(0, true);
  host.timers.advance(10_000);
  const second = await show(host, "102");
  host.timers.advance(60_000);
  expect(host.exits).toBe(0);
  second.pane.config.exit(0, true);
  host.timers.advance(14_999);
  expect(host.exits).toBe(0);
  host.timers.advance(1);
  expect(host.exits).toBe(1);
});

test("an open-pane that the daemon cannot read gets an error, and the other panes stay", async () => {
  const host = await startDaemon();
  const { cli, pane } = await show(host);
  const bad = await connect({ type: "open-pane", protocol: DAEMON_PROTOCOL, build: BUILD });
  await expect.poll(() => bad.closed).toBe(true);
  expect(bad.messages).toEqual([
    { type: "error", message: "the mdb daemon cannot read the open-pane message" },
  ]);
  expect(host.panes).toHaveLength(1);
  expect(pane.stops).toBe(0);
  expect(cli.messages).toEqual([{ type: "opened" }]);
  expect(cli.closed).toBe(false);
  expect(host.exits).toBe(0);
});

test("a line that is not an open-pane gets no answer", async () => {
  const host = await startDaemon();
  const cli = await connect({ type: "hello" });
  cli.socket.write("not json\n");
  cli.send({ type: "opened" });
  cli.send(openPane());
  await expect.poll(() => cli.messages).toEqual([{ type: "opened" }]);
  expect(host.panes).toHaveLength(1);
});

test("a pane CLI of a newer protocol and the same build gets an error", async () => {
  const host = await startDaemon();
  const cli = await connect({ type: "open-pane", protocol: DAEMON_PROTOCOL + 1, build: BUILD });
  await expect.poll(() => cli.closed).toBe(true);
  expect(cli.messages).toEqual([
    {
      type: "error",
      message: `the mdb daemon speaks protocol ${DAEMON_PROTOCOL}, not ${DAEMON_PROTOCOL + 1}`,
    },
  ]);
  expect(host.panes).toHaveLength(0);
});

test("a pane that cannot start gets the error, and the daemon goes on", async () => {
  const host = await startDaemon();
  host.openFails = "no terminal at /dev/ttys999";
  const cli = await connect(openPane());
  await expect.poll(() => cli.closed).toBe(true);
  expect(cli.messages).toEqual([{ type: "error", message: "no terminal at /dev/ttys999" }]);
  expect(host.published).toEqual([]);

  host.openFails = null;
  await show(host, "102");
  host.timers.advance(60_000);
  expect(host.exits).toBe(0);
});

test("a second daemon that finds the first on the socket quits", async () => {
  const first = await startDaemon();
  const second = await startDaemon();
  expect(second.exits).toBe(1);
  expect(process.stderr.write).toHaveBeenCalledWith(
    `mdb: an mdb daemon is already running on ${path}\n`,
  );
  expect(first.exits).toBe(0);
  await show(first);
  expect(second.panes).toHaveLength(0);
});

test("after a signal that stops the process, the pane CLIs get `closed` before the daemon quits", async () => {
  const host = await startDaemon();
  const { cli, pane } = await show(host);
  // pixel stops each root on the signal.
  host.signal();
  pane.config.exit(143, false);
  host.timers.advance(249);
  expect(host.exits).toBe(0);
  host.timers.advance(1);
  expect(host.exits).toBe(1);
  await expect.poll(() => cli.closed).toBe(true);
  expect(cli.messages).toEqual([{ type: "opened" }, { type: "closed", code: 143 }]);
});
