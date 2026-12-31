import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  buildStamp,
  claimStart,
  connectDaemon,
  daemonSocket,
  listenDaemon,
  onMessages,
  Restarts,
  restartStart,
  send,
  takesOver,
} from "../src/core/daemon.ts";
import type { DaemonMessage } from "../src/shared/daemon-messages.ts";
import type { PaneSnapshot, StartOptions, TabSnapshot } from "../src/shared/types.ts";

let state: string;
let path: string;
const closers: (() => void)[] = [];
beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), "mdb-daemon-"));
  path = join(state, "daemon.sock");
});
afterEach(() => {
  for (const close of closers.splice(0)) close();
  rmSync(state, { recursive: true, force: true });
});

const next = (socket: Socket) =>
  new Promise<DaemonMessage>((done) => {
    const stop = onMessages(socket, (message) => {
      stop();
      done(message);
    });
  });

test("the daemon socket is in the mdb state folder", () => {
  expect(daemonSocket({ XDG_STATE_HOME: state })).toBe(join(state, "mdb", "daemon.sock"));
});

test("no daemon: connect gives null", async () => {
  expect(await connectDaemon(path)).toBeNull();
  writeFileSync(path, "");
  expect(await connectDaemon(path)).toBeNull();
});

test("a client and the daemon send messages both ways, one JSON object on each line", async () => {
  const accepted: Socket[] = [];
  const server = await listenDaemon(path, (socket) => accepted.push(socket));
  closers.push(() => server.close());
  const client = (await connectDaemon(path))!;
  closers.push(() => client.destroy());
  await expect.poll(() => accepted.length).toBe(1);

  const atDaemon = next(accepted[0]!);
  send(client, { type: "closed", code: 3 });
  expect(await atDaemon).toEqual({ type: "closed", code: 3 });

  const atClient = next(client);
  send(accepted[0]!, { type: "error", message: "a\nb" });
  expect(await atClient).toEqual({ type: "error", message: "a\nb" });
});

test("a line that is not a message is not handled, and the next message is", async () => {
  const accepted: Socket[] = [];
  const server = await listenDaemon(path, (socket) => accepted.push(socket));
  closers.push(() => server.close());
  const client = (await connectDaemon(path))!;
  closers.push(() => client.destroy());
  await expect.poll(() => accepted.length).toBe(1);

  const got: DaemonMessage[] = [];
  const unread: unknown[] = [];
  onMessages(
    accepted[0]!,
    (message) => got.push(message),
    (value) => unread.push(value),
  );
  client.write('{not json\n{"type":"later"}\n{"type":"closed","code":"3"}\n');
  client.write('{"type":"closed","code":3,"later":true}\n');
  await expect.poll(() => got).toEqual([{ type: "closed", code: 3, later: true }]);
  expect(unread).toEqual([undefined, { type: "later" }, { type: "closed", code: "3" }]);
});

test("a second daemon cannot take the socket of a running one, but takes a stale socket", async () => {
  const first = await listenDaemon(path, () => {});
  await expect(listenDaemon(path, () => {})).rejects.toThrow("already running");
  await new Promise((done) => first.close(done));
  writeFileSync(path, "");
  const second = await listenDaemon(path, () => {});
  closers.push(() => second.close());
  expect(await connectDaemon(path)).not.toBeNull();
});

test("only one CLI starts the daemon; a lock of a stopped or slow start does not block", () => {
  const first = claimStart(path);
  expect(first).not.toBeNull();
  expect(claimStart(path, process.ppid)).toBeNull();
  first!();
  expect(claimStart(path, process.ppid)).not.toBeNull();

  const deadPid = spawnSync("true").pid!;
  writeFileSync(`${path}.starting`, String(deadPid));
  expect(claimStart(path)).not.toBeNull();

  writeFileSync(`${path}.starting`, String(process.ppid));
  const old = new Date(Date.now() - 120_000);
  utimesSync(`${path}.starting`, old, old);
  expect(claimStart(path)).not.toBeNull();
});

test("a pane CLI starts the daemon again after a crash, but not after 3 crashes in 60 seconds", () => {
  const restarts = new Restarts(3, 60_000);
  expect([0, 10_000].map((at) => restarts.allow(at))).toEqual([true, true]);
  // The third crash in 60 seconds.
  expect(restarts.allow(20_000)).toBe(false);
  expect(restarts.allow(61_000)).toBe(true);
});

test("the build stamp is the time of the main bundle; only a newer build takes over", () => {
  const pkg = join(state, "pkg");
  mkdirSync(join(pkg, "dist", "main"), { recursive: true });
  writeFileSync(join(pkg, "dist", "main", "main.js"), "");
  utimesSync(join(pkg, "dist", "main", "main.js"), new Date(5_000), new Date(5_000));
  expect(buildStamp(pkg)).toBe(5_000);
  expect(buildStamp(join(state, "missing"))).toBe(0);
  expect([takesOver(5_000, 6_000), takesOver(6_000, 5_000), takesOver(5_000, 5_000)]).toEqual([
    true,
    false,
    false,
  ]);
});

test("a pane that comes back keeps its tabs, and waits for its stdin document only while a tab waits", () => {
  const start = { root: "/r", openPath: null, waitToken: "t" } as unknown as StartOptions;
  const tab = { root: "/r", finder: false, history: [], index: 0 } as unknown as TabSnapshot;
  const waiting = { version: 1, active: 0, tabs: [tab], waiting: 0 } as PaneSnapshot;
  const piped = {
    version: 1,
    active: 0,
    tabs: [tab],
    stdin: { "stdin:x": { text: "x", title: null, base: "/" } },
  } as PaneSnapshot;
  // The user closed the stdin tab and has other tabs: keep them, and do not wait again.
  const closed = { version: 1, active: 1, tabs: [tab, tab] } as PaneSnapshot;
  expect(restartStart(start, closed, false)).toEqual({
    start: { ...start, waitToken: null, snapshot: closed },
    resend: false,
  });
  // The snapshot has the document: the page must not wait for it again.
  expect(restartStart(start, piped, false)).toEqual({
    start: { ...start, waitToken: null, snapshot: piped },
    resend: false,
  });
  // A tab still waits: keep the tabs and the token, so that the sender finds the pane.
  expect(restartStart(start, waiting, false)).toEqual({
    start: { ...start, snapshot: waiting },
    resend: false,
  });
  expect(restartStart(start, null, false)).toEqual({ start, resend: false });
  // This pane CLI sent the document already: it sends it again.
  expect(restartStart(start, waiting, true)).toEqual({
    start: { ...start, snapshot: waiting },
    resend: true,
  });
  expect(restartStart(start, null, true)).toEqual({ start, resend: true });
  // A pane with no stdin document.
  const plain = { ...start, waitToken: null };
  expect(restartStart(plain, closed, false)).toEqual({
    start: { ...plain, snapshot: closed },
    resend: false,
  });
  expect(restartStart(plain, null, false)).toEqual({ start: plain, resend: false });
});
