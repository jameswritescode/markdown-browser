import { createConnection } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { sendControl, serveControl } from "../src/core/control.ts";
import { queueDocuments } from "../src/core/queue.ts";
import type { OpenMessage } from "../src/shared/control-messages.ts";

let dir: string;
const closers: (() => void)[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mdb-queue-"));
});
afterEach(() => {
  for (const close of closers.splice(0)) close();
  rmSync(dir, { recursive: true, force: true });
});

const open = (path: string): OpenMessage => ({ cmd: "open", path, heading: null, mode: "tab" });

async function fakePane() {
  const got: (string | null)[] = [];
  const socket = join(dir, "pane.sock");
  const server = await serveControl(socket, async (message) => {
    got.push(message.path);
    return { ok: true, heading: null, result: "tab" };
  });
  closers.push(() => server.close());
  return { socket, got };
}

test("keeps documents until the pane starts, then gives them to the pane in order", async () => {
  const queue = (await queueDocuments(join(dir, "q.sock")))!;
  closers.push(() => queue.close());
  expect(await sendControl(queue.socket, open("/a.md"))).toMatchObject({ result: "queued" });
  expect(await sendControl(queue.socket, open("/b.md"))).toMatchObject({ result: "queued" });
  const pane = await fakePane();
  await queue.deliverTo(pane.socket);
  expect(pane.got).toEqual(["/a.md", "/b.md"]);
});

test("a document that comes on an open connection after the delivery goes to the pane", async () => {
  const queue = (await queueDocuments(join(dir, "q.sock")))!;
  closers.push(() => queue.close());
  // Connected before the delivery, but the message comes after it.
  const late = createConnection(queue.socket);
  await new Promise((done) => late.once("connect", done));
  const pane = await fakePane();
  await queue.deliverTo(pane.socket);
  const reply = new Promise<string>((done) => late.once("data", (data) => done(String(data))));
  late.write(`${JSON.stringify(open("/late.md"))}\n`);
  expect(JSON.parse(await reply)).toMatchObject({ ok: true, result: "tab" });
  expect(pane.got).toEqual(["/late.md"]);
  late.destroy();
});

test("a queue that closes before its pane starts keeps its documents for a pane that starts late", async () => {
  const queue = (await queueDocuments(join(dir, "q.sock")))!;
  expect(await sendControl(queue.socket, open("/a.md"))).toMatchObject({ result: "queued" });
  queue.close();
  // A later mdb command cannot connect, so it uses a different pane.
  await expect(sendControl(queue.socket, open("/b.md"))).rejects.toThrow();
  expect(queue.kept().map((message) => message.path)).toEqual(["/a.md"]);
  const pane = await fakePane();
  expect(await queue.deliverTo(pane.socket)).toEqual([]);
  expect(pane.got).toEqual(["/a.md"]);
  expect(queue.kept()).toEqual([]);
});

test("the delivery gives the documents that the pane did not take, with the reason", async () => {
  const queue = (await queueDocuments(join(dir, "q.sock")))!;
  closers.push(() => queue.close());
  await sendControl(queue.socket, open("/a.md"));
  await sendControl(queue.socket, open("/b.md"));
  const socket = join(dir, "picky.sock");
  const server = await serveControl(socket, async (message) =>
    message.path === "/b.md"
      ? { error: "no such file" }
      : { ok: true, heading: null, result: "tab" },
  );
  closers.push(() => server.close());
  const lost = await queue.deliverTo(socket);
  expect(lost.map(({ message, reason }) => [message.path, reason])).toEqual([
    ["/b.md", "no such file"],
  ]);
});
