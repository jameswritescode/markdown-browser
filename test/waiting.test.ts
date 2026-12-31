import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { instancesDir, panePaths } from "../src/core/pane-paths.ts";
import { listInstances } from "../src/core/registry.ts";
import {
  listWaiting,
  longWait,
  markWaiting,
  stillWaits,
  sweepWaiting,
  waitingPaneId,
} from "../src/core/waiting.ts";

let state: string;
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), "mdb-waiting-"));
  env = { XDG_STATE_HOME: state };
});
afterEach(() => rmSync(state, { recursive: true, force: true }));

test("an mdb that waits before it starts is listed as waiting, not as an instance", () => {
  const mark = markWaiting({ tab: "w:1", token: "t0k" }, env);
  expect(listWaiting(env)).toEqual([
    {
      pid: process.pid,
      paneId: String(process.pid),
      tab: "w:1",
      token: "t0k",
      since: expect.any(Number),
    },
  ]);
  expect(listInstances(env)).toEqual([]);
  mark.withdraw();
  expect(listWaiting(env)).toEqual([]);
});

test("a waiting record names its pane, and the process names the pane of an older record", () => {
  const mark = markWaiting({ paneId: "55", tab: null, token: null }, env);
  expect(existsSync(panePaths("55", env).waiting)).toBe(true);
  expect(listWaiting(env).map(waitingPaneId)).toEqual(["55"]);
  mark.ready();
  expect(listWaiting(env).map(waitingPaneId)).toEqual(["55"]);
  mark.withdraw();
  expect(existsSync(panePaths("55", env).waiting)).toBe(false);
  expect(waitingPaneId({ pid: 8 })).toBe("8");
});

test("a wait is long only after 2 seconds, because a visible pane waits for a moment", () => {
  const info = { pid: 1, tab: null, token: null, since: 10_000 };
  expect(longWait(info, 11_000)).toBe(false);
  expect(longWait(info, 12_500)).toBe(true);
});

test("a waiting record that is not one is not listed", () => {
  const dir = instancesDir(env);
  mkdirSync(dir, { recursive: true });
  const record = { pid: process.pid, tab: null, token: null, since: 5 };
  writeFileSync(join(dir, "1.waiting"), JSON.stringify({ ...record, ready: true, later: 1 }));
  writeFileSync(join(dir, "2.waiting"), JSON.stringify({ ...record, since: "now" }));
  writeFileSync(join(dir, "3.waiting"), JSON.stringify({ ...record, socket: 4 }));
  expect(listWaiting(env)).toEqual([{ ...record, ready: true, later: 1 }]);
});

test("waiting records of dead processes are not listed, and a sweep removes them", () => {
  const dir = instancesDir(env);
  const mark = markWaiting({ tab: null, token: null }, env);
  const dead = join(dir, "999999.waiting");
  writeFileSync(dead, JSON.stringify({ pid: 999999, tab: "w:1", token: null, since: 1 }));
  expect(listWaiting(env).map((info) => info.pid)).toEqual([process.pid]);
  expect(existsSync(dead)).toBe(true);
  sweepWaiting(env);
  expect(existsSync(dead)).toBe(false);
  expect(listWaiting(env).map((info) => info.pid)).toEqual([process.pid]);
  mark.withdraw();
});

test("a waiting mdb can give a socket that takes documents for it until it starts", () => {
  const mark = markWaiting({ tab: "w:1", token: null, socket: "/s/q.sock" }, env);
  expect(listWaiting(env)[0]).toMatchObject({ tab: "w:1", socket: "/s/q.sock" });
  mark.withdraw();
});

test("a pane that is ready, but not registered yet, is not a long wait", () => {
  const mark = markWaiting({ tab: "w:1", token: null, socket: "/s/q.sock" }, env);
  mark.ready();
  const [info] = listWaiting(env);
  expect(info).toMatchObject({ ready: true, socket: "/s/q.sock" });
  expect(longWait(info!, info!.since + 10_000)).toBe(false);
  mark.withdraw();
});

test("a pane that is ready does not hold back the time limit of the CLI that opened it", () => {
  const info = { pid: 1, tab: null, token: "t", since: 0 };
  expect(stillWaits(info)).toBe(true);
  expect(stillWaits({ ...info, ready: true })).toBe(false);
});

test("the queue socket of a waiting mdb that stopped is removed with its record", () => {
  const dir = instancesDir(env);
  const socket = join(dir, "1.queue.sock");
  const dead = spawnSync("true").pid!;
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${dead}.waiting`),
    JSON.stringify({ pid: dead, tab: null, token: null, since: 0, socket }),
  );
  writeFileSync(socket, "");
  expect(listWaiting(env)).toEqual([]);
  expect(existsSync(socket)).toBe(true);
  sweepWaiting(env);
  expect(existsSync(socket)).toBe(false);
});

test("a queue socket of an mdb that stopped is removed, also when its record is gone", () => {
  const dir = instancesDir(env);
  mkdirSync(dir, { recursive: true });
  const dead = spawnSync("true").pid!;
  const left = join(dir, `${dead}.queue.sock`);
  // A live mdb makes its queue socket before its record.
  const live = join(dir, `${process.pid}.queue.sock`);
  writeFileSync(left, "");
  writeFileSync(live, "");
  expect(listWaiting(env)).toEqual([]);
  expect(existsSync(left)).toBe(true);
  sweepWaiting(env);
  expect(existsSync(left)).toBe(false);
  expect(existsSync(live)).toBe(true);
});
