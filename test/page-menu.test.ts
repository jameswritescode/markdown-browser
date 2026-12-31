import { expect, test } from "vitest";
import { menuItems } from "../src/main/page-menu.ts";

const at = { x: 10, y: 20 };
const ids = (selectionText: string, linkURL: string) =>
  menuItems({ ...at, selectionText, linkURL }).map((item) => item.id);

test("a selection gives Copy and Comment, with their keys", () => {
  const items = menuItems({ ...at, selectionText: "some words", linkURL: "" }, "darwin");
  expect(items).toEqual([
    { id: "copy", label: "Copy", enabled: true, shortcut: "cmd+c" },
    { id: "comment", label: "Comment", enabled: true, shortcut: "c" },
  ]);
  const linux = menuItems({ ...at, selectionText: "some words", linkURL: "" }, "linux");
  expect(linux[0]!.shortcut).toBe("ctrl+shift+c");
});

test("a link gives Copy link address", () => {
  expect(menuItems({ ...at, selectionText: "", linkURL: "https://example.com/" })).toEqual([
    { id: "copy-link", label: "Copy link address", enabled: true, shortcut: "" },
  ]);
});

test("a selection in a link gives the items of both", () => {
  expect(ids("words", "https://example.com/")).toEqual(["copy", "comment", "copy-link"]);
});

test("a click on no selection and no link gives no items, so mdb shows no menu", () => {
  expect(ids("", "")).toEqual([]);
});
