import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";
import { ORPHAN_SCRIPT, openProblem, orphanProblem, rexOpenCommand } from "../src/core/open-url.ts";

const URL = "https://example.com/a?b=c";

test("in a Rex pane, Rex opens a link on the computer of the user", () => {
  expect(rexOpenCommand(URL, { REX_BLOCK: "block:B", REX_BIN_DIR: "/opt/rex/bin" })).toEqual([
    "/opt/rex/bin/rex",
    "open",
    URL,
  ]);
  expect(rexOpenCommand(URL, { REX_BLOCK: "block:B" })).toEqual(["rex", "open", URL]);
});

test("out of Rex, there is no Rex command", () => {
  expect(rexOpenCommand(URL, { TERM_PROGRAM: "ghostty" })).toBeNull();
});

test("the problem of a command that failed is the last line that it wrote", () => {
  const stderr =
    "rex open: using owl, the owner of block 1\nError: Rex.app is not accepting actions. Turn on Remote Control.\n";
  expect(openProblem(stderr)).toBe("Rex.app is not accepting actions. Turn on Remote Control.");
  expect(openProblem("rex: no such command\n\n")).toBe("rex: no such command");
  expect(openProblem("")).toBeNull();
  expect(openProblem(`Error: ${"x".repeat(500)}`)).toHaveLength(200);
});

const orphan = (...command: string[]) =>
  execFileSync("/bin/sh", ["-c", ORPHAN_SCRIPT, "sh", ...command], { encoding: "utf8" });

test("a command that runs as an orphan gives its problem, or null for success", () => {
  expect(orphanProblem(orphan("/bin/sh", "-c", "echo fine"))).toBeNull();
  expect(orphanProblem(orphan("/bin/sh", "-c", "echo 'Error: No app.' >&2; exit 3"))).toBe(
    "No app.",
  );
  expect(orphanProblem(orphan("/no/such/command"))).toMatch(/not found|No such file/);
  expect(orphanProblem("")).toBe("");
});

test("a command that runs as an orphan gets each argument as it is", () => {
  const output = orphan("/bin/echo", "https://example.com/?a=$(id)&b=`id`;'\"");
  expect(output).toBe("https://example.com/?a=$(id)&b=`id`;'\"\nexit:0\n");
});
