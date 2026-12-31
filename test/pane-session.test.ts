import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  type PaneBackend,
  type PaneEvents,
  type PaneExit,
  runPaneSession,
  type SessionIo,
  type ShownPane,
} from "../src/cli/pane-session.ts";
import type { Launch } from "../src/core/args.ts";
import { sendControl, serveControl } from "../src/core/control.ts";
import { panePaths } from "../src/core/pane-paths.ts";
import { registerInstance } from "../src/core/registry.ts";
import type { ResumeState } from "../src/core/resume.ts";
import { listWaiting } from "../src/core/waiting.ts";
import type { OpenMessage } from "../src/shared/control-messages.ts";
import type { PaneSnapshot, StartOptions } from "../src/shared/types.ts";

let state: string;
let env: NodeJS.ProcessEnv;
let warned: string[];
const cleanups: (() => void)[] = [];
beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), "mdb-session-"));
  env = { XDG_STATE_HOME: state };
  warned = [];
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  rmSync(state, { recursive: true, force: true });
});

// The id of the pane is the process id of the command, and a record must name a process that runs.
const PANE = String(process.pid);
const paths = () => panePaths(PANE, env);

const launch = (over: Partial<Launch["start"]> = {}): Launch => ({
  start: {
    root: "/r",
    openPath: "/r/a.md",
    background: "transparent",
    heading: null,
    tab: null,
    waitToken: null,
    ...over,
  },
  split: null,
  size: null,
  fresh: false,
  replace: false,
  stdin: false,
  title: null,
  pathGiven: true,
  render: { fps: null, frames: null, present: null },
  resume: null,
});
const snapshot = { version: 1, active: 0, tabs: [] } as PaneSnapshot;
const content = { key: "stdin:x", text: "# X", title: "Notes", sentAt: 1 };
const open = (path: string): OpenMessage => ({ cmd: "open", path, heading: null, mode: "tab" });

/** A host whose pane is ready when the test says so. */
function fakeHost(tab: string | null = "w:9") {
  let ready!: () => void;
  let fail!: (error: Error) => void;
  const wait = new Promise<void>((done, reject) => {
    ready = done;
    fail = reject;
  });
  return { host: { ready: () => wait, tab: async () => tab }, ready, fail };
}

/** A backend that shows one pane, which stops when the test says so. */
function fakeBackend({ snapshots = true, result }: { snapshots?: boolean; result?: number } = {}) {
  const opens: { start: StartOptions; events: PaneEvents }[] = [];
  let stopped = false;
  let exit!: (exit: PaneExit) => void;
  const exited = new Promise<PaneExit>((done) => {
    exit = (value) => {
      stopped = true;
      done(value);
    };
  });
  const pane: ShownPane = {
    stopped: () => stopped,
    stop: vi.fn(() => exit({ code: 1 })),
    exited,
    openedAt: () => Date.now(),
  };
  const backend: PaneBackend = {
    snapshots,
    open: async (start, events) => {
      opens.push({ start, events });
      return result ?? pane;
    },
  };
  return { backend, opens, pane, exit };
}

/** The terminal starts mdb again: gives what the session asked for. */
function fakeResume() {
  const started: { token: string | null; state: ResumeState | null }[] = [];
  const save = vi.fn();
  const clear = vi.fn();
  const startResume: SessionIo["startResume"] = (_launch, token, resumed) => {
    started.push({ token, state: resumed });
    return token ? { save, clear } : null;
  };
  return { started, save, clear, startResume };
}

const io = (startResume: SessionIo["startResume"] = () => null): SessionIo => ({
  env,
  pid: process.pid,
  warn: (line) => warned.push(line),
  startResume,
});

/** The page of the pane is ready: the pane serves its control socket and writes its record. */
async function register(
  start: StartOptions,
  handle: (message: OpenMessage) => void = () => {},
  reply: () => { ok: true } | { error: string } = () => ({ ok: true }),
): Promise<void> {
  const server: Server = await serveControl(paths().socket, async (message) => {
    handle(message);
    return reply();
  });
  const record = registerInstance({ tab: start.tab, token: start.waitToken, id: PANE }, env);
  cleanups.push(() => {
    server.close();
    record.withdraw();
  });
}

const waits = () => listWaiting(env);
const noResume = { token: null, state: null };

