import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { deliverQueued, sendWhenStarted, waitForSplit } from "../src/cli/deliver.ts";
import { sendControl, serveControl } from "../src/core/control.ts";
import { queueDocuments } from "../src/core/queue.ts";
import { instanceSocket, instancesDir, registerInstance } from "../src/core/registry.ts";
import { markWaiting } from "../src/core/waiting.ts";
import type { Launch } from "../src/shared/types.ts";

let state: string;
const saved = process.env.XDG_STATE_HOME;
beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), "mdb-deliver-"));
  process.env.XDG_STATE_HOME = state;
  vi.useFakeTimers();
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (saved === undefined) delete process.env.XDG_STATE_HOME;
  else process.env.XDG_STATE_HOME = saved;
  rmSync(state, { recursive: true, force: true });
});

const launch = { start: { root: "/r", openPath: null, heading: null }, replace: false } as Launch;
const content = { key: "stdin:x", text: "# X", title: null, sentAt: 0 };

/** Tells if the promise has settled, after the timers ran. */
const settled = async (promise: Promise<unknown>) => {
  let done = false;
  void promise.then(() => (done = true));
  await vi.advanceTimersByTimeAsync(0);
  return done;
};

test("the CLI waits for a pane that is ready while its mdb starts the daemon", async () => {
  // The new pane is ready, and its mdb starts the daemon: a first start can take 60s.
  const waiting = markWaiting({ tab: "w:1", token: "t" });
  waiting.ready();
  const sent = sendWhenStarted("t", launch, content, () => false);
  await vi.advanceTimersByTimeAsync(40_000);
  expect(await settled(sent)).toBe(false);
  // The mdb of the pane stops: then the CLI gives up after its usual limit.
  waiting.withdraw();
  await vi.advanceTimersByTimeAsync(16_000);
  expect(await sent).toEqual({ problem: "mdb: mdb did not start within 15s" });
});

test("a split waits for a new pane that is ready, and gives up when its mdb stops", async () => {
  const splitAt = Date.now();
  const found = waitForSplit("w:1", new Set(), splitAt);
  const waiting = markWaiting({ tab: "w:1", token: null });
  waiting.ready();
  await vi.advanceTimersByTimeAsync(40_000);
  expect(await settled(found)).toBe(false);
  waiting.withdraw();
  await vi.advanceTimersByTimeAsync(16_000);
  expect(await found).toBeNull();
});

const open = (path: string) => ({
  cmd: "open" as const,
  path,
  heading: null,
  mode: "tab" as const,
});

/** A queue for the pane `id`, with one document in it. */
async function queueWithDocument(id: string) {
  const queue = (await queueDocuments(join(instancesDir(), `${id}.queue.sock`)))!;
  await sendControl(queue.socket, open("/a.md"));
  return queue;
}

test("the documents for a pane that stops before it starts are given as lost", async () => {
  vi.useRealTimers();
  const queue = await queueWithDocument("41");
  let stopped = false;
  let stops = 0;
  const lost = deliverQueued(
    "41",
    queue,
    () => stops++,
    () => stopped,
    null,
    200,
  );
  await new Promise((done) => setTimeout(done, 400));
  // After the give-up time, the queue takes no more documents.
  expect(stops).toBe(1);
  stopped = true;
  expect((await lost).map(({ message, reason }) => [message.path, reason])).toEqual([
    ["/a.md", "the mdb pane closed before it started"],
  ]);
});

test("a pane that registers after the give-up time still gets the kept documents", async () => {
  vi.useRealTimers();
  const queue = await queueWithDocument("42");
  const lost = deliverQueued(
    "42",
    queue,
    () => queue.close(),
    () => false,
    null,
    200,
  );
  await new Promise((done) => setTimeout(done, 400));
  const got: (string | null)[] = [];
  const server = await serveControl(instanceSocket(process.env, "42"), async (message) => {
    got.push(message.path);
    return { ok: true, heading: null, result: "tab" };
  });
  const record = registerInstance({ tab: null, token: null, id: "42" });
  expect(await lost).toEqual([]);
  expect(got).toEqual(["/a.md"]);
  record.withdraw();
  server.close();
});

test("the wait for a ready pane ends when the daemon does not show it in time", async () => {
  // The mdb of the pane waits for a daemon that does not answer: the CLI must not wait forever.
  const splitAt = Date.now();
  markWaiting({ tab: "w:1", token: "t" }).ready();
  const sent = sendWhenStarted("t", launch, content, () => false);
  await vi.advanceTimersByTimeAsync(70_000);
  expect(await settled(sent)).toBe(false);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await sent).toEqual({ problem: "mdb: mdb did not start within 15s" });
  const found = waitForSplit("w:1", new Set(), splitAt);
  await vi.advanceTimersByTimeAsync(80_000);
  expect(await found).toBeNull();
});
