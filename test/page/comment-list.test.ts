import { resolve } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { makeAnchor } from "../../src/shared/anchor.ts";
import { sourceText } from "../../src/core/source-text.ts";
import { passageIn } from "../fixtures/anchors.ts";
import {
  boxText,
  field,
  highlighted,
  makeStore,
  scrollTop,
  select,
  statusText,
  type Store,
} from "./comments-tools.ts";
import { makeFiles, openPage, type Page, sleep, writeFile } from "./page.ts";

const part = (name: string) =>
  `## ${name}\n\n${Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1} of the part ${name}.`).join("\n\n")}\n`;
const PLAN = `# Plan\n\nThe first words of the plan.\n\n${["Alpha", "Beta", "Gamma"].map(part).join("\n")}`;

let page: Page;
let store: Store;
beforeEach(() => {
  store = makeStore();
});
afterEach(() => {
  page?.close();
  store.remove();
});

const DIR = "build/page-files/comment-list";
let count = 0;
function make(text = PLAN): string {
  const doc = `${DIR}/${++count}/plan.md`;
  makeFiles({ [doc]: text, [`${DIR}/${count}/other.md`]: "# Other\n\nOther words.\n" });
  return doc;
}
async function open(doc: string, width = 1200): Promise<void> {
  page = await openPage({ args: [doc], state: store.state, width, height: 600 });
  await expect.poll(() => page.eval("document.title")).toBe("Plan");
}
function comment(doc: string, quote: string, text: string, markdown = PLAN): Promise<string> {
  const source = sourceText(markdown, doc);
  const anchor = makeAnchor(source.text, ...passageIn(source.text, quote), "Alpha");
  return store.change(doc, { kind: "add", anchor, text, draftId: null });
}
const countText = () =>
  page.eval<string | null>(
    "(() => { const e = document.querySelector('.comment-count'); return e.hidden ? null : e.textContent })()",
  );
const listShown = () =>
  page.eval<boolean>("document.querySelector('.comment-list')?.hidden === false");
/** The comment of the row that is marked, which is the one that is open. */
const marked = () =>
  page.eval<string | null>(
    "document.querySelector('.comment-list .active .comment-row-text')?.textContent ?? null",
  );
/** The sidebar is on the right of the document, and they do not overlap. */
const beside = () =>
  page.eval<boolean>(
    "document.querySelector('.markdown-body').getBoundingClientRect().right <= document.querySelector('.comment-list').getBoundingClientRect().left",
  );
/** Poll it: a row has no text here until Chromium draws it (`content-visibility` in the CSS). */
const listText = () => page.eval<string>("document.querySelector('.comment-list').innerText");

test("the status line counts the open, the new, and the draft comments", async () => {
  const doc = make();
  await open(doc);
  await sleep(200);
  expect(await countText()).toBeNull();
  const one = await comment(doc, "Paragraph 1 of the part Alpha", "One");
  await comment(doc, "Paragraph 1 of the part Beta", "Two");
  await expect.poll(countText).toBe("2 open");
  await store.agent("reply", `${one}.1`, "Answer");
  await expect.poll(countText).toBe("2 open · 1 new");
  await select(page, "The first words");
  await page.key("c");
  await page.type("Draft");
  await expect.poll(countText).toBe("2 open · 1 new · 1 draft");
  await page.key("Escape");
  await expect.poll(countText).toBe("2 open · 1 new");
});

