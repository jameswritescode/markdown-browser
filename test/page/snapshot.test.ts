import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { openPage, type Page } from "./page.ts";

let page: Page;
afterEach(() => page?.close());

// Absolute paths in the page, and a snapshot with paths relative to the repository and the
// scroll as "top" or "down", because the exact fraction depends on fonts and images.
const HELPERS = `
  window.abs = (path) => location.pathname.replace(/dist\\/page\\/index.html$/, path);
  window.rel = (path) => path.startsWith(window.abs("")) ? path.slice(window.abs("").length) : path;
  window.shape = (s) => ({
    active: s.active,
    tabs: s.tabs.map((t) => ({
      root: window.rel(t.root),
      finder: t.finder,
      index: t.index,
      history: t.history.map((e) => [window.rel(e.path), e.scroll > 0.05 ? "down" : "top"]),
    })),
  });
  true;
`;

const PIPED = { key: "stdin:piped", text: "# Piped\n\nFrom a pipe.\n", title: "Piped" };

test("a snapshot gives the tabs, their history, and the scroll, and restore brings them back", async () => {
  page = await openPage({
    args: ["test/fixtures/pages/showcase.md"],
    twin: ["test/fixtures/docs"],
    width: 1000,
    height: 600,
  });
  await page.eval(HELPERS);
  await page.twinEval(HELPERS);

  // Tab 1: showcase.md, then usage.md, then back to showcase.md, scrolled down.
  await page.scroll(1500);
  await page.eval(
    `window.mdbRemote.open({ path: abs("test/fixtures/pages/usage.md"), root: abs("test/fixtures/pages"), heading: null, mode: "replace" })`,
  );
  await page.key("[", ["control"]);
  await expect.poll(() => page.eval("document.title")).toBe("Markdown showcase");
  // Tab 2: a stdin document. Tab 3: the file list of a folder.
  await page.eval(
    `window.mdbRemote.open({ path: "${PIPED.key}", root: abs("test"), heading: null, mode: "tab", content: ${JSON.stringify(PIPED)} })`,
  );
  await page.eval(
    `window.mdbRemote.open({ path: null, root: abs("test/fixtures/docs"), heading: null, mode: "tab" })`,
  );
  await page.click(".tab");
  await expect.poll(() => page.eval("document.title")).toBe("Markdown showcase");

  const snapshot = await page.eval<{ stdin?: unknown }>("window.mdbRemote.snapshot()");
  const expected = {
    active: 0,
    tabs: [
      {
        root: "test/fixtures/pages",
        finder: false,
        index: 0,
        history: [
          ["test/fixtures/pages/showcase.md", "down"],
          ["test/fixtures/pages/usage.md", "top"],
        ],
      },
      { root: "test", finder: false, index: 0, history: [["stdin:piped", "top"]] },
      { root: "test/fixtures/docs", finder: true, index: -1, history: [] },
    ],
  };
  expect(await page.eval(`shape(${JSON.stringify(snapshot)})`)).toEqual(expected);

  // The twin is a new mdb with only a file list. The main process gives the stdin text.
  snapshot.stdin = { [PIPED.key]: { text: PIPED.text, title: PIPED.title, base: "/" } };
  await page.twinEval(`window.mdbRemote.restore(${JSON.stringify(snapshot)})`);
  expect(await page.twinEval("shape(window.mdbRemote.snapshot())")).toEqual(expected);
  expect(
    await page.twinEval(`[
      document.title,
      document.querySelectorAll(".tab").length,
      document.querySelector(".reader:not([hidden]) .reader-scroll").scrollTop > 0,
      document.querySelectorAll(".tab-pane")[1]?.querySelector(".markdown-body h1")?.textContent,
    ]`),
  ).toEqual(["Markdown showcase", 3, true, "Piped"]);

  // The history works after a restore: forward goes to usage.md, at the top.
  await page.twinEval(
    `window.dispatchEvent(new KeyboardEvent("keydown", { key: "]", ctrlKey: true }))`,
  );
  await expect.poll(() => page.twinEval("document.title")).toBe("mdb usage guide");
});

