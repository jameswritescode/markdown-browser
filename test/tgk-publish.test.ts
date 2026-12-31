import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { PaneControl } from "../spike/sidecar/publish.ts";
import { type OpenMessage, sendControl } from "../src/core/control.ts";
import { listInstances } from "../src/core/registry.ts";

let state = "";
let env: NodeJS.ProcessEnv = {};
let control: PaneControl | null = null;

beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), "mdb-tgk-"));
  env = { XDG_STATE_HOME: state };
});
afterEach(() => {
  control?.close();
  control = null;
  rmSync(state, { recursive: true, force: true });
});

const message: OpenMessage = {
  cmd: "open",
  path: "/d/b.md",
  root: "/d",
  heading: null,
  mode: "tab",
};
const pane = { id: "41", tab: "tab-1", token: "token-1", tty: "/dev/ttys041" };

test("a tgk pane has a record like an Electron pane, and only until it closes", async () => {
  control = new PaneControl(() => {}, env);
  expect(listInstances(env)).toEqual([]);
  await control.publish(pane);
  expect(listInstances(env)).toMatchObject([
    {
      pid: process.pid,
      socket: join(state, "mdb", "instances", "41.sock"),
      tab: "tab-1",
      token: "token-1",
      tty: "/dev/ttys041",
      protocol: 2,
    },
  ]);
  // The page can load again, and then says again that it is ready.
  await control.publish(pane);
  expect(listInstances(env)).toHaveLength(1);
  control.close();
  expect(listInstances(env)).toEqual([]);
});

test("an open goes to the page, and the reply of the page goes to the command", async () => {
  const sent: { open: number; request: { path: string | null } }[] = [];
  control = new PaneControl((open) => sent.push(open), env);
  await control.publish(pane);
  const socket = listInstances(env)[0]!.socket;
  const first = sendControl(socket, message);
  const second = sendControl(socket, { ...message, path: "/d/c.md" });
  await expect.poll(() => sent.length).toBe(2);
  const numberOf = (path: string) => sent.find((open) => open.request.path === path)!.open;
  // The page can answer in a different order.
  control.opened(numberOf("/d/c.md"), { heading: false, result: "tab" });
  control.opened(numberOf("/d/b.md"), { heading: null, result: "switched" });
  expect(await first).toEqual({ ok: true, heading: null, result: "switched" });
  expect(await second).toEqual({ ok: true, heading: false, result: "tab" });
});

test("a page that cannot open the document gives the problem to the command", async () => {
  control = new PaneControl((open) => control!.opened(open.open, null, "no such tab"), env);
  await control.publish(pane);
  const socket = listInstances(env)[0]!.socket;
  expect(await sendControl(socket, message)).toEqual({ error: "no such tab" });
  expect(await sendControl(socket, { ...message, cmd: "other" } as never)).toEqual({
    error: "unknown command other",
  });
});
