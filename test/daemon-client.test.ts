import { closeSync, mkdtempSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import type { Server, Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  daemonBackend,
  openDaemonLog,
  openInDaemon,
  type RunningPane,
} from "../src/cli/daemon-client.ts";
import type { ShownPane } from "../src/cli/pane-session.ts";
import { listenDaemon, onMessages, send } from "../src/core/daemon.ts";
import type { DaemonMessage } from "../src/shared/daemon-messages.ts";
import type { PaneSnapshot, StartOptions } from "../src/shared/types.ts";

let state: string;
let path: string;
const daemons: FakeDaemon[] = [];
beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), "mdb-client-"));
  path = join(state, "daemon.sock");
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});
afterEach(async () => {
  for (const daemon of daemons.splice(0)) await daemon.crash();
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
};
const pane = { tty: "/dev/ttys999", cwd: "/r", env: {}, start, fps: null, build: 1 };
const snapshot: PaneSnapshot = { version: 1, active: 0, tabs: [] };

interface FakeDaemon {
  /** The open-pane messages that came, and the socket of each. */
  opens: { message: DaemonMessage; socket: Socket }[];
  /** Stops at once, as a crash does. */
  crash(): Promise<void>;
}

async function fakeDaemon(): Promise<FakeDaemon> {
  const opens: FakeDaemon["opens"] = [];
  const sockets: Socket[] = [];
  const server: Server = await listenDaemon(path, (socket) => {
    sockets.push(socket);
    onMessages(socket, (message) => {
      if (message.type === "open-pane") opens.push({ message, socket });
    });
  });
  const daemon: FakeDaemon = {
    opens,
    crash: () =>
      new Promise((done) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => done());
      }),
  };
  daemons.push(daemon);
  return daemon;
}

/** A start that starts a fake daemon, and counts the starts. */
function starter() {
  const started: FakeDaemon[] = [];
  return {
    started,
    start: () => {
      void fakeDaemon().then((daemon) => started.push(daemon));
      return { running: () => true };
    },
  };
}

const noStart = () => {
  throw new Error("the CLI must not start a daemon");
};

test("a pane opens in the running daemon, and exits with the code that the daemon gives", async () => {
  const daemon = await fakeDaemon();
  const running = (await openInDaemon(pane, undefined, { path, start: noStart })) as RunningPane;
  await expect.poll(() => daemon.opens.length).toBe(1);
  expect(daemon.opens[0]!.message).toMatchObject({ type: "open-pane", start, tty: pane.tty });
  expect(running.openedAt()).toBeNull();
  send(daemon.opens[0]!.socket, { type: "opened" });
  await expect.poll(() => running.openedAt()).not.toBeNull();
  send(daemon.opens[0]!.socket, { type: "closed", code: 3 });
  expect(await running.exited).toBe(3);
  expect(running.stopped()).toBe(true);
});

test("with no daemon, the CLI starts one", async () => {
  const { started, start: startOne } = starter();
  const running = (await openInDaemon(pane, undefined, { path, start: startOne })) as RunningPane;
  await expect.poll(() => started[0]?.opens.length).toBe(1);
  expect(started).toHaveLength(1);
  running.stop();
  expect(await running.exited).toBe(1);
});

test("after a crash, the pane comes back in a new daemon with its last snapshot", async () => {
  const first = await fakeDaemon();
  const { started, start: startOne } = starter();
  const running = (await openInDaemon(pane, undefined, { path, start: startOne })) as RunningPane;
  await expect.poll(() => first.opens.length).toBe(1);
  send(first.opens[0]!.socket, { type: "snapshot", snapshot });
  await new Promise((done) => setTimeout(done, 50));
  await first.crash();
  await expect.poll(() => started[0]?.opens.length).toBe(1);
  expect(started[0]!.opens[0]!.message).toMatchObject({
    type: "open-pane",
    start: { ...start, snapshot },
  });
  expect(running.stopped()).toBe(false);
  running.stop();
  expect(await running.exited).toBe(1);
});

