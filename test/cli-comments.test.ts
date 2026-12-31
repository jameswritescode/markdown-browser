import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, expect, test } from "vitest";
import { commentsCommand } from "../src/cli/comments.ts";
import { makeAnchor } from "../src/shared/anchor.ts";
import { changeComments, commentsDir, readComments } from "../src/core/comments.ts";
import { sourceText } from "../src/core/source-text.ts";
import type { CommentThread } from "../src/shared/types.ts";
import { passageIn } from "./fixtures/anchors.ts";

const PLAN = `# Plan

## Steps

We migrate all users at once during the night.

## Rollout

The cache is invalidated on each write to the primary database, and nobody likes it.
`;

let dir: string;
let cwd: string;
let plan: string;
let env: NodeJS.ProcessEnv;
beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "mdb-cli-comments-")));
  cwd = join(dir, "work");
  mkdirSync(join(cwd, "docs"), { recursive: true });
  plan = join(cwd, "docs", "plan.md");
  writeFileSync(plan, PLAN);
  env = { XDG_STATE_HOME: join(dir, "state") };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (argv: string[], stdin = "", from = cwd) =>
  commentsCommand(argv, { cwd: from, env, stdin: Readable.from([stdin]) });

async function comment(
  text: string,
  quote: string,
  heading: string | null = null,
  path = plan,
  markdown = PLAN,
): Promise<string> {
  const source = sourceText(markdown, path);
  const anchor = makeAnchor(source.text, ...passageIn(source.text, quote), heading);
  const added = await changeComments(path, { kind: "add", anchor, text, draftId: null }, env);
  if (!added.ok) throw new Error(added.problem);
  return added.id!;
}
const thread = (id: string): CommentThread => {
  const doc = readComments(plan, env);
  if ("problem" in doc) throw new Error(doc.problem);
  return doc.threads.find((found) => found.id === id)!;
};
const userSays = (id: string, text: string) =>
  changeComments(
    plan,
    { kind: "message", id, author: "user", text, read: null, draftId: null },
    env,
  );

test("lists the threads that wait for the agent, with the lines of the file as it is", async () => {
  const cache = await comment(
    "This is wrong, see cache.ts",
    "The cache is invalidated on each write to the primary database, and nobody",
    "Rollout",
  );
  const users = await comment(
    "Why not in stages?\nWhat's the rollback?",
    "migrate all users at once",
  );
  const answered = await comment("Who?", "night");
  await run(["reply", `${answered}.1`, "Ann"]);
  const other = join(dir, "other.md");
  writeFileSync(other, "Some words\n");
  await comment("Hm", "words", null, other, "Some words\n");
  writeFileSync(plan, `# Plan\n\nNew.\n\n${PLAN.split("## Rollout")[0]!.slice(8)}`);

  expect(await run([])).toEqual({
    code: 0,
    err: "",
    out: `docs/plan.md
  ${users}.1  line 7  "migrate all users at once"
    user: Why not in stages?
          What's the rollback?
  ${cache}.1  outdated, was in "Rollout"  "The cache is invalidated on each write to the primary databa…"
    user: This is wrong, see cache.ts

2 threads wait for you. 1 waits for the user (--all).
Also: ${other} has 1 thread that waits for you.
`,
  });
});

test("the example in the skill is what the command shows", async () => {
  const skill = readFileSync(join(import.meta.dirname, "../skill/SKILL.md"), "utf8");
  const part = skill.slice(skill.indexOf("## Address the comments of the user"));
  const blocks = [...part.matchAll(/^```(\w*)\n([^]*?)^```$/gm)];
  const example = blocks.find(([, language]) => language === "")![2];

  const text = `${"\n".repeat(41)}We migrate all users at once.\n`;
  writeFileSync(plan, text);
  const id = await comment(
    "Why not in stages? What's the rollback?",
    "migrate all users at once",
    null,
    plan,
    text,
  );
  const other = join(dir, "x.md");
  writeFileSync(other, "Some words\n");
  await comment("Hm", "words", null, other, "Some words\n");

  const { out } = await run([]);
  expect(out.replace(id, "k7f2").replace(other, "/Users/me/.claude/plans/x.md")).toBe(example);
});

test("a passage with new text is outdated, near a line", async () => {
  const id = await comment("Why?", "migrate all users at once");
  writeFileSync(plan, PLAN.replace("migrate all users at once", "move them in stages"));
  expect((await run([])).out).toContain(`  ${id}.1  outdated, was near line 5  "migrate all`);
});

test("a passage in many blocks has many lines", async () => {
  await comment("Why?", "Steps We migrate");
  expect((await run([])).out).toContain('lines 3-5  "Steps We migrate"');
});

test("no comments is not an error", async () => {
  expect(await run([])).toEqual({ code: 0, out: "No comments wait for you.\n", err: "" });
});

test("a reply leaves the thread open, and it then waits for the user", async () => {
  const id = await comment("Why?", "at once");
  expect(await run(["reply", `${id}.1`, "Because…"])).toEqual({
    code: 0,
    out: `mdb: replied to ${id} in docs/plan.md\n`,
    err: "",
  });
  expect(thread(id)).toMatchObject({
    resolved: false,
    messages: [{ text: "Why?" }, { author: "agent", text: "Because…" }],
  });
  expect((await run([])).out).toBe("No comments wait for you. 1 waits for the user (--all).\n");
  expect((await run(["--all"])).out).toBe(`docs/plan.md
  ${id}.2  line 5  "at once"  [waits for the user]
    user: Why?
    agent: Because…

No comments wait for you. 1 waits for the user.
`);
});

