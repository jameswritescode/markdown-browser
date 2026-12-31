import { chmodSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { makeAnchor } from "../../src/shared/anchor.ts";
import { commentsDir } from "../../src/core/comments.ts";
import { sourceText } from "../../src/core/source-text.ts";
import { ANCHOR_CASES, passageIn } from "../fixtures/anchors.ts";
import {
  boxText,
  clickHighlight,
  field,
  highlighted,
  makeStore,
  scrollTop,
  select,
  statusText,
  type Store,
} from "./comments-tools.ts";
import { makeFiles, openPage, type Page, sleep, writeFile } from "./page.ts";

const FILLER = Array.from({ length: 30 }, (_, i) => `Filler paragraph number ${i + 1}.`).join(
  "\n\n",
);
const PLAN = `# Plan

## Rollout

We will migrate **all users** at once during the night. See [the notes](notes.md) first.

- Stop the writes
- Copy the data
- Start again

${FILLER}
`;

let page: Page;
let store: Store;
beforeEach(() => {
  store = makeStore();
});
afterEach(() => {
  page?.close();
  store.remove();
});

const DIR = "build/page-files/comments";
let count = 0;
/** Opens a document that no other test has. */
async function open(text = PLAN): Promise<string> {
  const doc = `${DIR}/${++count}/plan.md`;
  makeFiles({ [doc]: text, [`${DIR}/${count}/notes.md`]: "# Notes\n\nThe notes are here.\n" });
  page = await openPage({ args: [doc], state: store.state, height: 600 });
  await expect.poll(() => page.eval("document.title")).toBe("Plan");
  return doc;
}

test("a comment is saved with its passage, and the reader stays at the same place", async () => {
  const doc = await open();
  await page.scroll(40);
  const top = await scrollTop(page);
  await select(page, "migrate", "at once");
  await page.key("c");
  await expect.poll(() => field(page)).toEqual({ text: "", focused: true, start: 0 });
  // The keys of the box show in the status line, as for find.
  expect(await statusText(page)).toContain("enter save · shift+enter new line · esc discard");
  expect(await statusText(page)).not.toContain("/ find");
  await page.type("Why not in stages?");
  await page.shot("1-new");
  await page.key("Enter");
  // The comment stays open, ready for a reply.
  await expect.poll(() => field(page)).toEqual({ text: "", focused: false, start: 0 });
  const { id } = store.read(doc).threads[0]!;
  expect(await boxText(page)).toContain("Why not in stages?");
  expect(await boxText(page)).toContain(id);
  expect(await statusText(page)).toContain("enter reply · ctrl+r resolve · esc close");
  expect(store.read(doc)).toMatchObject({
    drafts: [],
    threads: [
      {
        anchor: { quote: "migrate all users at once", heading: "Rollout" },
        messages: [{ author: "user", text: "Why not in stages?" }],
      },
    ],
  });
  expect(await scrollTop(page)).toBe(top);
  await expect
    .poll(async () => (await highlighted(page, "mdb-comment-current")).join(""))
    .toBe("migrate all users at once");
  expect(await highlighted(page)).toEqual([]);
  await page.shot("2-saved");
  // An answer shows in it, and a reply is a new message of the same comment.
  await store.agent("reply", `${id}.1`, "Good idea.");
  await expect.poll(() => boxText(page)).toContain("Good idea.");
  await page.key("Enter");
  await page.type("Do it");
  await page.key("Enter");
  await expect.poll(() => field(page)).toMatchObject({ text: "", focused: false });
  expect(store.read(doc)).toMatchObject({
    drafts: [],
    threads: [{ id, messages: [{}, {}, { author: "user", text: "Do it" }] }],
  });
  // The keys of the document work again.
  const before = await scrollTop(page);
  await page.key("j");
  expect(await scrollTop(page)).toBeGreaterThan(before);
  await page.key("Escape");
  await expect.poll(() => field(page)).toBeNull();
  expect((await highlighted(page)).join("")).toBe("migrate all users at once");
});

test("the field is in view after a comment at the end of the view is saved", async () => {
  const doc = await open();
  await select(page, "Filler paragraph number 8.");
  await page.key("c");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  const top = await scrollTop(page);
  await page.type("One");
  for (let i = 0; i < 3; i++) {
    await page.key("Enter", ["shift"]);
    await page.type("more");
  }
  await page.key("Enter");
  await expect.poll(() => store.read(doc).threads).toHaveLength(1);
  await expect
    .poll(() =>
      page.eval(`document.querySelector(".comment-prompt").getBoundingClientRect().bottom <=
        document.querySelector(".reader-scroll").getBoundingClientRect().bottom`),
    )
    .toBe(true);
  expect(await scrollTop(page)).toBeGreaterThanOrEqual(top);
});

test("the box takes all keys, and escape discards the text", async () => {
  const doc = await open();
  await select(page, "Filler paragraph number 1.");
  await page.key("c");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  const top = await scrollTop(page);
  await page.type("jjG/n c");
  await page.key("Enter", ["shift"]);
  await page.type("two");
  expect(await field(page)).toMatchObject({ text: "jjG/n c\ntwo", focused: true });
  expect(await scrollTop(page)).toBe(top);
  expect(await page.eval("document.querySelector('.find').hidden")).toBe(true);
  await expect.poll(() => store.read(doc).drafts).toMatchObject([{ text: "jjG/n c\ntwo" }]);
  await page.key("Escape");
  await expect.poll(() => field(page)).toBeNull();
  await expect.poll(() => store.read(doc)).toMatchObject({ threads: [], drafts: [] });
  expect(await page.eval("document.querySelector('.reader').hidden")).toBe(false);

  // An empty comment is not saved.
  await select(page, "Filler paragraph number 1.");
  await page.key("c");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  await page.key("Enter");
  expect(await field(page)).not.toBeNull();
  expect(store.read(doc).threads).toEqual([]);
});

test("c with no text selected, and in a piped document, says why there is no comment", async () => {
  await open("---\ntitle: Plan\nowner: Ann\n---\n\nSome words.\n");
  await page.key("c");
  await expect.poll(() => statusText(page)).toContain("select text to comment on it");
  await select(page, "Ann");
  await page.key("c");
  expect(await field(page)).toBeNull();
  await page.eval(
    `window.mdbRemote.open({ path: "stdin:x", root: "/", heading: null, mode: "tab", content: { key: "stdin:x", text: "Piped words.", title: null } })`,
  );
  await expect.poll(() => statusText(page)).toContain("stdin");
  await select(page, "Piped words");
  await page.key("c");
  await expect.poll(() => statusText(page)).toContain("no comments on piped documents");
  expect(await field(page)).toBeNull();
});

test("the arrow of the box points at the passage, also when the document moves", async () => {
  const wide = "Some more words that fill the line. ".repeat(12);
  await open(`# Plan\n\n${wide}Then the last words here.\n\nShort end.\n`);
  const arrow = () =>
    page.eval<{ near: boolean; inside: boolean }>(`(() => {
      const box = document.querySelector(".comment-box");
      const { left, right, top } = box.getBoundingClientRect();
      const words = [...[...CSS.highlights.get("mdb-comment-current")][0].getClientRects()].at(-1);
      const text = document.querySelector(".markdown-body").getBoundingClientRect();
      const at = left + parseFloat(box.style.getPropertyValue("--arrow"));
      return {
        near: Math.abs(at - (words.left + words.right) / 2) <= 1,
        inside: left >= text.left - 1 && right <= text.right + 1 && top >= words.bottom,
      };
    })()`);
  for (const words of ["last words", "Some more", "end"]) {
    await select(page, words);
    await page.key("c");
    await expect.poll(async () => (await field(page))?.focused).toBe(true);
    await expect.poll(arrow).toEqual({ near: true, inside: true });
    if (words !== "Some more") await page.shot(`8-arrow-${words.replace(" ", "-")}`);
    await page.key("Escape");
    await expect.poll(() => field(page)).toBeNull();
  }
  await select(page, "last words");
  await page.key("c");
  await page.type("One line");
  await page.key("Enter", ["shift"]);
  await page.type("and one more");
  await page.eval("document.querySelector('.markdown-body').style.maxWidth = '500px'; 0");
  await expect.poll(arrow).toEqual({ near: true, inside: true });
  await page.shot("9-arrow-moved");
});

test("the right-click menu starts a comment", async () => {
  await open();
  await select(page, "Copy the data");
  await page.eval("mdbTest.commentRequest(); 0");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  await page.shot("3-in-a-list");
});

async function commentOn(doc: string, quote: string, text: string): Promise<string> {
  const source = sourceText(PLAN, doc);
  const anchor = makeAnchor(source.text, ...passageIn(source.text, quote), "Rollout");
  return store.change(doc, { kind: "add", anchor, text, draftId: null });
}

test("a click on the id of a comment copies it, and shows that it did", async () => {
  const doc = await open();
  const id = await commentOn(doc, "migrate all users at once", "Why?");
  await expect.poll(async () => (await highlighted(page)).length).toBeGreaterThan(0);
  await clickHighlight(page);
  await expect.poll(() => boxText(page)).toContain(id);
  await page.click(".comment-id");
  const label = () => page.eval("document.querySelector('.comment-id').textContent");
  expect(await label()).toBe("Copied");
  expect(await page.clipboard()).toEqual([id]);
  await page.shot("4-id-copied");
  await expect.poll(label).toBe(id);
});

test("an answer shows under the passage, and the user replies and resolves", async () => {
  const doc = await open();
  const id = await commentOn(doc, "migrate all users at once", "Why?");
  await expect.poll(async () => (await highlighted(page)).length).toBeGreaterThan(0);
  await store.agent("reply", `${id}.1`, "Because <b>it</b>\nis fast.");
  await sleep(300);
  expect(store.read(doc).threads[0]!.seen).toBe(false);
  await clickHighlight(page);
  await expect.poll(() => boxText(page)).toContain("Because <b>it</b>\nis fast.");
  expect(await boxText(page)).toContain(id);
  expect(await statusText(page)).toContain("enter reply · ctrl+r resolve · esc close");
  // The buttons show only under the mouse, as on a code block.
  const buttons = () =>
    page.eval<string>("getComputedStyle(document.querySelector('.comment-actions')).opacity");
  await page.hover("h1");
  await expect.poll(buttons).toBe("0");
  expect(await page.eval("document.querySelector('.comment-box b')")).toBeNull();
  await page.shot("4-thread");
  await page.hover(".comment-box");
  await expect.poll(buttons).toBe("1");
  await page.shot("4-thread-hover");
  // They never cover the text.
  expect(
    await page.eval(`(() => {
      const box = document.querySelector(".comment-box").getBoundingClientRect();
      const { top, bottom } = document.querySelector(".comment-actions").getBoundingClientRect();
      const texts = [...document.querySelectorAll(".comment-text, .comment-prompt")];
      return {
        inside: top >= box.top && bottom <= box.bottom,
        covers: texts.some((text) => {
          const own = text.getBoundingClientRect();
          return own.top < bottom && own.bottom > top;
        }),
      };
    })()`),
  ).toEqual({ inside: true, covers: false });
  await expect.poll(() => store.read(doc).threads[0]!.seen).toBe(true);
  await page.key("Escape");
  await expect.poll(() => statusText(page)).toContain("/ find");
  await clickHighlight(page);

  // An answer that comes while the thread is open shows in it.
  await store.agent("reply", `${id}.2`, "One more thing.");
  await expect.poll(() => boxText(page)).toContain("One more thing.");

  await page.key("Enter");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  await page.type("Not enough");
  await page.key("Enter");
  await expect.poll(() => field(page)).toMatchObject({ text: "", focused: false });
  expect(store.read(doc).threads[0]!.messages.at(-1)).toMatchObject({
    author: "user",
    text: "Not enough",
  });

  await page.key("r", ["control"]);
  await expect.poll(() => store.read(doc).threads[0]!.resolved).toBe(true);
  await expect.poll(() => field(page)).toBeNull();
  await expect.poll(() => highlighted(page)).toEqual([]);
});

test("a link in a commented passage still opens, and a click next to a passage does nothing", async () => {
  const doc = await open();
  await commentOn(doc, "night. See the notes first", "Which?");
  await expect.poll(async () => (await highlighted(page)).join("")).toContain("the notes");
  await page.click(".markdown-body h2");
  expect(await field(page)).toBeNull();
  await page.click("a[href='notes.md']");
  await expect.poll(() => page.eval("document.title")).toBe("Notes");
  expect(await highlighted(page)).toEqual([]);
});

test("find and copy leave out the comments", async () => {
  const doc = await open();
  await commentOn(doc, "migrate all users at once", "xylophone");
  await expect.poll(async () => (await highlighted(page)).length).toBeGreaterThan(0);
  await clickHighlight(page);
  await expect.poll(() => boxText(page)).toContain("xylophone");
  await page.key("/");
  await page.type("xylophone");
  await expect.poll(() => statusText(page)).toContain("no matches");
  await page.key("Escape");
  await select(page, "Rollout", "Copy the data");
  expect(await page.eval("getSelection().toString()")).not.toContain("xylophone");
  // The anchor of a comment on more text has no text from the thread.
  await page.key("c");
  await page.key("Escape");
  await select(page, "during", "Copy the data");
  await page.key("c");
  await page.type("Hm");
  await page.key("Enter");
  await expect.poll(() => store.read(doc).threads).toHaveLength(2);
  expect(store.read(doc).threads[1]!.anchor.quote).not.toContain("xylophone");
});

test("a reload keeps the open box, its text, its cursor, and its focus", async () => {
  const doc = await open();
  await select(page, "Copy the data");
  await page.key("c");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  await page.type("Which data");
  await page.key("Left");
  await page.key("Left");
  for (let i = 0; i < 5; i++) {
    writeFile(doc, PLAN.replace("# Plan\n", `# Plan\n\nVersion ${i}.\n`));
    await sleep(200);
  }
  await expect.poll(() => page.eval("document.body.innerText")).toContain("Version 4.");
  expect(await field(page)).toEqual({ text: "Which data", focused: true, start: 8 });
  await page.type("XY");
  expect(await field(page)).toMatchObject({ text: "Which daXYta" });

  // The passage goes away. The comment is still there, and can be saved.
  writeFile(doc, "# Plan\n\nNothing is left.\n");
  await expect.poll(() => page.eval("document.body.innerText")).toContain("Nothing is left.");
  expect(await field(page)).toMatchObject({ text: "Which daXYta", focused: true });
  await page.shot("5-passage-gone");
  await page.key("Enter");
  await expect
    .poll(() => store.read(doc).threads)
    .toMatchObject([{ anchor: { quote: "Copy the data" }, messages: [{ text: "Which daXYta" }] }]);
});

test("a draft has every character after the page stops, or shows a different document", async () => {
  const doc = await open();
  await select(page, "Copy the data");
  await page.key("c");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  await page.type("An unfinished thought");
  await page.click("a[href='notes.md']");
  await expect.poll(() => page.eval("document.title")).toBe("Notes");
  expect(await field(page)).toBeNull();
  expect(store.read(doc).drafts).toMatchObject([{ text: "An unfinished thought" }]);

  await page.key("[", ["control"]);
  await expect.poll(() => page.eval("document.title")).toBe("Plan");
  await expect.poll(() => highlighted(page, "mdb-comment-draft")).toEqual(["Copy the data"]);
  await clickHighlight(page, "mdb-comment-draft");
  await expect.poll(async () => (await field(page))?.text).toBe("An unfinished thought");
  await page.type("!");
  page.close();
  expect(store.read(doc).drafts).toMatchObject([{ text: "An unfinished thought!" }]);

  // The draft becomes a comment in a new mdb.
  page = await openPage({ args: [doc], state: store.state, height: 600 });
  await expect.poll(() => highlighted(page, "mdb-comment-draft")).toEqual(["Copy the data"]);
  await clickHighlight(page, "mdb-comment-draft");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  await page.key("Enter");
  await expect
    .poll(() => store.read(doc))
    .toMatchObject({
      drafts: [],
      threads: [{ messages: [{ text: "An unfinished thought!" }] }],
    });
});

test("a draft gets each input at once, and not after the save before it", async () => {
  const doc = await open();
  await select(page, "Copy the data");
  await page.key("c");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  // All the letters come before the first save can end. The main process does the changes in order,
  // so a change after them gives the full draft.
  const result = await page.eval(`(async () => {
    const field = document.querySelector(".comment-box textarea");
    for (const letter of "Quickly") {
      field.value += letter;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    return window.mdb.changeComments(${JSON.stringify(resolve(doc))}, { kind: "drop-draft", id: "none" });
  })()`);
  expect(result).toMatchObject({ ok: true, doc: { drafts: [{ text: "Quickly" }] } });
});

test("escape takes away the draft after a save that failed", async () => {
  const doc = await open();
  await select(page, "Copy the data");
  await page.key("c");
  await page.type("Old words");
  await expect.poll(() => store.read(doc).drafts.length).toBe(1);
  const dir = commentsDir({ XDG_STATE_HOME: store.state });
  chmodSync(dir, 0o500);
  try {
    await page.type("!");
    await expect.poll(() => boxText(page)).toMatch(/permission|EACCES|cannot/i);
  } finally {
    chmodSync(dir, 0o700);
  }
  await page.key("Escape");
  await expect.poll(() => store.read(doc).drafts).toEqual([]);
});

test("the box has the focus again after a look at a different tab", async () => {
  const doc = await open();
  await select(page, "Copy the data");
  await page.key("c");
  await page.type("First");
  await page.eval(
    `window.mdbRemote.open({ path: ${JSON.stringify(resolve(doc, "../notes.md"))}, root: ${JSON.stringify(resolve(doc, ".."))}, heading: null, mode: "tab" })`,
  );
  await expect.poll(() => page.eval("document.title")).toBe("Notes");
  await page.eval("document.querySelector('.tab').click()");
  await expect.poll(() => page.eval("document.title")).toBe("Plan");
  await page.type(" more");
  await expect.poll(async () => (await field(page))?.text).toBe("First more");
});

test("a comment with a long answer opens at its start, below its passage", async () => {
  const doc = await open();
  await select(page, "Copy the data");
  await page.key("c");
  await page.type("How?");
  await page.key("Enter");
  await expect.poll(() => store.read(doc).threads.length).toBe(1);
  await page.key("Escape");
  await expect.poll(() => field(page)).toBeNull();
  const { id } = store.read(doc).threads[0]!;
  await store.agent("reply", `${id}.1`, "A line of the answer.\n".repeat(60));
  await expect.poll(() => statusText(page)).toContain("1 new");
  await page.key("m");
  await expect.poll(() => boxText(page)).toContain("A line of the answer.");
  const [passage, box, prompt, view] = await page.eval<DOMRect[]>(`(() => {
    const rect = (e) => e.getBoundingClientRect().toJSON();
    const item = [...document.querySelectorAll(".reader li")].find((e) => /Copy/.test(e.textContent));
    return [item, ...[".comment-box", ".comment-prompt", ".reader-scroll"].map((s) => document.querySelector(s))].map(rect);
  })()`);
  expect(passage!.top).toBeGreaterThanOrEqual(view!.top);
  expect(box!.top).toBeGreaterThan(passage!.top);
  expect(prompt!.bottom).toBeLessThanOrEqual(view!.bottom);
});

test("a draft of a reply comes back when the thread opens again", async () => {
  const doc = await open();
  await commentOn(doc, "migrate all users at once", "Why?");
  await expect.poll(async () => (await highlighted(page)).length).toBeGreaterThan(0);
  await clickHighlight(page);
  await expect.poll(() => field(page)).not.toBeNull();
  await page.key("Enter");
  await page.type("And");
  await expect.poll(() => store.read(doc).drafts).toMatchObject([{ text: "And", anchor: null }]);
  await page.click(".comment-close");
  await expect.poll(() => field(page)).toBeNull();
  await clickHighlight(page);
  await expect.poll(async () => (await field(page))?.text).toBe("And");
});

test("a save that fails keeps the text, and shows the problem", async () => {
  const doc = await open();
  await select(page, "Copy the data");
  await page.key("c");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  chmodSync(commentsDir(store.env), 0o500);
  try {
    await page.type("Keep me");
    await page.key("Enter");
    await expect.poll(() => boxText(page)).toContain("cannot save the comment");
    expect(await field(page)).toMatchObject({ text: "Keep me", focused: true });
    await page.shot("6-not-saved");
  } finally {
    chmodSync(commentsDir(store.env), 0o700);
  }
  await page.key("Enter");
  await expect.poll(() => field(page)).toMatchObject({ text: "", focused: false });
  expect(await boxText(page)).not.toContain("cannot save the comment");
  expect(store.read(doc).threads).toHaveLength(1);
});

test("a thread is deleted with a second click", async () => {
  const doc = await open();
  await commentOn(doc, "migrate all users at once", "Why?");
  await expect.poll(async () => (await highlighted(page)).length).toBeGreaterThan(0);
  await clickHighlight(page);
  await expect.poll(() => field(page)).not.toBeNull();
  await page.click(".comment-delete");
  expect(store.read(doc).threads).toHaveLength(1);
  await page.click(".comment-delete");
  await expect.poll(() => store.read(doc).threads).toEqual([]);
  await expect.poll(() => field(page)).toBeNull();
  expect(await highlighted(page)).toEqual([]);
});

test("only the front tab takes the comment keys", async () => {
  const doc = await open();
  const notes = JSON.stringify(doc.replace("plan.md", "notes.md"));
  await select(page, "Copy the data");
  await page.eval(
    `window.mdbRemote.open({ path: ${JSON.stringify(process.cwd())} + "/" + ${notes}, root: "/", heading: null, mode: "tab" })`,
  );
  await expect.poll(() => page.eval("document.title")).toBe("Notes");
  await select(page, "notes are");
  await page.key("c");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  expect(await page.eval("document.querySelectorAll('.comment-box').length")).toBe(1);
});

test("the page and the command line place a passage the same", async () => {
  const dir = `${DIR}/cases`;
  const files: Record<string, string> = {};
  const links: string[] = [];
  for (const [i, { before, quote, nth, after }] of ANCHOR_CASES.entries()) {
    const doc = `${dir}/case-${i}.md`;
    files[doc] = after;
    links.push(`[case](case-${i}.md)`);
    const source = sourceText(before, doc);
    const anchor = makeAnchor(source.text, ...passageIn(source.text, quote, nth), null);
    makeFiles({ [doc]: after });
    await store.change(doc, { kind: "add", anchor, text: "Why?", draftId: null });
  }
  files[`${dir}/index.md`] = `# Plan\n\n${links.join("\n\n")}\n`;
  makeFiles(files);
  page = await openPage({ args: [`${dir}/index.md`], state: store.state });
  await expect.poll(() => page.eval("document.title")).toBe("Plan");
  for (const [i, { name, quote, expect: kind }] of ANCHOR_CASES.entries()) {
    await page.click(`a[href='case-${i}.md']`);
    await expect.poll(() => page.eval("document.querySelector('a[href^=case]')")).toBeNull();
    // A lost passage shows nothing, so give the others time to show wrongly.
    await sleep(150);
    const text = (await highlighted(page)).join("").replace(/\s/g, "");
    const changed = await page.eval<number>("document.querySelectorAll('.comment-changed').length");
    const seen = text ? "found" : changed ? "changed" : "lost";
    if (kind === "not found") expect([name, text]).toEqual([name, ""]);
    else expect([name, seen]).toEqual([name, kind]);
    if (kind === "found") expect(text).toBe(quote.replace(/\s/g, ""));
    await page.key("[", ["control"]);
    await expect.poll(() => page.eval("document.title")).toBe("Plan");
  }
});

test("the box is readable in a light theme", async () => {
  const doc = `${DIR}/light/plan.md`;
  makeFiles({ [doc]: PLAN });
  await commentOn(doc, "migrate all users at once", "Why?").then((id) =>
    store.agent("reply", `${id}.1`, "Because of the schema."),
  );
  page = await openPage({
    args: [doc, "--solid"],
    state: store.state,
    height: 600,
    background: "#ffffff",
    theme: { foreground: [36, 41, 47], background: [255, 255, 255], ansi: [] },
  });
  await expect.poll(async () => (await highlighted(page)).length).toBeGreaterThan(0);
  await clickHighlight(page);
  await expect.poll(() => boxText(page)).toContain("Because of the schema.");
  await page.shot("7-light");
});

test("a long thread scrolls in its box, from the newest message", async () => {
  const doc = await open();
  const id = await commentOn(doc, "all users", "Why not in stages?");
  const long = Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the answer.`).join("\n");
  await store.agent("reply", `${id}.1`, long);
  await expect.poll(async () => (await highlighted(page)).join("")).toBe("all users");
  await clickHighlight(page);
  const look = () =>
    page.eval(`(() => {
      const list = document.querySelector(".comment-messages");
      const view = document.querySelector(".reader-scroll").getBoundingClientRect();
      const last = list?.lastElementChild.getBoundingClientRect();
      return list && {
        capped: list.clientHeight <= innerHeight * 0.4 && list.scrollHeight > list.clientHeight,
        atNewest: Math.abs(last.top - list.getBoundingClientRect().top) <= 1,
        field: document.querySelector(".comment-prompt").getBoundingClientRect().bottom <= view.bottom,
      };
    })()`);
  await expect.poll(look).toEqual({ capped: true, atNewest: true, field: true });
  await page.hover(".comment-box");
  await page.shot("10-long-thread");

  const top = () => page.eval<number>("document.querySelector('.comment-messages').scrollTop");
  // j and k scroll the thread. At its ends they do nothing, so that a held key stops there.
  const documentTop = await scrollTop(page);
  const start = await top();
  await page.key("j");
  await expect.poll(top).toBe(start + 60);
  await page.key("k");
  await expect.poll(top).toBe(start);
  expect(await scrollTop(page)).toBe(documentTop);
  for (const [key, end] of [
    ["j", 1e6],
    ["k", 0],
  ] as const) {
    await page.eval(`document.querySelector('.comment-messages').scrollTop = ${end}; 0`);
    await page.key(key);
    await sleep(100);
    expect(await scrollTop(page)).toBe(documentTop);
  }
  // The other scroll keys still move the document.
  await page.key("d");
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(documentTop);

  // A reload of the document keeps the place in the thread.
  await page.eval("document.querySelector('.comment-messages').scrollTop = 200; 0");
  await sleep(100);
  writeFile(doc, `${PLAN}\nOne more line.\n`);
  await expect
    .poll(() => page.eval("document.querySelector('.markdown-body').innerText"))
    .toContain("One more line.");
  expect(await top()).toBe(200);

  // A new message shows at the end.
  await store.agent("reply", `${id}.2`, "Short one.");
  await expect.poll(() => boxText(page)).toContain("Short one.");
  expect(
    await page.eval(`(() => {
      const list = document.querySelector(".comment-messages");
      return list.scrollHeight - list.clientHeight - list.scrollTop;
    })()`),
  ).toBeLessThanOrEqual(1);
});

test("the box floats over the document, and a click next to it closes it", async () => {
  const doc = await open();
  const tops = () =>
    page.eval<number[]>(
      `[...document.querySelectorAll(".markdown-body > :not(.comment-box)")].map((e) => e.getBoundingClientRect().top)`,
    );
  const before = await tops();
  await select(page, "all users");
  await page.key("c");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  await page.type("Keep me");
  expect(await tops()).toEqual(before);
  // The text of the document does not show through the box.
  expect(
    await page.eval(
      `getComputedStyle(document.querySelector(".comment-box"), "::before").backgroundColor`,
    ),
  ).toMatch(/^color\(srgb [\d.]+ [\d.]+ [\d.]+\)$/);
  await page.shot("11-floating");
  await page.click(".markdown-body h1");
  await expect.poll(() => field(page)).toBeNull();
  await expect.poll(() => store.read(doc).drafts).toMatchObject([{ text: "Keep me" }]);

  // At the end of the document, there is room to scroll to the full box.
  await select(page, "Filler paragraph number 30.");
  await page.key("c");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  expect(
    await page.eval(`document.querySelector(".comment-box").getBoundingClientRect().bottom <=
      document.querySelector(".reader-scroll").getBoundingClientRect().bottom`),
  ).toBe(true);
  await page.shot("12-at-the-end");
});
