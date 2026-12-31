import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { instancesDir, panePaths } from "../src/core/pane-paths.ts";
import { listInstances, registerInstance } from "../src/core/registry.ts";
import { sweepPanes } from "../src/core/sweep.ts";
import { listWaiting, markWaiting } from "../src/core/waiting.ts";

let state: string;
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), "mdb-sweep-"));
  env = { XDG_STATE_HOME: state };
});
afterEach(() => rmSync(state, { recursive: true, force: true }));

test("a sweep removes all the files of the panes of stopped processes, and no other file", () => {
  const dir = instancesDir(env);
  const live = registerInstance({ tab: "w:1", token: null, id: "1" }, env);
  writeFileSync(live.socket, "");
  const mark = markWaiting({ paneId: "2", tab: "w:1", token: null }, env);
  const dead = spawnSync("true").pid!;
  const gone = panePaths(String(dead), env);
  const startedAt = Date.now() + 60_000;
  writeFileSync(
    gone.record,
    JSON.stringify({ pid: dead, socket: gone.socket, tab: null, token: null, startedAt }),
  );
  writeFileSync(gone.socket, "");
  writeFileSync(
    gone.waiting,
    JSON.stringify({ pid: dead, tab: null, token: null, since: 0, socket: gone.queue }),
  );
  writeFileSync(gone.queue, "");

  sweepPanes(env);
  expect(readdirSync(dir).sort()).toEqual(["1.json", "1.sock", "2.waiting"]);
  expect(listInstances(env)).toHaveLength(1);
  expect(listWaiting(env)).toHaveLength(1);
  mark.withdraw();
  live.withdraw();
});

test("a sweep of a state folder that is not there does nothing", () => {
  sweepPanes(env);
  expect(existsSync(instancesDir(env))).toBe(false);
  mkdirSync(instancesDir(env), { recursive: true });
  sweepPanes(env);
  expect(readdirSync(instancesDir(env))).toEqual([]);
});
