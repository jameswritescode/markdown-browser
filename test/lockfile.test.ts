import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { takeLockFile } from "../src/core/lockfile.ts";

let dir: string;
let lock: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mdb-lock-"));
  lock = join(dir, "x.lock");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const deadPid = () => spawnSync("true").pid!;
const holderDead = (holder: number) =>
  !holder || spawnSync("kill", ["-0", String(holder)]).status !== 0;

test("takes a free lock, and not a lock that a live process holds", () => {
  expect(takeLockFile(lock, 10, () => false)).toBe(true);
  expect(readFileSync(lock, "utf8")).toBe("10");
  expect(takeLockFile(lock, 11, () => false)).toBe(false);
});

test("takes the lock of a process that stopped", () => {
  writeFileSync(lock, String(deadPid()));
  expect(takeLockFile(lock, 12, (holder) => holderDead(holder))).toBe(true);
  expect(readFileSync(lock, "utf8")).toBe("12");
});

test("does not remove a lock that a different process took after the stale check", () => {
  writeFileSync(lock, String(deadPid()));
  // A different new process removes the stale lock and takes it, between this check and the removal.
  const stale = (holder: number) => {
    const dead = holderDead(holder);
    writeFileSync(lock, String(process.pid));
    return dead;
  };
  expect(takeLockFile(lock, 13, stale)).toBe(false);
  expect(readFileSync(lock, "utf8")).toBe(String(process.pid));
});

test("an empty lock is a lock that a different process writes now, if it is new", () => {
  writeFileSync(lock, "");
  expect(takeLockFile(lock, 14, () => true)).toBe(false);
  const old = new Date(Date.now() - 5_000);
  utimesSync(lock, old, old);
  expect(takeLockFile(lock, 14, () => true)).toBe(true);
});

test("an old lock that does not hold a process id can be taken", () => {
  writeFileSync(lock, "not a pid");
  const old = new Date(Date.now() - 5_000);
  utimesSync(lock, old, old);
  expect(takeLockFile(lock, 15, () => true)).toBe(true);
  expect(readFileSync(lock, "utf8")).toBe("15");
});