test("the command waits for its pane, says when the pane is ready, and stops the wait when the pane registers", async () => {
  const { host, ready } = fakeHost();
  const { backend, opens, exit } = fakeBackend();
  const resume = fakeResume();
  const session = { launch: launch(), content: null, host, backend, resumed: noResume };
  const run = runPaneSession(session, io(resume.startResume));

  await expect.poll(waits).toHaveLength(1);
  expect(waits()[0]).toMatchObject({ paneId: PANE, pid: process.pid, socket: paths().queue });
  expect(waits()[0]!.ready).toBeUndefined();
  // The terminal can start again while mdb waits, so the command reports before the pane is ready.
  expect(resume.started).toHaveLength(1);
  expect(opens).toHaveLength(0);

  ready();
  await expect.poll(() => opens).toHaveLength(1);
  expect(waits()[0]).toMatchObject({ ready: true });
  expect(opens[0]!.start).toEqual({ ...launch().start, tab: "w:9", paneId: PANE });

  await register(opens[0]!.start);
  await expect.poll(waits).toEqual([]);
  await expect(sendControl(paths().queue, open("/late.md"))).rejects.toThrow();

  exit({ code: 4 });
  expect(await run).toBe(4);
  expect(warned).toEqual([]);
});

test("the tab of the launch wins over the tab of the host", async () => {
  const { host, ready } = fakeHost();
  const { backend, opens, exit } = fakeBackend();
  ready();
  const session = { launch: launch({ tab: "w:1" }), content: null, host, backend };
  const run = runPaneSession({ ...session, resumed: noResume }, io());
  await expect.poll(() => opens).toHaveLength(1);
  expect(opens[0]!.start.tab).toBe("w:1");
  expect(waits()[0]).toMatchObject({ tab: "w:1" });
  exit({ code: 0 });
  await run;
});

test("the documents that came while the pane started go to the pane when it registers, in order", async () => {
  const { host, ready } = fakeHost();
  const { backend, opens, exit } = fakeBackend();
  const session = { launch: launch(), content: null, host, backend, resumed: noResume };
  const run = runPaneSession(session, io());
  await expect.poll(waits).toHaveLength(1);
  for (const path of ["/one.md", "/two.md"])
    expect(await sendControl(paths().queue, open(path))).toMatchObject({ result: "queued" });

  ready();
  await expect.poll(() => opens).toHaveLength(1);
  const got: (string | null)[] = [];
  await register(opens[0]!.start, (message) => got.push(message.path));
  await expect.poll(() => got).toEqual(["/one.md", "/two.md"]);
  await expect.poll(waits).toEqual([]);

  exit({ code: 0 });
  expect(await run).toBe(0);
  expect(warned).toEqual([]);
});

test("the command tells which documents its pane did not open", async () => {
  const { host, ready } = fakeHost();
  const { backend, opens, exit } = fakeBackend();
  const session = { launch: launch(), content: null, host, backend, resumed: noResume };
  const run = runPaneSession(session, io());
  await expect.poll(waits).toHaveLength(1);
  await sendControl(paths().queue, open("/one.md"));
  await sendControl(paths().queue, { ...open("stdin:x"), content });
  await sendControl(paths().queue, { ...open("stdin:y"), content: { ...content, title: null } });
  ready();
  await expect.poll(() => opens).toHaveLength(1);

  // The pane stops before its page is ready.
  exit({ code: 3 });
  expect(await run).toBe(3);
  const reason = "the mdb pane closed before it started";
  expect(warned).toEqual([
    `mdb: did not open /one.md: ${reason}`,
    `mdb: did not open Notes: ${reason}`,
    `mdb: did not open stdin: ${reason}`,
  ]);
  expect(waits()).toEqual([]);
});

test("a pane that cannot open gives its exit code, and the command does not wait any more", async () => {
  const { host, ready } = fakeHost();
  const { backend } = fakeBackend({ result: 7 });
  ready();
  const session = { launch: launch(), content: null, host, backend, resumed: noResume };
  expect(await runPaneSession(session, io())).toBe(7);
  expect(waits()).toEqual([]);
  await expect(sendControl(paths().queue, open("/late.md"))).rejects.toThrow();
});

test("a host that fails ends the wait, and the pane does not open", async () => {
  const { host, fail } = fakeHost();
  const { backend, opens } = fakeBackend();
  const session = { launch: launch(), content: null, host, backend, resumed: noResume };
  const run = runPaneSession(session, io());
  await expect.poll(waits).toHaveLength(1);
  fail(new Error("no pane"));
  await expect(run).rejects.toThrow("no pane");
  expect(waits()).toEqual([]);
  expect(opens).toHaveLength(0);
});

