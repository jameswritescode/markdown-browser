import { beforeAll, expect, test, vi } from "vitest";
import {
  chooseAction,
  pixelEnv,
  isGone,
  headingWarning,
  panesInTab,
  panesToUse,
  reuseLine,
  splitCommand,
  wantsComments,
  wantsHelp,
  wantsSkill,
  wantsVersion,
} from "../src/cli/launch.ts";
import type { InstanceInfo } from "../src/core/registry.ts";
import type { Launch } from "../src/shared/types.ts";

beforeAll(() => {
  vi.stubEnv("XDG_STATE_HOME", undefined);
  vi.stubEnv("MDB_DAEMON", undefined);
  vi.stubEnv("MDB_ENGINE", undefined);
});

const launch = (over: Partial<Launch> = {}, openPath: string | null = "/d/a.md"): Launch => ({
  start: {
    root: "/d",
    openPath,
    background: "transparent",
    heading: null,
    tab: null,
    waitToken: null,
  },
  split: null,
  size: null,
  fresh: false,
  replace: false,
  stdin: false,
  title: null,
  pathGiven: openPath !== null,
  render: { fps: null, frames: null, present: null },
  resume: null,
  ...over,
});
const instance = (pid: number, tab: string | null): InstanceInfo => ({
  pid,
  socket: `/s/${pid}.sock`,
  tab,
  token: null,
  startedAt: pid,
});

test("runs in place in an interactive terminal without --split", () => {
  expect(chooseAction(launch(), { tty: true, tab: "t", instances: [instance(1, "t")] })).toEqual({
    kind: "here",
  });
});

test("splits right when there is no terminal, as in an agent's shell", () => {
  expect(chooseAction(launch(), { tty: false, tab: null, instances: [] })).toEqual({
    kind: "split",
    direction: "right",
  });
});

test("--split chooses the direction", () => {
  expect(chooseAction(launch({ split: "down" }), { tty: true, tab: null, instances: [] })).toEqual({
    kind: "split",
    direction: "down",
  });
});

test("reuses the first mdb in the same tab", () => {
  const found = [instance(3, "other"), instance(2, "t"), instance(1, "t")];
  expect(chooseAction(launch(), { tty: false, tab: "t", instances: found })).toEqual({
    kind: "reuse",
    instance: found[1],
  });
});

test("does not reuse with --new or without a known tab", () => {
  const found = [instance(1, "t")];
  const split = { kind: "split", direction: "right" };
  expect(chooseAction(launch({ fresh: true }), { tty: false, tab: "t", instances: found })).toEqual(
    split,
  );
  expect(chooseAction(launch(), { tty: false, tab: null, instances: found })).toEqual(split);
});

test("reuses the mdb pane for a folder and for stdin", () => {
  const found = [{ ...instance(1, "t"), protocol: 2 }];
  const reuse = { kind: "reuse", instance: found[0] };
  expect(chooseAction(launch({}, null), { tty: false, tab: "t", instances: found })).toEqual(reuse);
  expect(
    chooseAction(launch({ stdin: true }, null), { tty: false, tab: "t", instances: found }),
  ).toEqual(reuse);
});

test("the split command passes a wait token, with the folder as the path", () => {
  expect(splitCommand("n", "m", launch({ stdin: true }, null), null, "t0k")).toEqual([
    "n",
    "m",
    "/d",
    "--wait-token=t0k",
  ]);
});

test("with MDB_DAEMON=0, the split command gives MDB_DAEMON=0 to the new pane", () => {
  expect(
    splitCommand("n", "m", launch({ split: "right" }), null, null, { MDB_DAEMON: "0" }),
  ).toEqual(["/usr/bin/env", "MDB_DAEMON=0", "n", "m", "/d/a.md"]);
  expect(splitCommand("n", "m", launch({ split: "right" }), null, null, {})).toEqual([
    "n",
    "m",
    "/d/a.md",
  ]);
});

test("with MDB_ENGINE=tgk, the split command gives the engine to the new pane", () => {
  const command = (env: NodeJS.ProcessEnv) => splitCommand("n", "m", launch(), null, null, env);
  expect(command({ MDB_ENGINE: "tgk" })).toEqual([
    "/usr/bin/env",
    "MDB_ENGINE=tgk",
    "n",
    "m",
    "/d/a.md",
  ]);
  expect(command({ MDB_ENGINE: "tgk", XDG_STATE_HOME: "/s" }).slice(0, 3)).toEqual([
    "/usr/bin/env",
    "XDG_STATE_HOME=/s",
    "MDB_ENGINE=tgk",
  ]);
  expect(command({ MDB_ENGINE: "other" })).toEqual(["n", "m", "/d/a.md"]);
});

