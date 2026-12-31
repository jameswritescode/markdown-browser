import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { resumeProgram, startResume } from "../src/cli/resume.ts";
import type { Launch } from "../src/core/args.ts";
import { loadResume, type ResumeState, resumeDir, saveResume } from "../src/core/resume.ts";
import type { PaneSnapshot } from "../src/shared/types.ts";

const TOKEN = "dummy-token-replace-me";
const snapshot = { version: 1, active: 0, tabs: [] } as PaneSnapshot;

let dir: string;
let env: NodeJS.ProcessEnv;
let written: string[];
const write = (text: string) => void written.push(text);
const options = () => ({ env, write, program: ["mdb"] });
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mdb-cli-resume-"));
  env = { XDG_STATE_HOME: dir };
  written = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const launch = (over: Partial<Launch> = {}): Launch => ({
  start: {
    root: "/d",
    openPath: "/d/a.md",
    background: "solid",
    heading: null,
    tab: "t1",
    waitToken: "t0k",
  },
  split: null,
  size: null,
  fresh: false,
  replace: false,
  stdin: false,
  title: null,
  pathGiven: true,
  render: { fps: 30, frames: null, present: null },
  resume: null,
  ...over,
});
const started: ResumeState = {
  start: { root: "/d", openPath: "/d/a.md", background: "solid", heading: null },
  render: { fps: 30, frames: null, present: null },
};

/** The fields of a report. Fails when the report is not one sequence with a good hash. */
function read(report: string): Record<string, string> {
  expect(report.startsWith("\x1b]7577;") && report.endsWith("\x1b\\")).toBe(true);
  const body = report.slice(7, -2);
  const at = body.lastIndexOf(":mac=");
  const mac = createHash("sha256")
    .update(`${body.slice(0, at)}:${TOKEN}`)
    .digest("hex");
  expect(body.slice(at)).toBe(`:mac=${mac}`);
  return Object.fromEntries(body.split(":").map((pair) => pair.split(/=(.*)/s).slice(0, 2)));
}
const text = (base64: string) => Buffer.from(base64, "base64").toString();
const command = (report: string) => read(report).argv!.split(",").map(text);

test("with no token, mdb reports nothing", () => {
  expect(startResume(launch(), null, null, options())).toBeNull();
  expect(written).toEqual([]);
  expect(existsSync(resumeDir(env))).toBe(false);
});

test("mdb reports a short command that starts it again, and saves what it started with", () => {
  const resume = startResume(launch(), TOKEN, null, options())!;
  expect(written).toHaveLength(1);
  const report = read(written[0]!);
  expect(report.pid).toBe(String(process.pid));
  expect(Math.abs(Number(report.time) - Date.now() / 1000)).toBeLessThan(5);
  expect(text(report.cwd!)).toBe(process.cwd());
  const argv = command(written[0]!);
  expect(argv).toEqual(["mdb", "--resume", expect.stringMatching(/^[0-9a-f-]{36}$/)]);
  const id = argv[2]!;
  expect(loadResume(id, env)).toEqual(started);

  resume.save(snapshot);
  expect(loadResume(id, env)).toEqual({ ...started, snapshot });
});

test("when the user ends mdb, the terminal forgets the command and the state is removed", () => {
  const resume = startResume(launch(), TOKEN, null, options())!;
  resume.save(snapshot);
  resume.clear();
  expect(written).toHaveLength(2);
  expect(read(written[1]!)).toMatchObject({ pid: String(process.pid), clear: "1" });
  expect(read(written[1]!).argv).toBeUndefined();
  expect(readdirSync(resumeDir(env))).toEqual([]);
});

test("a resumed mdb keeps its id and its saved tabs", () => {
  saveResume("p1", { ...started, snapshot }, env);
  const resumed = loadResume("p1", env);
  const resume = startResume(launch({ resume: "p1" }), TOKEN, resumed, options())!;
  expect(command(written[0]!)).toEqual(["mdb", "--resume", "p1"]);
  expect(loadResume("p1", env)).toEqual({ ...started, snapshot });
  const next = { ...snapshot, active: 1 };
  resume.save(next);
  expect(loadResume("p1", env)).toEqual({ ...started, snapshot: next });
});

test("an id with no saved state, or a bad id, gets a new state", () => {
  startResume(launch({ resume: "p1" }), TOKEN, null, options());
  expect(command(written[0]!)).toEqual(["mdb", "--resume", "p1"]);
  expect(loadResume("p1", env)).toEqual(started);
  written = [];
  startResume(launch({ resume: "../p1" }), TOKEN, null, options());
  expect(command(written[0]!)[2]).toMatch(/^[0-9a-f-]{36}$/);
});

test("a command that is too long for a report is not reported", () => {
  const program = [`/d/${"a".repeat(2000)}/mdb`];
  expect(startResume(launch(), TOKEN, null, { ...options(), program })).toBeNull();
  expect(written).toEqual([]);
  expect(existsSync(resumeDir(env))).toBe(false);
});

test("a save that fails does not stop mdb", () => {
  env = { XDG_STATE_HOME: "/dev/null/x" };
  const resume = startResume(launch(), TOKEN, null, options())!;
  expect(written).toHaveLength(1);
  expect(() => resume.save(snapshot)).not.toThrow();
  expect(() => resume.clear()).not.toThrow();
});

test("mdb removes old states when it starts", () => {
  saveResume("old", started, env);
  const old = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
  utimesSync(join(resumeDir(env), "old.json"), old, old);
  startResume(launch(), TOKEN, null, options());
  expect(loadResume("old", env)).toBeNull();
});

test("the command is the name mdb when that name starts this mdb", () => {
  const bin = join(dir, "pkg", "bin", "mdb");
  mkdirSync(join(dir, "pkg", "bin"), { recursive: true });
  writeFileSync(bin, "#!/usr/bin/env node\n", { mode: 0o755 });
  const empty = join(dir, "empty");
  const linked = join(dir, "linked");
  const other = join(dir, "other");
  for (const folder of [empty, linked, other]) mkdirSync(folder);
  symlinkSync(bin, join(linked, "mdb"));
  writeFileSync(join(other, "mdb"), "#!/bin/sh\n", { mode: 0o755 });

  expect(resumeProgram(bin, `${empty}:${linked}`)).toEqual(["mdb"]);
  expect(resumeProgram(bin, `relative:${linked}`)).toEqual(["mdb"]);
  // A different mdb comes first on the PATH, or no mdb is there: only the path starts this mdb.
  expect(resumeProgram(bin, `${other}:${linked}`)).toEqual([bin]);
  expect(resumeProgram(bin, empty)).toEqual([bin]);
  expect(resumeProgram(bin, undefined)).toEqual([bin]);
  chmodSync(bin, 0o644);
  expect(resumeProgram(bin, empty)).toEqual([process.execPath, bin]);
});

test("the file of the mdb command has the name mdb, so that a rule of the terminal can name it", () => {
  const root = join(import.meta.dirname, "..");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    bin: Record<string, string>;
  };
  expect(pkg.bin.mdb).toBe("bin/mdb");
  expect(existsSync(join(root, pkg.bin.mdb!))).toBe(true);
});
