import { join } from "node:path";
import { expect, test } from "vitest";
import { daemonSocket } from "../src/core/daemon.ts";
import { instancesDir, paneFile, panePaths, stateDir } from "../src/core/pane-paths.ts";
import { resumeDir } from "../src/core/resume.ts";

const env = { XDG_STATE_HOME: "/s" };

test("the state of mdb is under XDG_STATE_HOME, or ~/.local/state", () => {
  expect(stateDir(env)).toBe("/s/mdb");
  expect(stateDir({ HOME: "/h" })).toBe("/h/.local/state/mdb");
  expect(stateDir({ HOME: "/h", XDG_STATE_HOME: "relative" })).toBe("/h/.local/state/mdb");
  expect(instancesDir(env)).toBe("/s/mdb/instances");
  expect(daemonSocket(env)).toBe("/s/mdb/daemon.sock");
  expect(resumeDir(env)).toBe("/s/mdb/resume");
});

test("the files of a pane have the id of the pane in their names", () => {
  expect(panePaths("41", env)).toEqual({
    record: "/s/mdb/instances/41.json",
    socket: "/s/mdb/instances/41.sock",
    waiting: "/s/mdb/instances/41.waiting",
    queue: "/s/mdb/instances/41.queue.sock",
  });
});

test("the name of a file in the instance folder gives the pane and the kind of file", () => {
  for (const id of ["41", "41-2"]) {
    for (const [kind, path] of Object.entries(panePaths(id, env)))
      expect(paneFile(path)).toEqual({ id, kind });
  }
  expect(paneFile("41.queue.sock")).toEqual({ id: "41", kind: "queue" });
  expect(paneFile(join("/other", "41.sock"))).toEqual({ id: "41", kind: "socket" });
});

test("a file that mdb makes for a moment, or a different file, is not a file of a pane", () => {
  for (const name of ["41.json.7.tmp", "41.json.7.gone", "41.sock.7.gone", ".json", "41", "41.log"])
    expect(paneFile(name)).toBeNull();
});