test("the sidebar shows all comments, and stays open while the user goes to them", async () => {
  const doc = make();
  await comment(doc, "Paragraph 5 of the part Gamma", "In gamma");
  const alpha = await comment(doc, "Paragraph 2 of the part Alpha", "In alpha");
  const done = await comment(doc, "Paragraph 3 of the part Beta", "In beta");
  await store.agent("resolve", `${done}.1`, "--reply", "Done it");
  await store.change(doc, { kind: "seen", id: done, messages: 2, resolved: true });
  await store.change(doc, {
    kind: "draft",
    draft: { id: "d1", threadId: alpha, anchor: null, text: "Unsent" },
  });
  await open(doc);
  await expect.poll(countText).toBe("2 open · 1 draft");
  await page.key("C", ["shift"]);
  await expect.poll(listShown).toBe(true);
  await expect.poll(listText).toContain("Done it");
  const text = await listText();
  // The open ones are in the order of the document.
  const at = ["Open", "In alpha", "In gamma", "Drafts", "Unsent", "Resolved", "Done it"].map(
    (part) => text.toLowerCase().indexOf(part.toLowerCase()),
  );
  expect(at).not.toContain(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
  // The passage is above its comment, as in the document.
  expect(text.indexOf("Paragraph 2 of the part Alpha")).toBeLessThan(text.indexOf("In alpha"));
  expect(await marked()).toBeNull();
  await page.shot("1-list");
  // It is next to the document, and does not cover it.
  expect(await beside()).toBe(true);
  // The keys of the document work.
  await page.key("j");
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(0);

  await page.click(".comment-row");
  await expect.poll(() => boxText(page)).toContain("In alpha");
  await page.key("m");
  await expect.poll(() => boxText(page)).toContain("In gamma");
  expect(await marked()).toBe("In gamma");
  expect(await scrollTop(page)).toBeGreaterThan(500);
  expect(await listShown()).toBe(true);
  await page.shot("2-jumped");
  // The click on the open comment goes back to it.
  await page.key("g");
  await expect.poll(() => scrollTop(page)).toBe(0);
  await page.eval(
    "[...document.querySelectorAll('.comment-row')].find((row) => row.textContent.includes('In gamma')).click(); 0",
  );
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(500);
  await page.key("Escape");
  await expect.poll(() => boxText(page)).toBeNull();
  expect(await marked()).toBeNull();
  expect(await listShown()).toBe(true);

  // A resolved thread opens too, and can be opened again for the agent.
  await page.eval(
    "[...document.querySelectorAll('.comment-row')].find((row) => row.textContent.includes('Done it')).click(); 0",
  );
  await expect.poll(() => boxText(page)).toContain("Done it");
  await page.key("r", ["control"]);
  await expect
    .poll(() => store.read(doc).threads.find(({ id }) => id === done)?.resolved)
    .toBe(false);
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  await page.key("Escape");

  await page.key("C", ["shift"]);
  await expect.poll(listShown).toBe(false);
  await page.click(".comment-count");
  await expect.poll(listShown).toBe(true);
});

test("the sidebar and the outline show at the same time, and stay for the next document", async () => {
  const doc = make();
  await comment(doc, "Paragraph 2 of the part Alpha", "In alpha");
  await open(doc);
  await expect.poll(countText).toBe("1 open");
  await page.key("b", ["control"]);
  await page.key("C", ["shift"]);
  await expect.poll(listShown).toBe(true);
  expect(await beside()).toBe(true);
  expect(
    await page.eval(
      "document.querySelector('.outline').getBoundingClientRect().right <= document.querySelector('.markdown-body').getBoundingClientRect().left",
    ),
  ).toBe(true);
  await page.key("m");
  await expect.poll(() => boxText(page)).toContain("In alpha");
  await page.shot("5-with-outline");

  const other = JSON.stringify(resolve(doc.replace("plan.md", "other.md")));
  await page.eval(
    `window.mdbRemote.open({ path: ${other}, root: "/", heading: null, mode: "replace" })`,
  );
  await expect.poll(() => page.eval("document.title")).toBe("Other");
  await expect.poll(listText).toContain("No comments");
  expect(await listShown()).toBe(true);
});

test("in a narrow pane the sidebar goes over the document, and a comment closes it", async () => {
  const doc = make();
  await comment(doc, "Paragraph 2 of the part Alpha", "In alpha");
  await open(doc, 640);
  await expect.poll(countText).toBe("1 open");
  const bodyWidth = () =>
    page.eval<number>("document.querySelector('.markdown-body').getBoundingClientRect().width");
  const before = await bodyWidth();
  await page.key("C", ["shift"]);
  await expect.poll(listShown).toBe(true);
  // The lines of the document do not move.
  expect(await bodyWidth()).toBe(before);
  expect(await statusText(page)).toContain("m next · M previous · esc close");
  await page.shot("6-narrow");
  await page.key("Escape");
  await expect.poll(listShown).toBe(false);
  expect(await page.eval("document.querySelector('.reader').hidden")).toBe(false);

  await page.key("C", ["shift"]);
  await page.click(".comment-row");
  await expect.poll(() => boxText(page)).toContain("In alpha");
  expect(await listShown()).toBe(false);
});

test("a comment with no place opens in the sidebar, where the user can answer it", async () => {
  const old = "# Plan\n\nA passage that went away long ago.\n";
  const doc = make();
  const id = await comment(doc, "went away", "Where?", old);
  await comment(doc, "Paragraph 1 of the part Alpha", "Here");
  await open(doc);
  await expect.poll(countText).toBe("2 open");
  const inList = () =>
    page.eval<string | null>(
      "document.querySelector('.comment-list .comment-box')?.innerText ?? null",
    );
  // m goes to it after the comments with a place, and shows the sidebar for it.
  await page.key("m");
  await expect.poll(() => boxText(page)).toContain("Here");
  expect(await listShown()).toBe(false);
  await page.key("m");
  await expect.poll(inList).toContain("Where?");
  expect(await listShown()).toBe(true);
  await expect.poll(inList).toContain("went away");
  // The box replaces the text of its row.
  await expect.poll(async () => (await listText()).split("Where?")).toHaveLength(2);
  await page.key("Enter");
  await page.type("Still here");
  await page.shot("3-lost-in-list");
  // An answer to a different comment does not take the focus or the text.
  const other = store.read(doc).threads.find((thread) => thread.id !== id)!;
  await store.agent("reply", `${other.id}.1`, "Answer");
  await expect.poll(countText).toContain("1 new");
  expect(
    await page.eval("document.activeElement === document.querySelector('.comment-list textarea')"),
  ).toBe(true);
  await page.key("Enter");
  await expect.poll(inList).toContain("Still here");
  expect(store.read(doc).threads.find((thread) => thread.id === id)!.messages).toHaveLength(2);
  // The next one is in the document again.
  await page.key("m");
  await expect.poll(() => boxText(page)).toContain("Here");
  expect(await inList()).toBeNull();
  await page.key("M", ["shift"]);
  await expect.poll(inList).toContain("Where?");

  await page.key("r", ["control"]);
  await expect
    .poll(() => store.read(doc).threads.find((thread) => thread.id === id)!.resolved)
    .toBe(true);
  await expect.poll(async () => (await listText()).toLowerCase()).toContain("resolved");
});

test("m and M go through the comments in the order of the document, and around", async () => {
  const doc = make();
  await comment(doc, "Paragraph 5 of the part Gamma", "Third");
  await comment(doc, "Paragraph 2 of the part Alpha", "First");
  await comment(doc, "Paragraph 3 of the part Beta", "Second");
  await open(doc);
  await expect.poll(countText).toBe("3 open");
  for (const text of ["First", "Second", "Third", "First"]) {
    await page.key("m");
    await expect.poll(() => boxText(page)).toContain(text);
    expect(await field(page)).toMatchObject({ focused: false });
  }
  await page.key("M", ["shift"]);
  await expect.poll(() => boxText(page)).toContain("Third");
  // From the place in the document when no comment is open.
  await page.key("Escape");
  await page.key("g");
  await page.eval(
    "[...document.querySelectorAll('h2')].find((h) => h.textContent === 'Beta').scrollIntoView(); 0",
  );
  await page.key("m");
  await expect.poll(() => boxText(page)).toContain("Second");
});

test("with no comments, m says so", async () => {
  await open(make());
  await page.key("m");
  await expect.poll(() => statusText(page)).toContain("no open comments");
});

test("a passage that the agent changed keeps its comment until the user opens it", async () => {
  const doc = make();
  const id = await comment(doc, "Paragraph 2 of the part Alpha.", "In stages?");
  await open(doc);
  await expect.poll(() => highlighted(page)).toEqual(["Paragraph 2 of the part Alpha."]);
  writeFile(doc, PLAN.replace("Paragraph 2 of the part Alpha.", "Now it goes in three stages."));
  await store.agent("resolve", `${id}.1`, "--reply", "Now staged");
  const marked = () =>
    page.eval<string | null>("document.querySelector('.comment-changed')?.textContent ?? null");
  await expect.poll(marked).toBe("Now it goes in three stages.");
  // The mark at the side is as high as the block.
  expect(
    await page.eval(
      "(() => { const e = document.querySelector('.comment-changed'); return Math.abs(parseFloat(getComputedStyle(e, '::before').height) - e.offsetHeight) < 1 })()",
    ),
  ).toBe(true);
  await expect.poll(countText).toBe("1 new");
  expect(await highlighted(page)).toEqual([]);
  // There is no highlight to click, so a click on the marked block opens the comment.
  await page.click(".comment-changed");
  await expect.poll(() => boxText(page)).toContain("passage changed");
  expect(await boxText(page)).toContain("Paragraph 2 of the part Alpha.");
  expect(await boxText(page)).toContain("Now staged");
  await page.shot("4-passage-changed");
  await expect.poll(countText).toBe("1 resolved");
  await page.key("Escape");
  await expect.poll(marked).toBeNull();
});

test("a resolved comment that the user did not see is faint, and then goes away", async () => {
  const doc = make();
  const id = await comment(doc, "Paragraph 2 of the part Alpha.", "Why?");
  await open(doc);
  await store.agent("resolve", `${id}.1`, "--reply", "Fixed");
  await expect
    .poll(() => highlighted(page, "mdb-comment-faint"))
    .toEqual(["Paragraph 2 of the part Alpha."]);
  await page.key("m");
  await expect.poll(() => boxText(page)).toContain("Fixed");
  await page.key("Escape");
  await expect.poll(() => highlighted(page, "mdb-comment-faint")).toEqual([]);
});

test("a comment gets its highlight back when its passage comes back", async () => {
  const doc = make();
  await comment(doc, "Paragraph 2 of the part Alpha.", "Why?");
  await open(doc);
  await expect.poll(async () => (await highlighted(page)).length).toBe(1);
  writeFile(doc, "# Plan\n\nAll is gone.\n");
  await expect.poll(async () => (await highlighted(page)).length).toBe(0);
  await expect.poll(countText).toBe("1 open");
  writeFile(doc, PLAN);
  await expect.poll(() => highlighted(page)).toEqual(["Paragraph 2 of the part Alpha."]);
});

test("an answer of the agent puts a dot on a tab that the user does not see", async () => {
  const doc = make();
  const id = await comment(doc, "The first words", "Why?");
  await open(doc);
  await expect.poll(countText).toBe("1 open");
  const other = JSON.stringify(resolve(doc.replace("plan.md", "other.md")));
  await page.eval(
    `window.mdbRemote.open({ path: ${other}, root: "/", heading: null, mode: "tab" })`,
  );
  await expect.poll(() => page.eval("document.title")).toBe("Other");
  const dots = () => page.eval<number>("document.querySelectorAll('.tab.changed').length");
  await comment(doc, "Paragraph 1 of the part Beta", "Mine");
  await sleep(400);
  expect(await dots()).toBe(0);
  await store.agent("reply", `${id}.1`, "Because");
  await expect.poll(dots).toBe(1);
  expect(store.read(doc).threads[0]!.seen).toBe(false);
});

test("typing stays fast in a long document with 200 comments", async () => {
  const names = Array.from({ length: 40 }, (_, i) => `Part${i}x`);
  const long = `# Plan\n\n${names.map(part).join("\n")}`;
  const doc = make(long);
  const source = sourceText(long, doc);
  for (let i = 0; i < 200; i++) {
    const quote = `Paragraph ${(i % 5) + 1} of the part ${names[Math.floor(i / 5)]}.`;
    const anchor = makeAnchor(source.text, ...passageIn(source.text, quote), null);
    await store.change(doc, { kind: "add", anchor, text: `Comment ${i}`, draftId: null });
  }
  await open(doc);
  await expect.poll(countText).toBe("200 open");
  await expect.poll(async () => (await highlighted(page)).length).toBe(200);
  await select(page, "Paragraph 7 of the part Part3x.");
  await page.key("c");
  await expect.poll(async () => (await field(page))?.focused).toBe(true);
  // The longest time that the page did not answer. The machine can be slow for a moment, so the
  // best run counts.
  const longest = async () => {
    const runs: number[] = [];
    for (let run = 0; run < 3; run++) {
      await page.eval(`(() => {
        window.longest = 0; window.measuring = true; let last = performance.now();
        const tick = () => { const now = performance.now(); window.longest = Math.max(window.longest, now - last); last = now; if (window.measuring) setTimeout(tick, 0); };
        tick();
      })(); 0`);
      await page.type("some more words");
      await sleep(300);
      runs.push(await page.eval<number>("window.measuring = false; window.longest"));
    }
    return Math.min(...runs);
  };
  const closed = await longest();
  await page.eval("document.querySelector('.comment-count').click(); 0");
  await expect.poll(listShown).toBe(true);
  await page.eval("document.querySelector('.comment-box textarea').focus(); 0");
  const shown = await longest();
  expect(closed).toBeLessThan(50);
  // A CI machine is slower than a laptop, so the sidebar is compared with the same page without it.
  expect(shown / closed, `${shown} ms with the sidebar, ${closed} ms without`).toBeLessThan(4.75);
  expect((await field(page))!.text).toBe("some more words".repeat(6));
});
