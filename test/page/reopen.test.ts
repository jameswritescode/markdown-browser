import { afterEach, expect, test } from "vitest";
import { openPage, type Page } from "./page.ts";

let page: Page;
afterEach(() => page?.close());

test("a document opened from the finder shows only the new document, never the old one", async () => {
  page = await openPage({ args: ["test/fixtures/docs/README.md"], width: 1000, height: 500 });
  await expect.poll(() => page.eval(`document.title`)).toBe("Fixture Docs");
  await page.key("Escape");
  // The old document is on screen until the page handles the Escape key.
  await expect
    .poll(() =>
      page.eval(`document.querySelector('.reader').checkVisibility({ visibilityProperty: true })`),
    )
    .toBe(false);
  expect(
    await page.eval(
      `window.seen = new Set(); const watch = () => { const reader = document.querySelector('.reader'); if (reader.checkVisibility({ visibilityProperty: true })) window.seen.add(reader.querySelector('h1')?.textContent ?? ''); requestAnimationFrame(watch); }; watch(); 'watching'`,
    ),
  ).toBe("watching");
  await page.type("setup");
  await page.key("Enter");
  await expect.poll(() => page.eval(`[...window.seen]`)).toEqual(["Setup Guide"]);
  await page.shot("1-second-doc");
});

test("a document that renders out of sight has the layout that it shows with", async () => {
  page = await openPage({ args: ["test/fixtures/docs"], width: 1000, height: 500 });
  await expect
    .poll(() => page.eval(`!!document.querySelector('.finder:not([hidden])')`))
    .toBe(true);
  expect(
    await page.eval(
      `window.outOfSight = []; const reader = document.querySelector('.reader'); new MutationObserver(() => { const style = getComputedStyle(reader); if (reader.hidden || style.visibility !== 'hidden') return; window.outOfSight.push([style.margin, getComputedStyle(reader.querySelector('.markdown-body')).fontFamily === getComputedStyle(document.documentElement).fontFamily]); }).observe(reader, { attributes: true }); 'watching'`,
    ),
  ).toBe("watching");
  await page.type("setup");
  await page.key("Enter");
  await expect.poll(() => page.eval(`document.title`)).toBe("Setup Guide");
  expect(await page.eval(`window.outOfSight`)).toEqual([["0px", true]]);
});