test("resolves a thread, with and without a reply", async () => {
  const one = await comment("Why?", "at once");
  const two = await comment("Who?", "night");
  expect(await run(["resolve", `${one}.1`, "--reply", "Now staged"])).toMatchObject({
    code: 0,
    out: `mdb: resolved ${one} in docs/plan.md\n`,
  });
  expect(await run(["resolve", `${two}.1`])).toMatchObject({ code: 0 });
  expect(thread(one)).toMatchObject({ resolved: true, messages: [{}, { text: "Now staged" }] });
  expect(thread(two)).toMatchObject({ resolved: true, messages: { length: 1 } });
  expect((await run([])).out).toBe("No comments wait for you.\n");
  expect((await run(["--all"])).out).toContain('"at once"  [resolved]');
});

test("a dash reads the text from stdin", async () => {
  const id = await comment("Why?", "at once");
  await run(["reply", `${id}.1`, "-"], "Line one\n\nline two\n");
  expect((await run(["--all"])).out).not.toMatch(/ $/m);
  expect(thread(id).messages[1]!.text).toBe("Line one\n\nline two");
  await run(["resolve", `${id}.2`, "--reply", "-"], "Done\n");
  expect(thread(id)).toMatchObject({ resolved: true, messages: { 2: { text: "Done" } } });
});

test("does not answer past a message that the agent did not read", async () => {
  const id = await comment("Why?", "at once");
  await userSays(id, "Also: who?");
  const result = await run(["resolve", `${id}.1`]);
  expect(result).toMatchObject({ code: 1, out: "" });
  expect(result.err).toContain("    user: Also: who?\n");
  expect(result.err).not.toContain("Why?");
  expect(result.err).toContain(`${id}.2`);
  expect(thread(id).resolved).toBe(false);
});

test("wrong ids, texts, and arguments are errors, and change nothing", async () => {
  const id = await comment("Why?", "at once");
  for (const argv of [
    ["reply", id, "x"],
    ["reply", "zzzz.1", "x"],
    ["reply", `${id}.1`, "  "],
    ["reply", `${id}.1`],
    ["reply", `${id}.1`, "two", "words"],
    ["reply", `${id}.7`, "x"],
    ["resolve"],
    ["resolve", `${id}.1`, "Done"],
    ["resolve", `${id}.1`, "--reply"],
    ["resolve", `${id}.1`, "--reply", ""],
    ["--nope"],
    ["not-there.md"],
  ]) {
    const result = await run(argv);
    expect([argv, result.code, result.out]).toEqual([argv, 1, ""]);
    expect(result.err).toMatch(/^mdb: ./);
  }
  expect(thread(id)).toMatchObject({ resolved: false, messages: { length: 1 } });
  expect((await run(["reply", id, "x"])).err).toContain(`${id}.1`);
});

test("a file or a folder limits the list, also through a symlink", async () => {
  const id = await comment("Why?", "at once");
  const notes = join(cwd, "notes.md");
  writeFileSync(notes, "Some words\n");
  const other = await comment("Hm", "words", null, notes, "Some words\n");
  for (const argv of [["docs/plan.md"], ["docs"], [plan]]) {
    const { out } = await run(argv);
    expect(out).toContain(`docs/plan.md\n  ${id}.1`);
    expect(out).not.toContain(`${other}.1`);
    expect(out).toContain(`Also: notes.md has 1 thread`);
  }
  const link = join(dir, "link");
  symlinkSync(cwd, link);
  expect((await run([], "", link)).out).toMatch(/^docs\/plan\.md\n/);
  // A folder whose name only starts the same is a different folder.
  mkdirSync(join(cwd, "doc"));
  expect((await run(["doc"])).out).toMatch(/^No comments wait for you\.\n/);
});

test("comments of a missing document show only with --all", async () => {
  const id = await comment("Why?", "at once", "Steps");
  rmSync(plan);
  expect((await run([])).out).toBe(
    "No comments wait for you. 1 is in a missing document (--all).\n",
  );
  const { out } = await run(["--all"]);
  expect(out).toContain(`docs/plan.md (missing)\n  ${id}.1  was in "Steps"  "at once"\n`);
  expect(await run(["docs/plan.md"])).toMatchObject({ code: 0 });
  expect(await run(["resolve", `${id}.1`])).toMatchObject({ code: 0 });
});

test("drafts do not show", async () => {
  const id = await comment("Why?", "at once");
  await changeComments(
    plan,
    { kind: "draft", draft: { id: "d", threadId: id, anchor: null, text: "SECRET" } },
    env,
  );
  expect((await run(["--all"])).out).not.toContain("SECRET");
});

test("a damaged file is a warning, and the other comments show", async () => {
  const id = await comment("Why?", "at once");
  writeFileSync(join(commentsDir(env), "0.json"), "{");
  const { code, out, err } = await run([]);
  expect(code).toBe(0);
  expect(out).toContain(`${id}.1`);
  expect(err).toMatch(/^mdb: .*damaged/);
});

test("--help shows the usage", async () => {
  expect((await run(["--help"])).out).toContain("mdb comments");
});
