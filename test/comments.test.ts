import { execFile, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  changeComments,
  commentsDir,
  listComments,
  readComments,
  realDocPath,
  THREAD_ID,
} from "../src/core/comments.ts";
import { isNew, waitsForAgent } from "../src/shared/comments-state.ts";
import type { CommentAnchor, CommentDoc, CommentThread } from "../src/shared/types.ts";

let dir: string;
let doc: string;
let env: NodeJS.ProcessEnv;
const anchor: CommentAnchor = {
  quote: "all users",
  before: "migrate ",
  after: " at",
  heading: null,
  matches: 1,
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mdb-comments-"));
  doc = join(dir, "plan.md");
  writeFileSync(doc, "We migrate all users at once.\n");
  env = { XDG_STATE_HOME: join(dir, "state") };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function stored(path = doc): CommentDoc {
  const read = readComments(path, env);
  if ("problem" in read) throw new Error(read.problem);
  return read;
}
const threadOf = (id: string): CommentThread => stored().threads.find((t) => t.id === id)!;
const storeFile = () =>
  join(
    commentsDir(env),
    readdirSync(commentsDir(env)).find((name) => name.endsWith(".json"))!,
  );

async function add(text = "Why?", path = doc): Promise<string> {
  const added = await changeComments(path, { kind: "add", anchor, text, draftId: null }, env);
  if (!added.ok) throw new Error(added.problem);
  return added.id!;
}
const say = (id: string, author: "user" | "agent", text: string, read: number | null = null) =>
  changeComments(doc, { kind: "message", id, author, text, read, draftId: null }, env);

test("adds a comment and reads it back", async () => {
  const added = await changeComments(
    doc,
    { kind: "add", anchor, text: "Why?", draftId: null },
    env,
  );
  expect(added).toMatchObject({ ok: true, id: expect.stringMatching(/^[a-z][a-z0-9]{3}$/) });
  expect(stored()).toMatchObject({
    version: 1,
    path: realpathSync(doc),
    threads: [
      { anchor, resolved: false, seen: true, messages: [{ author: "user", text: "Why?" }] },
    ],
  });
  expect(statSync(commentsDir(env)).mode & 0o777).toBe(0o700);
  expect(statSync(storeFile()).mode & 0o777).toBe(0o600);
  // No lock and no temporary file stay.
  expect(readdirSync(commentsDir(env)).sort()).toEqual([
    ".changed",
    expect.stringMatching(/^[0-9a-f]{32}\.json$/),
  ]);
});

test("the id of a thread has the form that the command line reads", async () => {
  for (let i = 0; i < 20; i++) expect(await add()).toMatch(new RegExp(`^${THREAD_ID}$`));
});

test("a document with no comments reads as empty, and nothing is written", () => {
  expect(stored()).toEqual({ version: 1, path: realpathSync(doc), threads: [], drafts: [] });
  expect(listComments(env)).toEqual({ docs: [], problems: [] });
  expect(existsSync(commentsDir(env))).toBe(false);
});

test("an agent cannot answer past a message that it did not read", async () => {
  const id = await add();
  await say(id, "user", "Also this");
  const result = await changeComments(
    doc,
    { kind: "resolve", id, author: "agent", text: "Done", read: 1 },
    env,
  );
  expect(result).toMatchObject({
    ok: false,
    reason: "stale",
    thread: { messages: [{ text: "Why?" }, { text: "Also this" }] },
  });
  expect(threadOf(id)).toMatchObject({ resolved: false, messages: { length: 2 } });
});

test("an agent can reply and then resolve with the id that it read", async () => {
  const id = await add();
  expect(await say(id, "agent", "Because", 1)).toMatchObject({ ok: true });
  const resolved = { kind: "resolve", id, author: "agent", text: null, read: 1 } as const;
  expect(await changeComments(doc, resolved, env)).toMatchObject({ ok: true });
  expect(threadOf(id).resolved).toBe(true);
});

test("a number of messages that the thread never had is an error", async () => {
  const id = await add();
  expect(await say(id, "agent", "x", 5)).toMatchObject({ ok: false, reason: "unknown" });
});

test("seen does not hide a message that came after the user looked", async () => {
  const id = await add();
  await say(id, "agent", "Because", 1);
  await changeComments(doc, { kind: "seen", id, messages: 1, resolved: false }, env);
  expect(isNew(threadOf(id))).toBe(true);
  await changeComments(doc, { kind: "seen", id, messages: 2, resolved: false }, env);
  expect(isNew(threadOf(id))).toBe(false);
});

test("a thread waits for the agent until the agent answers or resolves", async () => {
  const id = await add();
  expect(waitsForAgent(threadOf(id))).toBe(true);
  await say(id, "agent", "Because", 1);
  expect(waitsForAgent(threadOf(id))).toBe(false);
  await say(id, "user", "And?");
  expect(waitsForAgent(threadOf(id))).toBe(true);
  await changeComments(doc, { kind: "resolve", id, author: "agent", text: null, read: 3 }, env);
  expect(waitsForAgent(threadOf(id))).toBe(false);
  expect(isNew(threadOf(id))).toBe(true);
});

test("a message from the user opens a resolved thread again", async () => {
  const id = await add();
  await changeComments(doc, { kind: "resolve", id, author: "user", text: null, read: null }, env);
  expect(threadOf(id)).toMatchObject({ resolved: true, seen: true });
  await say(id, "user", "Not yet");
  expect(threadOf(id).resolved).toBe(false);
});

test("a reply to a deleted thread is an error, and the thread stays deleted", async () => {
  const id = await add();
  await changeComments(doc, { kind: "delete", id }, env);
  expect(await say(id, "agent", "Done", 1)).toMatchObject({ ok: false, reason: "unknown" });
  expect(stored().threads).toEqual([]);
});

test("an empty message is not saved", async () => {
  const empty = { ok: false, reason: "empty" };
  expect(
    await changeComments(doc, { kind: "add", anchor, text: " \n", draftId: null }, env),
  ).toMatchObject(empty);
  const id = await add();
  expect(await say(id, "agent", "  ", 1)).toMatchObject(empty);
  expect(threadOf(id).messages).toHaveLength(1);
});

test("a sent draft goes away in the same change", async () => {
  const draft = { id: "d1", threadId: null, anchor, text: "Why" };
  await changeComments(doc, { kind: "draft", draft }, env);
  await changeComments(doc, { kind: "draft", draft: { ...draft, text: "Why?" } }, env);
  expect(stored().drafts).toEqual([{ ...draft, text: "Why?" }]);
  const added = await changeComments(
    doc,
    { kind: "add", anchor, text: "Why?", draftId: "d1" },
    env,
  );
  expect(added).toMatchObject({ ok: true, doc: { drafts: [], threads: { length: 1 } } });

  const id = (added as { id: string }).id;
  const reply = { id: "d2", threadId: id, anchor: null, text: "And" };
  await changeComments(doc, { kind: "draft", draft: reply }, env);
  await changeComments(
    doc,
    { kind: "message", id, author: "user", text: "And?", read: null, draftId: "d2" },
    env,
  );
  expect(stored().drafts).toEqual([]);
});

test("a draft goes away when it is dropped, or when its thread is deleted", async () => {
  const id = await add();
  await changeComments(
    doc,
    { kind: "draft", draft: { id: "d1", threadId: null, anchor, text: "a" } },
    env,
  );
  await changeComments(
    doc,
    { kind: "draft", draft: { id: "d2", threadId: id, anchor: null, text: "b" } },
    env,
  );
  await changeComments(doc, { kind: "drop-draft", id: "d1" }, env);
  expect(stored().drafts).toMatchObject([{ id: "d2" }]);
  await changeComments(doc, { kind: "delete", id }, env);
  expect(stored().drafts).toEqual([]);
});

test("a symlink and its target have the same comments", async () => {
  const link = join(dir, "link.md");
  symlinkSync(doc, link);
  const id = await add("Why?", link);
  expect(stored(doc).threads).toMatchObject([{ id }]);
  expect(stored(link)).toEqual(stored(doc));
});

test("a deleted document keeps its comments", async () => {
  const id = await add();
  rmSync(doc);
  expect(realDocPath(doc)).toBe(join(realpathSync(dir), "plan.md"));
  expect(stored().threads).toMatchObject([{ id }]);
});

test("writers in different processes lose nothing", async () => {
  const id = await add();
  const script = `
    import { changeComments } from ${JSON.stringify(join(import.meta.dirname, "../src/core/comments.ts"))};
    for (let i = 0; i < 50; i++) {
      const r = await changeComments(process.argv[1], { kind: "message", id: process.argv[2],
        author: "user", text: process.argv[3] + i, read: null, draftId: null });
      if (!r.ok) throw new Error(r.problem);
    }`;
  const run = (name: string) =>
    promisify(execFile)(
      process.execPath,
      ["--no-warnings", "--input-type=module", "-e", script, doc, id, name],
      { env: { ...process.env, ...env } },
    );
  await Promise.all([run("a"), run("b")]);
  expect(new Set(threadOf(id).messages.map((m) => m.text)).size).toBe(101);
});

test("changes from one process are made in order", async () => {
  await Promise.all(["a", "b", "c", "d"].map((text) => add(text)));
  expect(stored().threads.map((t) => t.messages[0]!.text)).toEqual(["a", "b", "c", "d"]);
});

test("takes over the lock of a process that stopped, and a very old lock", async () => {
  mkdirSync(commentsDir(env), { recursive: true });
  const lock = join(commentsDir(env), ".lock");
  writeFileSync(lock, String(spawnSync("true").pid));
  await add();
  writeFileSync(lock, String(process.ppid));
  const old = new Date(Date.now() - 60_000);
  utimesSync(lock, old, old);
  await add();
  expect(stored().threads).toHaveLength(2);
  expect(existsSync(lock)).toBe(false);
});

test("gives up on a lock that a live process holds", async () => {
  mkdirSync(commentsDir(env), { recursive: true });
  const lock = join(commentsDir(env), ".lock");
  writeFileSync(lock, String(process.ppid));
  const result = await changeComments(doc, { kind: "add", anchor, text: "x", draftId: null }, env);
  expect(result).toMatchObject({ ok: false, reason: "locked" });
  expect(readFileSync(lock, "utf8")).toBe(String(process.ppid));
});

test("a store that cannot be written is a problem, at once", async () => {
  await add();
  chmodSync(commentsDir(env), 0o500);
  const start = Date.now();
  const result = await changeComments(doc, { kind: "add", anchor, text: "x", draftId: null }, env);
  chmodSync(commentsDir(env), 0o700);
  expect(result).toMatchObject({ ok: false, reason: "failed" });
  expect(Date.now() - start).toBeLessThan(1_000);
});

test.each([
  ["damaged", "{ not json"],
  ["newer", JSON.stringify({ version: 2, path: "/x", threads: [], drafts: [] })],
])("does not write over a %s file", async (_name, text) => {
  await add();
  const file = storeFile();
  writeFileSync(file, text);
  expect(readComments(doc, env)).toEqual({ problem: expect.any(String) });
  expect(
    await changeComments(doc, { kind: "add", anchor, text: "x", draftId: null }, env),
  ).toMatchObject({ ok: false, reason: "damaged" });
  expect(listComments(env)).toMatchObject({ docs: [], problems: [expect.any(String)] });
  expect(readFileSync(file, "utf8")).toBe(text);
});
