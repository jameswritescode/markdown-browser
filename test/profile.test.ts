import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { claimProfile, profileBase, releaseProfile } from "../src/core/profile.ts";

let appData: string;
let base: string;
beforeEach(() => {
  appData = mkdtempSync(join(tmpdir(), "mdb-profile-"));
  base = join(appData, "jamesnewton-mdb");
});
afterEach(() => rmSync(appData, { recursive: true, force: true }));

const lock = (dir: string) => join(dir, "mdb.lock");
const deadPid = () => spawnSync("true").pid!;

test("the user data folder is in the Application Support folder on macOS", () => {
  expect(profileBase({ HOME: "/h" }, "darwin")).toBe(
    "/h/Library/Application Support/jamesnewton-mdb",
  );
  expect(profileBase({ HOME: "/h" }, "linux")).toBe("/h/.config/jamesnewton-mdb");
  expect(profileBase({ HOME: "/h", XDG_CONFIG_HOME: "/c" }, "linux")).toBe("/c/jamesnewton-mdb");
});

test("the first mdb gets the base folder, and keeps it until it releases it", () => {
  const profile = claimProfile(base);
  expect(profile.dir).toBe(base);
  expect(readFileSync(lock(base), "utf8")).toBe(String(process.pid));
  profile.release();
  expect(existsSync(lock(base))).toBe(false);
  expect(existsSync(base)).toBe(true);
});

test("an mdb does not get a folder that a running mdb has", () => {
  const first = claimProfile(base);
  const second = claimProfile(base, { pid: process.ppid });
  const third = claimProfile(base, { pid: deadPid() });
  expect([first.dir, second.dir, third.dir]).toEqual([base, `${base}-2`, `${base}-3`]);
  second.release();
  expect(claimProfile(base).dir).toBe(`${base}-2`);
});

test("an mdb gets a folder whose mdb stopped without releasing it", () => {
  mkdirSync(base, { recursive: true });
  writeFileSync(lock(base), String(deadPid()));
  expect(claimProfile(base).dir).toBe(base);
  expect(readFileSync(lock(base), "utf8")).toBe(String(process.pid));
});

test("an unreadable lock does not block the folder, once it is older than a moment", () => {
  mkdirSync(base, { recursive: true });
  writeFileSync(lock(base), "");
  const old = new Date(Date.now() - 5_000);
  utimesSync(lock(base), old, old);
  expect(claimProfile(base).dir).toBe(base);
});

test("when all folders are in use, an mdb gets a new folder that release removes", () => {
  claimProfile(base, { max: 2 });
  claimProfile(base, { max: 2 });
  const extra = claimProfile(base, { max: 2 });
  expect(extra.dir).not.toMatch(/jamesnewton-mdb/);
  expect(extra.dir.startsWith(tmpdir())).toBe(true);
  expect(existsSync(extra.dir)).toBe(true);
  extra.release();
  expect(existsSync(extra.dir)).toBe(false);
});

test("a CLI can give its folder to the daemon that it starts", () => {
  const profile = claimProfile(base);
  const daemon = process.ppid;
  profile.handOver(daemon);
  expect(readFileSync(lock(base), "utf8")).toBe(String(daemon));
  expect(claimProfile(base, { pid: deadPid() }).dir).toBe(`${base}-2`);
});

test("a daemon releases the folder that it holds, and the folder stays for the next one", () => {
  const second = (claimProfile(base), claimProfile(base, { pid: process.ppid }));
  releaseProfile(second.dir, process.pid);
  expect(existsSync(lock(second.dir))).toBe(true);
  releaseProfile(second.dir, process.ppid);
  expect([existsSync(second.dir), existsSync(lock(second.dir))]).toEqual([true, false]);
  expect(claimProfile(base, { pid: deadPid() }).dir).toBe(`${base}-2`);
});

test("a daemon that got a temporary folder removes it when it releases it", () => {
  claimProfile(base, { max: 1 });
  const extra = claimProfile(base, { max: 1 });
  extra.handOver(process.ppid);
  releaseProfile(extra.dir, process.ppid);
  expect(existsSync(extra.dir)).toBe(false);
});