test("the split command gives the state folder of this mdb to the new pane", () => {
  const command = (env: NodeJS.ProcessEnv) => splitCommand("n", "m", launch(), null, null, env);
  expect(command({ XDG_STATE_HOME: "/s", MDB_DAEMON: "0" })).toEqual([
    "/usr/bin/env",
    "MDB_DAEMON=0",
    "XDG_STATE_HOME=/s",
    "n",
    "m",
    "/d/a.md",
  ]);
  expect(command({ XDG_STATE_HOME: "/s" }).slice(0, 2)).toEqual([
    "/usr/bin/env",
    "XDG_STATE_HOME=/s",
  ]);
  // mdb ignores a relative folder, so the new pane does not get it.
  expect(command({ XDG_STATE_HOME: "s" })).toEqual(["n", "m", "/d/a.md"]);
});

test("the split command starts this mdb with the same options and the tab", () => {
  const command = splitCommand(
    "/usr/bin/node",
    "/pkg/bin/mdb",
    launch({ split: "right" }, "/d/a.md"),
    "w:1",
  );
  expect(command).toEqual(["/usr/bin/node", "/pkg/bin/mdb", "/d/a.md", "--tab", "w:1"]);
  const all = launch({}, "/d/a.md");
  all.start.background = "solid";
  all.start.heading = "Open questions";
  expect(splitCommand("n", "m", all, null)).toEqual([
    "n",
    "m",
    "/d/a.md",
    "--solid",
    "--heading=Open questions",
  ]);
  expect(splitCommand("n", "m", launch({}, null), null)).toEqual(["n", "m", "/d"]);
});

test("the split command leaves out --replace, because a new pane has one tab", () => {
  expect(splitCommand("n", "m", launch({ replace: true }, "/d/a.md"), null)).toEqual([
    "n",
    "m",
    "/d/a.md",
  ]);
});

test("help is a flag, not a flag value", () => {
  expect(wantsHelp(["--help"])).toBe(true);
  expect(wantsHelp(["a.md", "-h"])).toBe(true);
  expect(wantsHelp(["a.md", "--heading", "-h"])).toBe(false);
  expect(wantsHelp(["a.md", "--heading=-h"])).toBe(false);
});

test("skill install is a command, but a folder named skill still opens", () => {
  expect(wantsSkill(["skill", "install"])).toBe(true);
  expect(wantsSkill(["skill"])).toBe(false);
  expect(wantsSkill(["docs", "install"])).toBe(false);
});

test("comments is a command, but a path to a folder named comments still opens", () => {
  expect(wantsComments(["comments"])).toBe(true);
  expect(wantsComments(["comments", "docs"])).toBe(true);
  expect(wantsComments(["./comments"])).toBe(false);
  expect(wantsComments([])).toBe(false);
});

test("version is a command and a flag, but not a flag value or a path", () => {
  expect(wantsVersion(["version"])).toBe(true);
  expect(wantsVersion(["--version"])).toBe(true);
  expect(wantsVersion(["a.md", "-v"])).toBe(true);
  expect(wantsVersion(["./version"])).toBe(false);
  expect(wantsVersion(["version", "--split", "right"])).toBe(false);
  expect(wantsVersion(["a.md", "--heading", "--version"])).toBe(false);
  expect(wantsVersion(["-", "--title", "-v"])).toBe(false);
});

test("only a missing or refusing socket counts as a gone mdb", () => {
  const coded = (code: string) => Object.assign(new Error(code), { code });
  expect(isGone(coded("ENOENT"))).toBe(true);
  expect(isGone(coded("ECONNREFUSED"))).toBe(true);
  expect(isGone(new Error("mdb did not answer"))).toBe(false);
});

test("the reuse line says what the mdb pane did", () => {
  expect(reuseLine("tab", "a.md")).toBe("mdb: opened a.md in a tab in the mdb pane");
  expect(reuseLine("switched", "a.md")).toBe("mdb: switched to a.md in the mdb pane");
  expect(reuseLine("replaced", "a.md")).toBe("mdb: showing a.md in the mdb pane");
  expect(reuseLine("updated", "Work summary")).toBe("mdb: updated Work summary in the mdb pane");
  // An mdb from before tabs replies without a result: it replaced the document.
  expect(reuseLine(undefined, "a.md")).toBe("mdb: showing a.md in the mdb pane");
  expect(reuseLine("queued", "a.md")).toBe(
    "mdb: will open a.md in the new mdb pane when the terminal shows it",
  );
});

test("an mdb from before folder and stdin tabs gets a new pane for them, not a file", () => {
  const old = [instance(1, "t")];
  const split = { kind: "split", direction: "right" };
  expect(chooseAction(launch({}, null), { tty: false, tab: "t", instances: old })).toEqual(split);
  expect(
    chooseAction(launch({ stdin: true }, null), { tty: false, tab: "t", instances: old }),
  ).toEqual(split);
  expect(chooseAction(launch(), { tty: false, tab: "t", instances: old })).toEqual({
    kind: "reuse",
    instance: old[0],
  });
});

