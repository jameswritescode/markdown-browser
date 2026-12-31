import { afterEach, expect, test } from "vitest";
import { boxText, field, highlighted, scrollTop, select, statusText } from "./comments-tools.ts";
import { makeFiles, openPage, type Page, sleep } from "./page.ts";

let page: Page;
afterEach(() => page?.close());

const FILLER = Array.from({ length: 40 }, (_, i) => `Filler paragraph number ${i + 1}.`).join(
  "\n\n",
);
const PLAN = `# Plan\n\nWe will migrate all users at once during the night.\n\n${FILLER}\n`;
const DIR = "build/page-files/keys";
const FRONT = ".tab-pane:not(.background)";

/** The matches of find that the page shows. */
const finds = () =>
  page.eval<number>(
    "(CSS.highlights.get('mdb-find')?.size ?? 0) + (CSS.highlights.get('mdb-find-current')?.size ?? 0)",
  );
/** What the front tab shows. */
const shows = () =>
  page.eval<string>(
    `document.querySelector('${FRONT} .reader:not([hidden])') ? 'reader' : document.querySelector('${FRONT} .finder:not([hidden])') ? 'finder' : 'nothing'`,
  );

test("escape closes the comment, then clears find, then shows the file list", async () => {
  makeFiles({ [`${DIR}/escape/plan.md`]: PLAN });
  page = await openPage({ args: [`${DIR}/escape/plan.md`], height: 600 });
  await expect.poll(() => page.eval("document.title")).toBe("Plan");
  await page.key("/");
  await page.type("Filler");
  await page.key("Enter");
  await expect.poll(finds).toBe(40);
  await select(page, "migrate", "at once");
  await page.key("c");
  await expect.poll(() => field(page)).toEqual({ text: "", focused: true, start: 0 });
  await page.type("Why?");
  await page.key("Enter");
  await expect.poll(() => field(page)).toEqual({ text: "", focused: false, start: 0 });
  expect(await finds()).toBe(40);
  await page.shot("comment-and-find");

  await page.key("Escape");
  await expect.poll(() => boxText(page)).toBe(null);
  expect([await finds(), await shows()]).toEqual([40, "reader"]);
  await page.key("Escape");
  await expect.poll(finds).toBe(0);
  expect(await shows()).toBe("reader");
  await page.key("Escape");
  await expect.poll(shows).toBe("finder");
});

test("a text field of the reader takes all its keys", async () => {
  makeFiles({ [`${DIR}/fields/plan.md`]: PLAN });
  page = await openPage({ args: [`${DIR}/fields/plan.md`], height: 600 });
  await expect.poll(() => page.eval("document.title")).toBe("Plan");
  await select(page, "migrate", "at once");
  await page.key("c");
  await expect.poll(() => field(page)).toEqual({ text: "", focused: true, start: 0 });
  const top = await scrollTop(page);
  await page.type("/ n j d C m");
  await expect.poll(() => field(page)).toEqual({ text: "/ n j d C m", focused: true, start: 11 });
  // With one tab, the key for the next tab does nothing. It must not go to the field.
  await page.key("l", ["control"]);
  await page.key("h", ["control"]);
  await sleep(200);
  expect([
    await field(page),
    await scrollTop(page),
    await page.eval(`document.querySelector('${FRONT} .find').hidden`),
    await page.eval(`document.querySelector('${FRONT} .sidebar.right')?.hidden ?? true`),
  ]).toEqual([{ text: "/ n j d C m", focused: true, start: 11 }, top, true, true]);
  await page.key("Escape");
  await expect.poll(() => boxText(page)).toBe(null);
  expect(await shows()).toBe("reader");

  await page.key("/");
  await expect
    .poll(() => page.eval(`document.activeElement?.classList.contains('find-query')`))
    .toBe(true);
  await page.type("jdcmG");
  await expect
    .poll(() => page.eval(`document.querySelector('${FRONT} .find-query').value`))
    .toBe("jdcmG");
  expect([await boxText(page), await scrollTop(page), await statusText(page)]).toEqual([
    null,
    top,
    "/\nno matches\nenter done · esc cancel",
  ]);
  await page.key("Escape");
  await expect.poll(() => page.eval(`document.querySelector('${FRONT} .find').hidden`)).toBe(true);
  expect(await shows()).toBe("reader");
});