test("a page that starts with a snapshot shows its tabs, not the start document", async () => {
  const pages = join(import.meta.dirname, "..", "fixtures", "pages");
  page = await openPage({
    args: ["test/fixtures/docs"],
    snapshot: {
      version: 1,
      active: 1,
      tabs: [
        { root: pages, finder: true, history: [], index: -1 },
        {
          root: pages,
          finder: false,
          history: [{ path: join(pages, "usage.md"), scroll: 0 }],
          index: 0,
        },
      ],
    },
  });
  await expect
    .poll(() =>
      page.eval(
        `[document.title, document.querySelectorAll(".tab").length, document.querySelectorAll(".finder").length]`,
      ),
    )
    .toEqual(["mdb usage guide", 2, 1]);
});

test("a snapshot while a document loads does not give it the scroll of the last document", async () => {
  page = await openPage({ args: ["test/fixtures/pages/showcase.md"], width: 1000, height: 600 });
  await page.eval(HELPERS);
  await page.scroll(1500);
  // Take snapshots between the history step and the render: microtasks run before the IPC reply.
  const scrolls = await page.eval<number[]>(`(async () => {
    const opened = window.mdbRemote.open({ path: abs("test/fixtures/pages/usage.md"), root: abs("test/fixtures/pages"), heading: null, mode: "replace" });
    const seen = [];
    for (let i = 0; i < 200; i++) {
      const history = window.mdbRemote.snapshot().tabs[0].history;
      if (history.length === 2) seen.push(history[1].scroll);
      await Promise.resolve();
    }
    await opened;
    return seen;
  })()`);
  expect(scrolls.length).toBeGreaterThan(0);
  expect(scrolls.every((scroll) => scroll === 0)).toBe(true);
  await expect.poll(() => page.eval("document.title")).toBe("mdb usage guide");
  const history = await page.eval<{ scroll: number }[]>(
    "window.mdbRemote.snapshot().tabs[0].history",
  );
  expect(history[1]!.scroll).toBe(0);
});

test("a page gives no snapshot while it restores one", async () => {
  page = await openPage({ args: ["test/fixtures/pages/showcase.md"], width: 1000, height: 600 });
  await page.eval(HELPERS);
  const during = await page.eval<unknown>(`(async () => {
    const snapshot = window.mdbRemote.snapshot();
    const restored = window.mdbRemote.restore(snapshot);
    const during = window.mdbRemote.snapshot();
    await restored;
    return during;
  })()`);
  expect(during).toBeNull();
  expect(await page.eval("window.mdbRemote.snapshot().tabs.length")).toBe(1);
});

const notes = (token: string) =>
  `window.mdbRemote.open({ path: "stdin:title:Notes", root: abs("test/fixtures/pages"), heading: null, mode: "tab", token: ${JSON.stringify(token)}, content: { key: "stdin:title:Notes", text: "# Notes\\n\\nPiped.", title: "Notes" } }).then((x) => x.result)`;

test("the snapshot of a page that waits for its stdin document names the tab that waits", async () => {
  page = await openPage({ args: ["test/fixtures/pages", "--wait-token=t"] });
  await page.eval(HELPERS);
  await expect.poll(() => page.eval(`window.mdbRemote.snapshot()?.waiting ?? null`)).toBe(0);
  expect(await page.eval(notes("t"))).toBe("tab");
  await expect.poll(() => page.eval(`document.title`)).toBe("Notes");
  expect(await page.eval(`window.mdbRemote.snapshot()?.waiting ?? null`)).toBeNull();
});

test("a page that comes back while a tab waits keeps its tabs, and the document lands in that tab", async () => {
  const pages = join(import.meta.dirname, "..", "fixtures", "pages");
  page = await openPage({
    args: ["test/fixtures/pages", "--wait-token=t"],
    snapshot: {
      version: 1,
      active: 1,
      tabs: [
        {
          root: pages,
          finder: false,
          history: [{ path: join(pages, "usage.md"), scroll: 0 }],
          index: 0,
        },
        { root: pages, finder: false, history: [], index: -1 },
      ],
      waiting: 1,
    },
  });
  await page.eval(HELPERS);
  await expect.poll(() => page.eval(`document.querySelectorAll(".tab").length`)).toBe(2);
  // The tab waits again, so that it shows the file list if the document does not come.
  expect(await page.eval(`window.mdbRemote.snapshot()?.waiting ?? null`)).toBe(1);
  await page.eval(notes("t"));
  await expect
    .poll(() =>
      page.eval(`[...document.querySelectorAll(".tab .tab-label")].map((t) => t.textContent)`),
    )
    .toEqual(["mdb usage guide", "Notes"]);
});
