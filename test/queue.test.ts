import { createConnection } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { type OpenMessage, sendControl, serveControl } from "../src/core/control.ts";
import { queueDocuments } from "../src/core/queue.ts";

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