test("a heading that matched nothing gives a warning", () => {
  expect(headingWarning({ ok: true, heading: false }, "Nope")).toBe(
    'mdb: no heading matches "Nope"',
  );
  expect(headingWarning({ ok: true, heading: true }, "Yes")).toBeNull();
  expect(headingWarning({ ok: true, heading: false }, null)).toBeNull();
});

test("the split command passes the render options to the new pane", () => {
  const drawn = launch({ render: { fps: 10, frames: "file", present: "animation" } }, "/d/a.md");
  expect(splitCommand("n", "m", drawn, null)).toEqual([
    "n",
    "m",
    "/d/a.md",
    "--fps=10",
    "--frames=file",
    "--present=animation",
  ]);
});

test("pixel gets the render options in its environment", () => {
  expect(pixelEnv({ fps: 10, frames: "file", present: "animation" })).toEqual({
    PIXEL_FPS: "10",
    TERMINAL_BROWSER_FRAMES: "file",
    TERMINAL_BROWSER_PRESENT: "animation",
  });
  expect(pixelEnv({ fps: null, frames: null, present: null })).toEqual({});
});

test("--fps, --frames, and --present take a value, so help after them is a value", () => {
  expect(wantsHelp(["--fps", "-h"])).toBe(false);
  expect(wantsHelp(["--frames", "-h"])).toBe(false);
  expect(wantsHelp(["--present", "-h"])).toBe(false);
});

test("a new pane that waits to start takes the documents of its tab, as the newest pane", () => {
  const waiting = [
    { pid: 7, tab: "t", token: null, since: 50, socket: "/s/7.queue.sock" },
    // A waiting mdb from before this change has no socket, and cannot take documents.
    { pid: 8, tab: "t", token: null, since: 60 },
  ];
  const panes = panesToUse([instance(1, "t"), instance(90, "u")], waiting);
  expect(panes.map((pane) => pane.socket)).toEqual(["/s/90.sock", "/s/7.queue.sock", "/s/1.sock"]);
  expect(chooseAction(launch(), { tty: false, tab: "t", instances: panes })).toEqual({
    kind: "reuse",
    instance: expect.objectContaining({ socket: "/s/7.queue.sock" }),
  });
});

test("a pane whose queue still has documents takes the next ones, not the registered pane", () => {
  const waiting = [{ pid: 7, tab: "t", token: null, since: 50, socket: "/s/7.queue.sock" }];
  const registered = { ...instance(99, "t"), socket: "/s/7.sock" };
  expect(panesToUse([registered, instance(1, "t")], waiting).map((pane) => pane.socket)).toEqual([
    "/s/7.queue.sock",
    "/s/1.sock",
  ]);
});

const onDevice = (pid: number, tab: string | null, tty: string): InstanceInfo => ({
  ...instance(pid, tab),
  tty,
});

test("a pane that the terminal still shows in the tab stays", () => {
  const panes = [onDevice(1, "t", "/dev/ttys001")];
  const listed = [
    { tab: "t", tty: "/dev/ttys000" },
    { tab: "t", tty: "/dev/ttys001" },
  ];
  expect(panesInTab(panes, "t", listed)).toEqual(panes);
});

test("a pane that moved to a different tab is not in the tab any more", () => {
  const listed = [
    { tab: "t", tty: "/dev/ttys000" },
    { tab: "u", tty: "/dev/ttys001" },
  ];
  expect(panesInTab([onDevice(1, "t", "/dev/ttys001")], "t", listed)).toEqual([]);
});

test("a pane that the terminal does not list is not in the tab any more", () => {
  // Rex lists only the session of the caller: the pane moved to a different session, or is gone.
  const listed = [{ tab: "t", tty: "/dev/ttys000" }];
  const other = onDevice(2, "u", "/dev/ttys002");
  expect(panesInTab([onDevice(1, "t", "/dev/ttys001"), other], "t", listed)).toEqual([other]);
});

test("a pane stays when mdb cannot tell where it is", () => {
  const panes = [onDevice(1, "t", "/dev/ttys001")];
  expect(panesInTab(panes, "t", null)).toEqual(panes);
  // The terminal does not know the device of each pane in the tab.
  expect(panesInTab(panes, "t", [{ tab: "t", tty: null }])).toEqual(panes);
  // The terminal lists no pane of the tab, not even the pane of the caller.
  expect(panesInTab(panes, "t", [{ tab: "u", tty: "/dev/ttys009" }])).toEqual(panes);
  // A record from an mdb that did not write its device.
  const old = [instance(1, "t")];
  expect(panesInTab(old, "t", [{ tab: "t", tty: "/dev/ttys000" }])).toEqual(old);
});
