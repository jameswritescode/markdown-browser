import { expect, test } from "vitest";
import { pageTitle, tabLabels } from "../src/page/tab-labels.ts";

test("a tab shows its document's title, as the file list does", () => {
  expect(tabLabels([{ path: "/r/plan.md", root: "/r", title: "Tabs plan" }])).toEqual([
    "Tabs plan",
  ]);
});

test("a tab with no title yet shows its file name", () => {
  expect(tabLabels([{ path: "/r/plan.md", root: "/r", title: null }])).toEqual(["plan.md"]);
});

test("tabs with the same title add the file name, then the folder", () => {
  expect(
    tabLabels([
      { path: "/r/api/plan.md", root: "/r/api", title: "Plan" },
      { path: "/r/web/plan.md", root: "/r/web", title: "Plan" },
      { path: "/r/notes.md", root: "/r", title: "Plan" },
      { path: "/r/spec.md", root: "/r", title: "Spec" },
    ]),
  ).toEqual(["Plan · api", "Plan · web", "Plan · notes.md", "Spec"]);
});

test("a tab on its finder shows the folder", () => {
  expect(tabLabels([{ path: null, root: "/x/docs", title: null }])).toEqual(["Files · docs"]);
});

test("a stdin tab shows its title, with no suffix", () => {
  expect(
    tabLabels([
      { path: "stdin:title:Work summary", root: "/r", title: "Work summary" },
      { path: "stdin:1", root: "/r", title: "Notes" },
      { path: "stdin:2", root: "/r", title: "Notes" },
      { path: "stdin:3", root: "/r", title: null },
    ]),
  ).toEqual(["Work summary", "Notes", "Notes", "stdin"]);
});

test("the page title is the document's title, as its tab shows it alone", () => {
  expect(pageTitle({ path: "/r/plan.md", root: "/r", title: "Tabs plan" })).toBe("Tabs plan");
  expect(pageTitle({ path: "/r/plan.md", root: "/r", title: null })).toBe("plan.md");
  expect(pageTitle({ path: "stdin:1", root: "/r", title: null })).toBe("stdin");
});

test("the page title of a file list is its folder", () => {
  expect(pageTitle({ path: null, root: "/x/docs", title: null })).toBe("docs");
  expect(pageTitle({ path: null, root: "/", title: null })).toBe("/");
});
