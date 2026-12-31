import { afterEach, beforeAll, expect, test } from "vitest";
import { makeFiles, openPage, type Page } from "./page.ts";

const ROOT = "build/page-files/keep-place";
const words = (n: number) =>
  Array.from({ length: n }, (_, i) => `word${i} and \`code${i}\``).join(" ");

let page: Page;
afterEach(() => page?.close());

beforeAll(() => {
  const sections = Array.from({ length: 12 }, (_, i) =>
    [
      `## Part ${i + 1} has a title that is long enough to wrap in a narrow pane`,
      words(40),
      "- [ ] " + words(12),
      "- [ ] " + words(12),
      "```mermaid\nflowchart LR\n  A[Start here] --> B[Then go here] --> C[And end here]\n```",
      `Last ${i + 1}: ${words(60)}`,
    ].join("\n\n"),
  );
  makeFiles({ [`${ROOT}/long.md`]: `# Long\n\n${sections.join("\n\n")}\n` });
});

const open = async (width = 820) => {
  page = await openPage({ args: [`${ROOT}/long.md`], width, height: 700 });
  await expect.poll(() => page.eval("document.title")).toBe("Long");
  await page.eval(`(() => {
    const scroller = document.querySelector('.reader-scroll');
    const frames = async () => { for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame) };
    const top = () => scroller.getBoundingClientRect().top;
    window.P = {
      scroller, frames,
      heading: (n) => Math.round(document.querySelectorAll('.markdown-body h2')[n - 1].getBoundingClientRect().top - top()),
      /** Puts a word in the middle of a long paragraph at the top of the view. */
      async toWord(n, word) {
        const p = [...document.querySelectorAll('.markdown-body p')].find((e) => e.textContent.startsWith('Last ' + n + ':'));
        const node = [...p.childNodes].find((e) => e.nodeType === 3 && e.data.includes(word + ' '));
        const range = document.createRange();
        range.setStart(node, node.data.indexOf(word));
        range.setEnd(node, node.data.indexOf(word) + 2);
        this.word = range;
        scroller.scrollTop += range.getBoundingClientRect().top - top();
        await frames();
      },
      wordTop: () => Math.round(window.P.word.getBoundingClientRect().top - top()),
      async toggle() {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true }));
        await frames();
        return !document.querySelector('.outline').hidden;
      },
    };
  })()`);
};

test("a heading from the outline stays in place when the outline closes and opens", async () => {
  await open();
  expect(await page.eval("P.toggle()")).toBe(true);
  await page.eval(`document.querySelectorAll('.outline .level-2')[7].click()`);
  await page.eval("P.frames()");
  expect(await page.eval("P.heading(8)")).toBe(16);
  await page.shot("1-open");
  const before = await page.eval("P.scroller.scrollTop");

  expect(await page.eval("P.toggle()")).toBe(false);
  await page.shot("2-closed");
  expect(await page.eval("P.heading(8)")).toBe(16);
  expect(await page.eval("P.scroller.scrollTop")).not.toBe(before);

  expect(await page.eval("P.toggle()")).toBe(true);
  expect(await page.eval("P.heading(8)")).toBe(16);
});

test("a line in the middle of a paragraph stays in place, with no drift", async () => {
  await open();
  await page.eval("P.toWord(6, 'word30')");
  expect(await page.eval("P.wordTop()")).toBe(0);
  for (let i = 0; i < 6; i++) await page.eval("P.toggle()");
  expect(await page.eval("P.wordTop()")).toBe(0);
  // With the outline, the word can be at a different point of its line, but the line is the same.
  await page.eval("P.toggle()");
  expect(Math.abs(await page.eval<number>("P.wordTop()"))).toBeLessThan(30);
});

test("the comments sidebar and the width of the pane keep the place too", async () => {
  await open(1300);
  await page.eval("P.toggle()");
  await page.eval(`document.querySelectorAll('.outline .level-2')[7].click()`);
  await page.eval("P.frames()");
  const width = () => page.eval<number>("document.querySelector('.markdown-body').clientWidth");
  const wide = await width();
  await page.eval(`(document.querySelector('.reader').style.width = '800px', P.frames())`);
  expect(await width()).toBeLessThan(wide);
  expect(await page.eval("P.heading(8)")).toBe(16);
  await page.eval(`(document.querySelector('.reader').style.width = '', P.frames())`);
  expect(await page.eval("P.heading(8)")).toBe(16);

  await page.key("C", ["shift"]);
  await expect.poll(width).toBeLessThan(wide);
  await page.eval("P.frames()");
  expect(await page.eval("P.heading(8)")).toBe(16);
});

test("the top of the document stays at the top", async () => {
  await open();
  await page.eval("P.toggle()");
  await page.eval("P.toggle()");
  expect(await page.eval("P.scroller.scrollTop")).toBe(0);
});

test("a scroll while the outline is open sets the new place", async () => {
  await open();
  await page.eval("P.toggle()");
  await page.eval("P.toWord(9, 'word20')");
  await page.eval("P.toggle()");
  expect(Math.abs(await page.eval<number>("P.wordTop()"))).toBeLessThan(30);
});