test("a key goes only to the front tab", async () => {
  makeFiles({
    [`${DIR}/tabs/plan.md`]: PLAN,
    [`${DIR}/tabs/other.md`]: `# Other\n\n${FILLER}\n`,
  });
  page = await openPage({ args: [`${DIR}/tabs`], height: 600 });
  await expect.poll(shows).toBe("finder");
  // The document opens in the new tab, because that tab shows its file list.
  await page.key("t", ["control"]);
  await expect.poll(() => page.eval("document.querySelectorAll('.finder .row').length")).toBe(4);
  expect(
    await page.eval(
      `(() => { const path = location.pathname.replace(/dist\\/page\\/index.html$/, '${DIR}/tabs/plan.md'); return window.mdbRemote.open({ path, root: path.slice(0, path.lastIndexOf('/')), heading: null, mode: 'tab' }) })()`,
    ),
  ).toEqual({ heading: null, result: "tab" });
  await expect.poll(() => page.eval("document.title")).toBe("Plan");
  /** The file list of the first tab, which is in the background. */
  const back = () =>
    page.eval(
      `(() => { const pane = document.querySelector('.tab-pane.background'); return [pane.querySelector('.query').value, pane.querySelector('.prompt .sigil').textContent, pane.querySelector('.row.selected .row-title').textContent, !!pane.querySelector('.finder:not([hidden])')] })()`,
    );
  expect(await back()).toEqual(["", "›", "Other", true]);
  await page.key("j");
  await page.key("j");
  await expect.poll(() => scrollTop(page)).toBe(120);
  await page.key("/");
  await page.type("Filler");
  await page.key("Enter");
  await expect.poll(finds).toBe(40);
  await page.key("Escape");
  await expect.poll(finds).toBe(0);
  await page.key("Escape");
  await expect.poll(shows).toBe("finder");
  await page.type("pl");
  await expect.poll(() => page.eval(`document.querySelector('${FRONT} .query').value`)).toBe("pl");
  await sleep(200);
  expect(await back()).toEqual(["", "›", "Other", true]);
  await page.shot("front-finder");

  await page.key("h", ["control"]);
  await expect
    .poll(() => page.eval(`document.querySelector('.tab.active .tab-label').textContent`))
    .toBe("Files · tabs");
  await page.key("Down");
  await page.key("Enter");
  await expect.poll(() => page.eval("document.title")).toBe("Plan");
  // The second tab still has its file list and its filter.
  expect(
    await page.eval(
      `(() => { const pane = document.querySelector('.tab-pane.background'); return [pane.querySelector('.query').value, !!pane.querySelector('.finder:not([hidden])'), !!pane.querySelector('.reader:not([hidden])')] })()`,
    ),
  ).toEqual(["pl", true, false]);
});

test("the highlights of a tab show only while the tab is in front", async () => {
  makeFiles({ [`${DIR}/marks/plan.md`]: PLAN });
  page = await openPage({ args: [`${DIR}/marks`], height: 600 });
  await expect.poll(shows).toBe("finder");
  await page.key("t", ["control"]);
  await expect.poll(() => page.eval("document.querySelectorAll('.finder .row').length")).toBe(2);
  await page.key("Enter");
  await expect.poll(() => page.eval("document.title")).toBe("Plan");
  await select(page, "migrate", "at once");
  await page.key("c");
  await expect.poll(() => field(page)).toEqual({ text: "", focused: true, start: 0 });
  await page.type("Why?");
  await page.key("Enter");
  await expect.poll(() => field(page)).toEqual({ text: "", focused: false, start: 0 });
  await page.key("Escape");
  await page.key("/");
  await page.type("Filler");
  await page.key("Enter");
  /** The comments and the matches of find that the page shows. */
  const marks = async () => [await highlighted(page), await finds()];
  await expect.poll(marks).toEqual([["migrate all users at once"], 40]);

  await page.key("h", ["control"]);
  await expect.poll(marks).toEqual([[], 0]);
  await page.key("l", ["control"]);
  await expect.poll(marks).toEqual([["migrate all users at once"], 40]);
  await page.key("w", ["control"]);
  await expect
    .poll(async () => [
      await page.eval("document.querySelectorAll('.tab-pane').length"),
      ...(await marks()),
    ])
    .toEqual([1, [], 0]);
  expect(await page.eval("CSS.highlights.size")).toBe(0);
});
