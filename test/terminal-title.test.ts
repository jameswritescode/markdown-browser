import { expect, test } from "vitest";
import { terminalTitle } from "../src/core/terminal-title.ts";

test("the terminal title names mdb and what the pane shows", () => {
  expect(terminalTitle("Tabs plan")).toBe("mdb · Tabs plan");
});

test("a page with no title gives only the name of mdb", () => {
  expect(terminalTitle("")).toBe("mdb");
  expect(terminalTitle("  \n ")).toBe("mdb");
  expect(terminalTitle("mdb")).toBe("mdb");
});

test("a title cannot send control characters to the terminal", () => {
  expect(terminalTitle("a\u001b]2;b\u0007c\u009dd\u007fe")).toBe("mdb · a]2;bcde");
  expect(terminalTitle("one\n  two\tthree")).toBe("mdb · one two three");
});

test("a long title is cut", () => {
  const title = terminalTitle("x".repeat(500));
  expect(title).toBe(`mdb · ${"x".repeat(99)}…`);
});
