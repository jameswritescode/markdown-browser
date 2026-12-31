import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { Launch } from "../src/core/args.ts";
import {
  expireResumes,
  loadResume,
  removeResume,
  type ResumeState,
  resumeDir,
  resumedLaunch,
  resumeReport,
  saveResume,
  takeResumeToken,
  validResumeId,
} from "../src/core/resume.ts";
import type { PaneSnapshot } from "../src/shared/types.ts";

// The examples of the specification, revision 0.6.
const TOKEN = "dummy-token-replace-me";
const OWNER = { pid: 74877, time: 1795543200 };
const sequence = (body: string) => `\x1b]7577;${body}\x1b\\`;

test("a report names the command in base64, and ends with the hash of the body and the token", () => {
  const argv = ["nvim", "-S", "/home/user/.local/state/nvim/sessions/8f2c1d.vim"];
  expect(resumeReport(OWNER, { argv }, TOKEN)).toBe(
    sequence(
      "pid=74877:time=1795543200:argv=bnZpbQ==,LVM=," +
        "L2hvbWUvdXNlci8ubG9jYWwvc3RhdGUvbnZpbS9zZXNzaW9ucy84ZjJjMWQudmlt" +
        ":mac=9dbb99bfb856749a87563839d7ce9062818d78cf25909db93f309e0cd3b1909b",
    ),
  );
});

test("a report can give the working folder", () => {
  expect(resumeReport(OWNER, { argv: ["lazygit"], cwd: "/home/user/src/project" }, TOKEN)).toBe(
    sequence(
      "pid=74877:time=1795543200:argv=bGF6eWdpdA==:cwd=L2hvbWUvdXNlci9zcmMvcHJvamVjdA==" +
        ":mac=35cb909805c380336efd3689a125acc774a9dec8422a1d21492ebec06ca758e1",
    ),
  );
});

test("a clear report has no command", () => {
  expect(resumeReport(OWNER, "clear", TOKEN)).toBe(
    sequence(
      "pid=74877:time=1795543200:clear=1" +
        ":mac=c30603369f98fef581a4098be889175b0c74f0641e49f8b25f4326cb38f97c93",
    ),
  );
});

test("a command that the terminal rejects gives no report", () => {
  const report = (argv: string[], cwd?: string) =>
    resumeReport(OWNER, { argv, ...(cwd !== undefined && { cwd }) }, TOKEN);
  expect(report([])).toBeNull();
  expect(report([""])).toBeNull();
  expect(report(["./run.sh"])).toBeNull();
  expect(report(["-x"])).toBeNull();
  expect(report(["nvim"], "project")).toBeNull();
  expect(report(["nvim", "a\x07b"])).toBeNull();
  expect(report(["nvim", "a\u0085b"])).toBeNull();
  expect(report(["nvim"], "/a\nb")).toBeNull();
  expect(report(Array.from({ length: 65 }, () => "a"))).toBeNull();
  expect(report(Array.from({ length: 64 }, () => "a"))).not.toBeNull();
});

test("a report is at most 2048 bytes", () => {
  const fits = (length: number) =>
    resumeReport(OWNER, { argv: ["/bin/mdb", "a".repeat(length)] }, TOKEN);
  const longest = Array.from({ length: 2048 }, (_, length) => length)
    .reverse()
    .find((length) => fits(length) !== null)!;
  expect(Buffer.byteLength(fits(longest)!)).toBeLessThanOrEqual(2048);
  expect(Buffer.byteLength(fits(longest)!)).toBeGreaterThan(2040);
  expect(fits(longest + 3)).toBeNull();
});

test("only a terminal that gives a good token resumes programs", () => {
  expect(takeResumeToken({ OSC7577_TOKEN: TOKEN })).toBe(TOKEN);
  expect(takeResumeToken({})).toBeNull();
  expect(takeResumeToken({ OSC7577_TOKEN: "short" })).toBeNull();
  expect(takeResumeToken({ OSC7577_TOKEN: `${TOKEN}:x` })).toBeNull();
  expect(takeResumeToken({ OSC7577_TOKEN: "a".repeat(65) })).toBeNull();
});

test("the token leaves the environment, so that no child process gets it", () => {
  const env: NodeJS.ProcessEnv = { OSC7577_TOKEN: TOKEN, HOME: "/h" };
  takeResumeToken(env);
  expect(env).toEqual({ HOME: "/h" });
  const bad: NodeJS.ProcessEnv = { OSC7577_TOKEN: "short" };
  takeResumeToken(bad);
  expect(bad).toEqual({});
});

let dir: string;
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mdb-resume-"));
  env = { XDG_STATE_HOME: dir };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const snapshot = {
  version: 1,
  active: 0,
  tabs: [{ root: "/d", finder: false, history: [{ path: "/d/a.md", scroll: 0.5 }], index: 0 }],
} as PaneSnapshot;
const started: ResumeState = {
  start: { root: "/d", openPath: "/d/a.md", background: "solid", heading: "Usage" },
  render: { fps: 30, frames: null, present: null },
};
const state: ResumeState = { ...started, snapshot };
const ID = "0b5c5a4e-8d0e-4c53-9d0a-0f6f6f0a1c11";
const file = (id = ID) => join(resumeDir(env), `${id}.json`);

