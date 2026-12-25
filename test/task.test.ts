import {
  chmodSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { stampOf } from "../src/core/stamp.ts";
import { toggleTask } from "../src/core/task.ts";

const CHANGED = { ok: false, problem: "The file changed. Try again." };
const CANNOT_WRITE = { ok: false, problem: "Cannot write to the file." };

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mdb-task-"));
  file = join(dir, "doc.md");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const stamp = (path = file) => stampOf(statSync(path));
const text = (path = file) => readFileSync(path, "utf8");
const START = "- [ ] a é\n- [x] b\n- [X] c\n";
/** The offset of the character between the brackets of the box on the line of `label`. */
const at = (source: string, label: string) =>
  Buffer.byteLength(source.slice(0, source.lastIndexOf("[", source.indexOf(` ${label}`)) + 1));

test("ticks a box in place", async () => {
  writeFileSync(file, START);
  const result = await toggleTask(file, stamp(), 3, true);
  expect(result).toEqual({ ok: true, stamp: stamp() });
  expect(text()).toBe("- [x] a é\n- [x] b\n- [X] c\n");
});

test("unticks [x] and [X] with a space", async () => {
  writeFileSync(file, START);
  const first = await toggleTask(file, stamp(), at(START, "b"), false);
  if (!first.ok) throw new Error(first.problem);
  expect(await toggleTask(file, first.stamp, at(START, "c"), false)).toEqual({
    ok: true,
    stamp: stamp(),
  });
  expect(text()).toBe("- [ ] a é\n- [ ] b\n- [ ] c\n");
});

test("refuses a stale stamp", async () => {
  writeFileSync(file, "- [ ] a\n");
  const old = stamp();
  writeFileSync(file, "# New\n\n- [ ] a\n");
  expect(await toggleTask(file, old, 3, true)).toEqual(CHANGED);
  expect(text()).toBe("# New\n\n- [ ] a\n");
});

test("refuses when the bytes at the offset are not the expected box", async () => {
  const source = "- [x] a\nplain\n";
  writeFileSync(file, source);
  expect(await toggleTask(file, stamp(), 3, true)).toEqual(CHANGED);
  expect(await toggleTask(file, stamp(), 10, false)).toEqual(CHANGED);
  for (const offset of [0, -1, 1.5, 99])
    expect(await toggleTask(file, stamp(), offset, false)).toEqual(CHANGED);
  expect(text()).toBe(source);
});

test("refuses a file that it cannot write", async () => {
  writeFileSync(file, "- [ ] a\n");
  const known = stamp();
  chmodSync(file, 0o444);
  expect(await toggleTask(file, known, 3, true)).toEqual(CANNOT_WRITE);
  expect(text()).toBe("- [ ] a\n");
  expect(await toggleTask(join(dir, "none.md"), known, 3, true)).toEqual(CANNOT_WRITE);
  expect(await toggleTask("stdin:title:x", known, 3, true)).toEqual(CANNOT_WRITE);
});

test("changes the target of a symlink, and keeps the link", async () => {
  const real = join(dir, "real.md");
  const link = join(dir, "link.md");
  writeFileSync(real, "- [ ] a\n");
  symlinkSync(real, link);
  expect(await toggleTask(link, stamp(link), 3, true)).toEqual({ ok: true, stamp: stamp(link) });
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(text(real)).toBe("- [x] a\n");
});
