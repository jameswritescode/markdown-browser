import { afterEach, expect, test } from "vitest";
import { openPage, type Page } from "./page.ts";

let page: Page;
afterEach(() => page?.close());

const STDIN_DOC = `{ text: "# From the twin\\n", title: "Twin", base: "/" }`;

test("two pages in one process each have their own start options, stdin documents, and quit", async () => {
  page = await openPage({
    args: ["test/fixtures/pages/showcase.md"],
    twin: ["test/fixtures/pages/usage.md"],
  });
  const openPath = "window.mdb.start().then((s) => s.openPath.split('/').pop())";
  expect([await page.eval(openPath), await page.twinEval(openPath)]).toEqual([
    "showcase.md",
    "usage.md",
  ]);

  await page.twinEval(`window.mdb.putStdin("stdin:twin", ${STDIN_DOC})`);
  const rendered = "window.mdb.render('stdin:twin').then((r) => Boolean(r.missing))";
  expect([await page.twinEval(rendered), await page.eval(rendered)]).toEqual([false, true]);

  await page.twinEval("window.mdb.quit()");
  await expect.poll(() => page.log.includes("twin-quit")).toBe(true);
  expect(page.log).not.toContain("quit");
  await page.eval("window.mdb.quit()");
  await expect.poll(() => page.log.includes("quit")).toBe(true);
});
