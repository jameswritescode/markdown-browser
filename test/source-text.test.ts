import { expect, test } from "vitest";
import { sourceText } from "../src/core/source-text.ts";
import { passageIn } from "./fixtures/anchors.ts";

const linesOf = (markdown: string, quote: string) => {
  const source = sourceText(markdown, "/x/doc.md");
  return source.linesAt(...passageIn(source.text, quote));
};

test("the text has no frontmatter, no diagrams, and no tags", () => {
  const { text } = sourceText(
    '---\ntitle: Secret\n---\n# A &amp; B\n\n```mermaid\nflowchart LR\n```\n\n<b class="x>y">bold</b> <script>no()</script>&lt;i&gt;\n',
    "/x/doc.md",
  );
  expect(text.replace(/\s+/g, " ").trim()).toBe("A & B bold <i>");
});

test("the lines are those of the blocks that hold the text", () => {
  const markdown = "# Title\n\nOne\ntwo\nthree\n\n> [!NOTE]\n> Quoted\n\n1. First\n   - Nested\n";
  expect(linesOf(markdown, "Title")).toEqual([1, 1]);
  expect(linesOf(markdown, "two")).toEqual([3, 5]);
  expect(linesOf(markdown, "Nested")).toEqual([11, 11]);
  expect(linesOf(markdown, "three")).toEqual([3, 5]);
  expect(linesOf(markdown, "First Nested")).toEqual([10, 11]);
});

test("raw HTML has the lines of its block", () => {
  expect(linesOf("Hi\n\n<div>\n<p>In HTML</p>\n</div>\n\nBye\n", "In HTML")).toEqual([3, 5]);
});

test("an empty document has no text", () => {
  const source = sourceText("", "/x/doc.md");
  expect(source.text.trim()).toBe("");
  expect(source.linesAt(0, 0)).toEqual([1, 1]);
});
