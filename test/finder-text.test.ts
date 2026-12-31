import { expect, test } from "vitest";
import { finderText, type FinderTextInput } from "../src/page/finder-text.ts";

const input = (change: Partial<FinderTextInput> = {}): FinderTextInput => ({
  mode: "filter",
  query: "",
  rows: 12,
  docs: 12,
  truncated: false,
  root: "/r",
  ...change,
});

test("the filter shows the number of docs, and how many match the query", () => {
  expect(finderText(input())).toEqual({
    empty: "",
    count: "12 docs",
    hints: "enter open · / search text · esc clear · ctrl+c quit",
    sigil: "›",
  });
  expect(finderText(input({ query: "pl", rows: 3 })).count).toBe("3 of 12 docs");
  expect(finderText(input({ query: "zz", rows: 0 }))).toMatchObject({
    empty: 'No docs match "zz"',
    count: "0 of 12 docs",
  });
});

test("the text search shows the number of matches", () => {
  expect(finderText(input({ mode: "search", rows: 0 }))).toEqual({
    empty: "",
    count: "search text · 12 docs",
    hints: "enter open · esc back to filter",
    sigil: "/",
  });
  expect(finderText(input({ mode: "search", query: "a", rows: 1 })).count).toBe(
    "1 match · 12 docs",
  );
  expect(finderText(input({ mode: "search", query: "a", rows: 2 })).count).toBe(
    "2 matches · 12 docs",
  );
  expect(finderText(input({ mode: "search", query: "zz", rows: 0 })).empty).toBe(
    'No text matches "zz"',
  );
});

test("a folder with no markdown files says so, also with a query", () => {
  expect(finderText(input({ docs: 0, rows: 0, query: "a" }))).toMatchObject({
    empty: "No markdown files in /r",
    count: "0 of 0 docs",
  });
});

test("a scan that stopped at the limit shows the limit", () => {
  expect(finderText(input({ truncated: true, docs: 5000, rows: 5000 })).count).toBe(
    "showing first 5,000 docs",
  );
  expect(finderText(input({ truncated: true, docs: 5000, rows: 2, query: "a" })).count).toBe(
    "2 of showing first 5,000 docs",
  );
});