test("after a crash, a pane whose own daemon gave way waits for the daemon of a different CLI", async () => {
  const first = await fakeDaemon();
  let starts = 0;
  // A CLI of a newer build connected first, and told the daemon to move: the daemon stopped with
  // no error before this CLI connected. The newer CLI then starts its own daemon.
  const startOne = () => {
    starts++;
    return { running: () => false, gaveWay: () => true };
  };
  const running = (await openInDaemon(pane, undefined, { path, start: startOne })) as RunningPane;
  await expect.poll(() => first.opens.length).toBe(1);
  send(first.opens[0]!.socket, { type: "opened" });
  send(first.opens[0]!.socket, { type: "snapshot", snapshot });
  await new Promise((done) => setTimeout(done, 50));
  await first.crash();
  await expect.poll(() => starts).toBe(1);
  await new Promise((done) => setTimeout(done, 300));
  expect(running.stopped()).toBe(false);
  const newer = await fakeDaemon();
  await expect.poll(() => newer.opens.length).toBe(1);
  expect(newer.opens[0]!.message).toMatchObject({ start: { ...start, snapshot } });
  expect(starts).toBe(1);
  running.stop();
  expect(await running.exited).toBe(1);
});

test("when no daemon comes after its own daemon gave way, the CLI starts a daemon again", async () => {
  const started: FakeDaemon[] = [];
  let starts = 0;
  const startOne = () => {
    if (++starts === 1) return { running: () => false, gaveWay: () => true };
    void fakeDaemon().then((daemon) => started.push(daemon));
    return { running: () => true };
  };
  const running = (await openInDaemon(pane, undefined, {
    path,
    start: startOne,
    takeoverMs: 200,
  })) as RunningPane;
  await expect.poll(() => started[0]?.opens.length).toBe(1);
  expect(starts).toBe(2);
  running.stop();
  expect(await running.exited).toBe(1);
});

test("a daemon that stops with an error ends the pane at once", async () => {
  let starts = 0;
  const startOne = () => {
    starts++;
    return { running: () => false, gaveWay: () => false };
  };
  const before = Date.now();
  expect(await openInDaemon(pane, undefined, { path, start: startOne })).toBe(1);
  expect(Date.now() - before).toBeLessThan(1000);
  expect(starts).toBe(1);
});

test("the pane closes on the 3rd daemon crash in 60 seconds", async () => {
  await fakeDaemon();
  const { started, start: startOne } = starter();
  const running = (await openInDaemon(pane, undefined, { path, start: startOne })) as RunningPane;
  for (let crash = 0; crash < 3; crash++) {
    const daemon = crash === 0 ? daemons[0]! : started[crash - 1]!;
    await expect.poll(() => daemon?.opens.length).toBe(1);
    send(daemon.opens[0]!.socket, { type: "opened" });
    await new Promise((done) => setTimeout(done, 50));
    await daemon.crash();
    if (crash < 2) await expect.poll(() => started.length).toBe(crash + 1);
  }
  expect(await running.exited).toBe(1);
  expect(started).toHaveLength(2);
  expect(process.stderr.write).toHaveBeenCalledWith("mdb: the mdb daemon stopped 3 times in 60s\n");
});

test("after a move, a pane that was open waits for the new daemon and does not start one", async () => {
  const old = await fakeDaemon();
  const running = (await openInDaemon(pane, undefined, { path, start: noStart })) as RunningPane;
  await expect.poll(() => old.opens.length).toBe(1);
  send(old.opens[0]!.socket, { type: "opened" });
  send(old.opens[0]!.socket, { type: "move" });
  await new Promise((done) => setTimeout(done, 50));
  await old.crash();
  // The CLI of the newer build starts the new daemon a little later.
  await new Promise((done) => setTimeout(done, 300));
  const newer = await fakeDaemon();
  await expect.poll(() => newer.opens.length).toBe(1);
  running.stop();
  expect(await running.exited).toBe(1);
});

test("a pane that the CLI stops while the daemon restarts does not open again", async () => {
  const first = await fakeDaemon();
  let running: RunningPane | null = null;
  const later: FakeDaemon[] = [];
  const startLate = () => {
    // The CLI stops the pane before the new daemon answers.
    running?.stop();
    setTimeout(() => void fakeDaemon().then((daemon) => later.push(daemon)), 200);
    return { running: () => true };
  };
  running = (await openInDaemon(pane, undefined, { path, start: startLate })) as RunningPane;
  await expect.poll(() => first.opens.length).toBe(1);
  await first.crash();
  expect(await running.exited).toBe(1);
  await expect.poll(() => later.length).toBe(1);
  await new Promise((done) => setTimeout(done, 100));
  expect(later[0]!.opens).toHaveLength(0);
});