test("a saved state loads again, and only the user can read it", () => {
  saveResume(ID, state, env);
  expect(loadResume(ID, env)).toEqual(state);
  saveResume(ID, started, env);
  expect(loadResume(ID, env)).toEqual(started);
  expect(resumeDir(env)).toBe(join(dir, "mdb", "resume"));
  expect(statSync(resumeDir(env)).mode & 0o777).toBe(0o700);
  expect(statSync(file()).mode & 0o777).toBe(0o600);
  expect(readdirSync(resumeDir(env))).toEqual([`${ID}.json`]);
});

test("a folder that other users can read becomes a folder of the user only", () => {
  mkdirSync(resumeDir(env), { recursive: true, mode: 0o755 });
  saveResume(ID, state, env);
  expect(statSync(resumeDir(env)).mode & 0o777).toBe(0o700);
});

test("a missing or bad file loads as nothing", () => {
  expect(loadResume(ID, env)).toBeNull();
  mkdirSync(resumeDir(env), { recursive: true });
  const bad = (content: unknown) => {
    writeFileSync(file(), typeof content === "string" ? content : JSON.stringify(content));
    return loadResume(ID, env);
  };
  expect(bad("{not json")).toBeNull();
  expect(bad({ version: 1 })).toBeNull();
  expect(bad({ version: 2, ...state })).toBeNull();
  expect(bad({ version: 1, ...state, start: { root: 7 } })).toBeNull();
  expect(bad({ version: 1, ...state, render: null })).toBeNull();
  expect(bad({ version: 1, ...state, snapshot: { version: 2, active: 0, tabs: [] } })).toBeNull();
  expect(
    bad({ version: 1, ...state, snapshot: { ...snapshot, tabs: [{ root: "/d" }] } }),
  ).toBeNull();
  expect(
    bad({ version: 1, ...state, render: { fps: "30", frames: null, present: null } }),
  ).toBeNull();
  expect(
    bad({ version: 1, ...state, render: { fps: 30, frames: "tape", present: null } }),
  ).toBeNull();
  expect(bad([])).toBeNull();
  expect(bad({ version: 1, ...state })).toEqual(state);
  // A newer mdb can add a field.
  expect(bad({ version: 1, ...state, later: 1 })).toEqual(state);
});

test("an id cannot name a file out of the folder", () => {
  expect(validResumeId(ID)).toBe(true);
  expect(validResumeId("../daemon")).toBe(false);
  expect(validResumeId("")).toBe(false);
  expect(validResumeId("a".repeat(65))).toBe(false);
  writeFileSync(join(dir, "outside.json"), JSON.stringify({ version: 1, ...state }));
  expect(loadResume("../../outside", env)).toBeNull();
  saveResume("../../written", state, env);
  expect(existsSync(join(dir, "written.json"))).toBe(false);
});

test("a removed state is gone", () => {
  saveResume(ID, state, env);
  removeResume(ID, env);
  expect(loadResume(ID, env)).toBeNull();
  expect(readdirSync(resumeDir(env))).toEqual([]);
  removeResume(ID, env);
});

test("a resumed mdb starts with the document and the options of the first start", () => {
  const parsed = {
    start: {
      root: "/w",
      openPath: null,
      background: "transparent",
      heading: null,
      tab: "t1",
      waitToken: null,
    },
    render: { fps: null, frames: "file", present: null },
    resume: ID,
  } as Launch;
  expect(resumedLaunch(parsed, state)).toEqual({
    start: {
      root: "/d",
      openPath: "/d/a.md",
      background: "solid",
      heading: "Usage",
      tab: "t1",
      waitToken: null,
    },
    render: { fps: 30, frames: "file", present: null },
    resume: ID,
  });
});

const DAY_MS = 24 * 60 * 60 * 1000;

test("states that were not saved or loaded for 30 days are removed", () => {
  const now = Date.now();
  const age = (id: string, days: number) => {
    saveResume(id, state, env);
    const at = new Date(now - days * DAY_MS);
    utimesSync(file(id), at, at);
  };
  age("old", 31);
  age("recent", 29);
  age("loaded", 31);
  expect(loadResume("loaded", env)).toEqual(state);
  writeFileSync(join(resumeDir(env), "half.json.123.tmp"), "{");
  const old = new Date(now - 31 * DAY_MS);
  utimesSync(join(resumeDir(env), "half.json.123.tmp"), old, old);
  expireResumes(env, now);
  expect(readdirSync(resumeDir(env)).sort()).toEqual(["loaded.json", "recent.json"]);
});

test("with no folder, there is nothing to remove", () => {
  expect(() => expireResumes(env)).not.toThrow();
});
