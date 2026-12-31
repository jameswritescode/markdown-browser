import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { changeComments, commentsDir } from "../src/core/comments.ts";
import { CommentsWatcher, DocWatcher, DocWatchers, FolderWatchers } from "../src/main/watcher.ts";

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
let watcher: { close(): void } | null = null;
afterEach(() => watcher?.close());

const twoFiles = () => {
  const dir = mkdtempSync(join(tmpdir(), "mdb-watch-"));
  const a = join(dir, "a.md");
  const b = join(dir, "b.md");
  writeFileSync(a, "a");
  writeFileSync(b, "b");
  return { a, b };
};

test("notifies on change", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "mdb-watch-")), "a.md");
  writeFileSync(path, "one");
  const seen: string[] = [];
  const watching = new DocWatcher((p) => seen.push(p));
  watcher = watching;
  watching.set(path);
  await sleep(100);
  writeFileSync(path, "two");
  await sleep(400);
  expect(seen).toContain(path);
});

test("does not notify when only the file's metadata changes", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "mdb-watch-")), "a.md");
  writeFileSync(path, "one");
  const seen: string[] = [];
  const watching = new DocWatcher((p) => seen.push(p));
  watcher = watching;
  watching.set(path);
  await sleep(100);
  // Spotlight and other macOS services change the metadata of new files.
  chmodSync(path, 0o600);
  await sleep(400);
  expect(seen).toEqual([]);
});

test("recovers after the file is deleted and created again", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "mdb-watch-")), "a.md");
  writeFileSync(path, "one");
  const seen: string[] = [];
  const watching = new DocWatcher((p) => seen.push(p));
  watcher = watching;
  watching.set(path);
  await sleep(100);
  rmSync(path);
  await sleep(1500);
  seen.length = 0;
  writeFileSync(path, "back");
  await sleep(1500);
  expect(seen).toContain(path);
});

test("DocWatchers notifies for each watched path", async () => {
  const { a, b } = twoFiles();
  const seen: string[] = [];
  const watching = new DocWatchers((p) => seen.push(p));
  watcher = watching;
  watching.set([a, b]);
  await sleep(100);
  writeFileSync(b, "b2");
  await sleep(400);
  expect(seen).toContain(b);
  expect(seen).not.toContain(a);
});

test("DocWatchers stops watching a removed path", async () => {
  const { a, b } = twoFiles();
  const seen: string[] = [];
  const watching = new DocWatchers((p) => seen.push(p));
  watcher = watching;
  watching.set([a, b]);
  watching.set([a]);
  await sleep(100);
  writeFileSync(b, "b2");
  await sleep(400);
  expect(seen).not.toContain(b);
  writeFileSync(a, "a2");
  await sleep(400);
  expect(seen).toContain(a);
});

test("FolderWatchers notifies when a markdown file appears in a watched folder", async () => {
  const root = mkdtempSync(join(tmpdir(), "mdb-folder-"));
  mkdirSync(join(root, "sub"));
  const seen: string[] = [];
  const watching = new FolderWatchers((p) => seen.push(p));
  watcher = watching;
  watching.set([root]);
  await sleep(100);
  writeFileSync(join(root, "sub", "new.md"), "# New");
  await sleep(600);
  expect(seen).toContain(root);
});

test("FolderWatchers ignores files that are not markdown", async () => {
  const root = mkdtempSync(join(tmpdir(), "mdb-folder-"));
  const seen: string[] = [];
  const watching = new FolderWatchers((p) => seen.push(p));
  watcher = watching;
  watching.set([root]);
  await sleep(100);
  writeFileSync(join(root, "notes.txt"), "text");
  await sleep(600);
  expect(seen).toEqual([]);
});

test("CommentsWatcher notifies once for a burst of changes, also when there was no folder", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mdb-watch-"));
  const env = { XDG_STATE_HOME: join(dir, "state") };
  let seen = 0;
  watcher = new CommentsWatcher(commentsDir(env), () => seen++);
  await sleep(100);
  expect(seen).toBe(0);
  const add = () =>
    changeComments(
      join(dir, "a.md"),
      {
        kind: "add",
        anchor: { quote: "a", before: "", after: "", heading: null, matches: 1 },
        text: "Why?",
        draftId: null,
      },
      env,
    );
  await Promise.all([add(), add(), add()]);
  await sleep(400);
  expect(seen).toBe(1);
  await add();
  await sleep(400);
  expect(seen).toBe(2);
});

test("CommentsWatcher does not fail when it cannot make the folder", () => {
  const file = join(mkdtempSync(join(tmpdir(), "mdb-watch-")), "file");
  writeFileSync(file, "");
  watcher = new CommentsWatcher(join(file, "comments"), () => {});
  expect(existsSync(join(file, "comments"))).toBe(false);
});
