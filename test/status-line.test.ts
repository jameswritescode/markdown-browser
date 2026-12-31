import { expect, test } from "vitest";
import { statusLine, type StatusInput } from "../src/page/status-line.ts";

const NO_COMMENTS = { open: 0, forAgent: 0, forUser: 0, fresh: 0, drafts: 0, resolved: 0 };
const DOC_HINTS = "/ find · c comment · esc files · ctrl+b outline · ctrl+[ back";

const input = (change: Partial<StatusInput> = {}): StatusInput => ({
  path: "/r/docs/plan.md",
  root: "/r",
  doc: { title: "Plan" },
  percent: 40,
  tab: "",
  notice: "",
  find: { open: false, query: "", at: -1, count: 0 },
  comments: { counts: NO_COMMENTS, hints: null },
  tabHints: "",
  ...change,
});

test("a document shows its path in the folder, how far down it is, and its keys", () => {
  expect(statusLine(input())).toEqual({
    where: "docs/plan.md · 40%",
    showWhere: true,
    comments: "",
    showComments: false,
    findCount: "",
    hints: DOC_HINTS,
  });
  expect(statusLine(input({ path: "/other/plan.md" })).where).toBe("/other/plan.md · 40%");
});

test("with more than one tab, the line has the place of the tab and the tab keys", () => {
  const line = statusLine(input({ tab: "2 of 5", tabHints: " · ctrl+t new tab · ctrl+w close" }));
  expect(line.where).toBe("docs/plan.md · 2 of 5 · 40%");
  expect(line.hints).toBe(`${DOC_HINTS} · ctrl+t new tab · ctrl+w close`);
});

test("a stdin document shows its title, and has no comment key", () => {
  const line = statusLine(input({ path: "stdin:1", doc: { title: "Notes" } }));
  expect(line.where).toBe("Notes · 40%");
  expect(line.hints).toBe("/ find · esc files · ctrl+b outline · ctrl+[ back");
  expect(statusLine(input({ path: "stdin:1", doc: null })).where).toBe("stdin · missing");
});

test("a missing file shows only the key to the file list", () => {
  const counts = { ...NO_COMMENTS, open: 2 };
  const line = statusLine(
    input({ doc: null, comments: { counts, hints: "esc close" }, tabHints: " · tabs" }),
  );
  expect(line).toMatchObject({
    where: "docs/plan.md · missing",
    hints: "esc files · tabs",
    comments: "2 open",
    showComments: false,
  });
});

test("a notice comes after the place, also when the reader has no document", () => {
  expect(statusLine(input({ notice: "no open comments" })).where).toBe(
    "docs/plan.md · 40% · no open comments",
  );
  expect(statusLine(input({ path: null, doc: null, notice: "wait" })).where).toBe(" · wait");
  expect(statusLine(input({ path: null, doc: null })).where).toBe("");
});

test("the comments show as counts, and resolved threads only when there is nothing else", () => {
  const counts = (change: Partial<typeof NO_COMMENTS>) =>
    statusLine(input({ comments: { counts: { ...NO_COMMENTS, ...change }, hints: null } }));
  expect(counts({ open: 2, fresh: 1, drafts: 1, resolved: 3 })).toMatchObject({
    comments: "2 open · 1 new · 1 draft",
    showComments: true,
  });
  expect(counts({ drafts: 2 }).comments).toBe("2 drafts");
  expect(counts({ resolved: 3 }).comments).toBe("3 resolved");
  expect(counts({})).toMatchObject({ comments: "", showComments: false });
});

test("the open find field takes the place of the path and the counts, and has its own keys", () => {
  const comments = { counts: { ...NO_COMMENTS, open: 1 }, hints: "esc close" };
  const find = { open: true, query: "plan", at: 1, count: 3 };
  expect(statusLine(input({ find, comments, tabHints: " · tabs", notice: "note" }))).toEqual({
    where: "docs/plan.md · 40% · note",
    showWhere: false,
    comments: "1 open",
    showComments: false,
    findCount: "2 of 3",
    hints: "enter done · esc cancel",
  });
  expect(statusLine(input({ find: { ...find, at: -1, count: 0 } })).findCount).toBe("no matches");
  expect(statusLine(input({ find: { ...find, query: "", at: -1, count: 0 } })).findCount).toBe("");
});

test("matches that stay after the field closed take the place of the path", () => {
  const find = { open: false, query: "plan", at: 0, count: 3 };
  expect(statusLine(input({ find, notice: "note", tabHints: " · tabs" }))).toMatchObject({
    where: "/plan · 1 of 3",
    showWhere: true,
    hints: "n next · N previous · esc clear",
  });
});

test("the keys of a comment come before the keys of the matches and of the document", () => {
  const comments = { counts: NO_COMMENTS, hints: "enter reply · esc close" };
  const find = { open: false, query: "plan", at: 0, count: 3 };
  expect(statusLine(input({ comments, find, tabHints: " · tabs" })).hints).toBe(
    "enter reply · esc close",
  );
  expect(statusLine(input({ comments, tabHints: " · tabs" })).hints).toBe(
    "enter reply · esc close",
  );
});