/** A daemon that drops each connection before it shows the pane, as a daemon that dies does. */
async function dyingDaemon(): Promise<void> {
  const server = await listenDaemon(path, (socket) => {
    socket.destroy();
    server.close();
  });
}

test("a daemon that drops the pane before it shows it does not count as a crash", async () => {
  const first = await fakeDaemon();
  let starts = 0;
  const good: FakeDaemon[] = [];
  // The first two daemons go away at once, as a killed daemon can after a fast connect.
  const startSome = () => {
    starts++;
    if (starts <= 2) void dyingDaemon();
    else void fakeDaemon().then((daemon) => good.push(daemon));
    return { running: () => true };
  };
  const running = (await openInDaemon(pane, undefined, {
    path,
    start: startSome,
  })) as RunningPane;
  await expect.poll(() => first.opens.length).toBe(1);
  send(first.opens[0]!.socket, { type: "opened" });
  await new Promise((done) => setTimeout(done, 50));
  await first.crash();
  await expect.poll(() => good[0]?.opens.length, { timeout: 10_000 }).toBe(1);
  expect(running.stopped()).toBe(false);
  running.stop();
  expect(await running.exited).toBe(1);
}, 20_000);

test("a pane that its own daemon dropped when it gave way waits, and starts no daemon again", async () => {
  const first = await fakeDaemon();
  let starts = 0;
  let gone = false;
  // The daemon of this CLI takes the connection, but a CLI of a newer build told it to move
  // first. It quits with no error before it reads the open-pane of this CLI.
  const startOne = () => {
    starts++;
    const server = listenDaemon(path, (socket) => {
      socket.destroy();
      void server.then((it) => it.close());
      gone = true;
    });
    return { running: () => !gone, gaveWay: () => gone };
  };
  const running = (await openInDaemon(pane, undefined, { path, start: startOne })) as RunningPane;
  await expect.poll(() => first.opens.length).toBe(1);
  send(first.opens[0]!.socket, { type: "opened" });
  await new Promise((done) => setTimeout(done, 50));
  await first.crash();
  await expect.poll(() => gone).toBe(true);
  await new Promise((done) => setTimeout(done, 400));
  expect(starts).toBe(1);
  expect(running.stopped()).toBe(false);
  const newer = await fakeDaemon();
  await expect.poll(() => newer.opens.length).toBe(1);
  expect(starts).toBe(1);
  running.stop();
  expect(await running.exited).toBe(1);
});

test("a daemon that always drops the pane before it shows it stops after 10 tries", async () => {
  const startDying = () => {
    void dyingDaemon();
    return { running: () => true };
  };
  await dyingDaemon();
  const running = (await openInDaemon(pane, undefined, {
    path,
    start: startDying,
  })) as RunningPane;
  expect(await running.exited).toBe(1);
  expect(process.stderr.write).toHaveBeenCalledWith(
    "mdb: the mdb daemon stopped 10 times in 60s before it showed the pane\n",
  );
}, 20_000);

test("the CLI gets each snapshot of the pane", async () => {
  const daemon = await fakeDaemon();
  const seen: PaneSnapshot[] = [];
  const running = (await openInDaemon(pane, undefined, {
    path,
    start: noStart,
    onSnapshot: (next) => seen.push(next),
  })) as RunningPane;
  await expect.poll(() => daemon.opens.length).toBe(1);
  send(daemon.opens[0]!.socket, { type: "snapshot", snapshot });
  await expect.poll(() => seen).toEqual([snapshot]);
  running.stop();
  await running.exited;
});