test("the command saves each snapshot for the terminal, and clears only when the user ends mdb", async () => {
  for (const [exit, cleared] of [
    [{ code: 0, byUser: true }, 1],
    [{ code: 0, byUser: false }, 0],
    [{ code: 0 }, 0],
  ] as const) {
    const { host, ready } = fakeHost();
    const fake = fakeBackend();
    const resume = fakeResume();
    ready();
    const resumed = { token: "t0k", state: null };
    const session = { launch: launch(), content: null, host, backend: fake.backend, resumed };
    const run = runPaneSession(session, io(resume.startResume));
    await expect.poll(() => fake.opens).toHaveLength(1);
    expect(resume.started).toEqual([resumed]);
    fake.opens[0]!.events.snapshot(snapshot);
    expect(resume.save).toHaveBeenCalledWith(snapshot);
    expect(resume.clear).not.toHaveBeenCalled();
    fake.exit(exit);
    expect(await run).toBe(0);
    expect(resume.clear).toHaveBeenCalledTimes(cleared);
  }
});

test("an mdb that the terminal started again starts with the tabs of its state", async () => {
  const resumed = {
    token: "t0k",
    state: { start: launch().start, render: launch().render, snapshot },
  };
  const { host, ready } = fakeHost();
  const { backend, opens, exit } = fakeBackend();
  ready();
  const session = { launch: launch(), content: null, host, backend, resumed };
  const run = runPaneSession(session, io(fakeResume().startResume));
  await expect.poll(() => opens).toHaveLength(1);
  expect(opens[0]!.start.snapshot).toEqual(snapshot);
  exit({ code: 0 });
  await run;
});

test("a backend with no snapshots does not report to the terminal, and starts with no tabs", async () => {
  const resumed = {
    token: "t0k",
    state: { start: launch().start, render: launch().render, snapshot },
  };
  const { host, ready } = fakeHost();
  const { backend, opens, exit } = fakeBackend({ snapshots: false });
  const resume = fakeResume();
  ready();
  const session = { launch: launch(), content: null, host, backend, resumed };
  const run = runPaneSession(session, io(resume.startResume));
  await expect.poll(() => opens).toHaveLength(1);
  expect(resume.started).toEqual([]);
  expect(opens[0]!.start.snapshot).toBeUndefined();
  exit({ code: 0, byUser: true });
  expect(await run).toBe(0);
  expect(resume.clear).not.toHaveBeenCalled();
});

test("the command sends its stdin document to its pane when the pane registers", async () => {
  const resumed = {
    token: "t0k",
    state: { start: launch().start, render: launch().render, snapshot },
  };
  const { host, ready } = fakeHost();
  const { backend, opens, exit } = fakeBackend();
  ready();
  const session = { launch: launch(), content, host, backend, resumed };
  const run = runPaneSession(session, io(fakeResume().startResume));
  await expect.poll(() => opens).toHaveLength(1);
  const { start, events } = opens[0]!;
  // The pane starts with an empty tab that waits for the document, not with the tabs of before.
  expect(start).toMatchObject({ openPath: null, waitToken: expect.any(String), paneId: PANE });
  expect(start.snapshot).toBeUndefined();
  expect(events.stdinSent()).toBe(false);

  const got: OpenMessage[] = [];
  await register(start, (message) => got.push(message));
  await expect.poll(() => got).toHaveLength(1);
  expect(got[0]).toMatchObject({ path: content.key, root: "/r", content, token: start.waitToken });
  await expect.poll(() => events.stdinSent()).toBe(true);

  // The pane came back in a new daemon, and waits for the document again.
  events.resendStdin();
  await expect.poll(() => got).toHaveLength(2);
  expect(got[1]).toEqual(got[0]);

  exit({ code: 5 });
  expect(await run).toBe(5);
  expect(warned).toEqual([]);
});

test("a pane that does not take the stdin document stops, and the command fails", async () => {
  const { host, ready } = fakeHost();
  const { backend, opens, pane } = fakeBackend();
  ready();
  const session = { launch: launch(), content, host, backend, resumed: noResume };
  const run = runPaneSession(session, io());
  await expect.poll(() => opens).toHaveLength(1);
  await register(
    opens[0]!.start,
    () => {},
    () => ({ error: "no room" }),
  );
  expect(await run).toBe(1);
  expect(pane.stop).toHaveBeenCalledTimes(1);
  expect(opens[0]!.events.stdinSent()).toBe(false);
  expect(warned).toEqual(["mdb: no room"]);
});