test("the CLI knows when the user ended the pane", async () => {
  const daemon = await fakeDaemon();
  const ended = (await openInDaemon(pane, undefined, { path, start: noStart })) as RunningPane;
  await expect.poll(() => daemon.opens.length).toBe(1);
  expect(ended.byUser()).toBe(false);
  send(daemon.opens[0]!.socket, { type: "closed", code: 0, quit: true });
  expect(await ended.exited).toBe(0);
  expect(ended.byUser()).toBe(true);

  const lost = (await openInDaemon(pane, undefined, { path, start: noStart })) as RunningPane;
  await expect.poll(() => daemon.opens.length).toBe(2);
  send(daemon.opens[1]!.socket, { type: "closed", code: 0 });
  expect(await lost.exited).toBe(0);
  expect(lost.byUser()).toBe(false);
});

test("a daemon log over the size limit becomes daemon.log.1, and a new log starts", () => {
  const log = join(state, "daemon.log");
  const add = (text: string, max: number) => {
    const file = openDaemonLog(state, max);
    writeSync(file, text);
    closeSync(file);
  };
  add("one\n", 8);
  add("two\n", 8);
  expect(readFileSync(log, "utf8")).toBe("one\ntwo\n");
  expect(() => readFileSync(`${log}.1`)).toThrow();

  add("three\n", 8);
  expect(readFileSync(log, "utf8")).toBe("one\ntwo\nthree\n");
  add("four\n", 8);
  expect(readFileSync(`${log}.1`, "utf8")).toBe("one\ntwo\nthree\n");
  expect(readFileSync(log, "utf8")).toBe("four\n");

  writeFileSync(log, "a newer long log\n");
  add("five\n", 8);
  expect(readFileSync(`${log}.1`, "utf8")).toBe("a newer long log\n");
  expect(readFileSync(log, "utf8")).toBe("five\n");
});

test("the daemon log starts in a state folder that is not there yet", () => {
  const file = openDaemonLog(join(state, "new", "mdb"));
  writeSync(file, "one\n");
  closeSync(file);
  expect(readFileSync(join(state, "new", "mdb", "daemon.log"), "utf8")).toBe("one\n");
});

test("the daemon backend shows the pane in the daemon, and tells the session what the daemon tells", async () => {
  const daemon = await fakeDaemon();
  const { start: _start, ...settings } = pane;
  const seen: PaneSnapshot[] = [];
  const resent = vi.fn();
  const backend = daemonBackend(() => settings, { path, start: noStart });
  expect(backend.snapshots).toBe(true);
  const shown = (await backend.open(start, {
    snapshot: (next) => seen.push(next),
    stdinSent: () => true,
    resendStdin: resent,
  })) as ShownPane;
  await expect.poll(() => daemon.opens.length).toBe(1);
  expect(daemon.opens[0]!.message).toMatchObject({ type: "open-pane", start, tty: pane.tty });
  expect(shown.openedAt!()).toBeNull();
  send(daemon.opens[0]!.socket, { type: "opened" });
  await expect.poll(() => shown.openedAt!()).not.toBeNull();
  send(daemon.opens[0]!.socket, { type: "snapshot", snapshot });
  await expect.poll(() => seen).toEqual([snapshot]);
  expect(shown.stopped()).toBe(false);
  send(daemon.opens[0]!.socket, { type: "closed", code: 3, quit: true });
  expect(await shown.exited).toEqual({ code: 3, byUser: true });
  expect(shown.stopped()).toBe(true);
});

test("the daemon backend tells that a pane which the terminal took away was not ended by the user", async () => {
  const daemon = await fakeDaemon();
  const { start: _start, ...settings } = pane;
  const events = { snapshot: () => {}, stdinSent: () => false, resendStdin: () => {} };
  const backend = daemonBackend(() => settings, { path, start: noStart });
  const shown = (await backend.open(start, events)) as ShownPane;
  await expect.poll(() => daemon.opens.length).toBe(1);
  send(daemon.opens[0]!.socket, { type: "closed", code: 0 });
  expect(await shown.exited).toEqual({ code: 0, byUser: false });
});

test("the daemon backend does not open a pane that has no terminal", async () => {
  const events = { snapshot: () => {}, stdinSent: () => false, resendStdin: () => {} };
  const backend = daemonBackend(() => null, { path, start: noStart });
  expect(await backend.open(start, events)).toBe(1);
  expect(process.stderr.write).toHaveBeenCalledWith("mdb: no terminal to show mdb in\n");
});
