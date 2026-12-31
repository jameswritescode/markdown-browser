import { expect, test } from "vitest";
import { makeAnchor, placeAnchor, placeStart } from "../src/shared/anchor.ts";
import { sourceText } from "../src/core/source-text.ts";
import { ANCHOR_CASES, passageIn } from "./fixtures/anchors.ts";

test("an anchor holds the quote and about 60 characters on each side", () => {
  const text = `${"a ".repeat(100)}\n\n the quote \n${"b".repeat(100)}`;
  const [start, end] = passageIn(text, "the quote");
  expect(makeAnchor(text, start - 1, end + 2, "Rollout")).toEqual({
    quote: "the quote",
    before: `${"a ".repeat(30)}`,
    after: ` ${"b".repeat(59)}`,
    heading: "Rollout",
    matches: 1,
  });
});

test.each(ANCHOR_CASES)("$name: $expect", ({ before, quote, nth, after, expect: kind, lines }) => {
  const old = sourceText(before, "/x/doc.md");
  const anchor = makeAnchor(old.text, ...passageIn(old.text, quote, nth), null);
  expect(placeAnchor(old.text, anchor)).toMatchObject({ kind: "found" });

  const now = sourceText(after, "/x/doc.md");
  const place = placeAnchor(now.text, anchor);
  if (kind === "not found") return expect(place.kind).not.toBe("found");
  expect(place.kind).toBe(kind);
  if (place.kind === "found") {
    expect(now.linesAt(place.start, place.end)).toEqual(lines);
    expect(now.text.slice(place.start, place.end).replace(/\s/g, "")).toBe(
      quote.replace(/\s/g, ""),
    );
  }
  if (place.kind === "changed") expect(now.linesAt(place.at, place.at + 1)).toEqual(lines);

  // The page has different white space between the blocks.
  for (const text of [now.text.replace(/\n/g, ""), now.text.replace(/\s+/g, " \n\t ")])
    expect(placeAnchor(text, anchor).kind).toBe(kind);
});

test("a lost place comes after all others", () => {
  expect(placeStart({ kind: "found", start: 3, end: 5 })).toBe(3);
  expect(placeStart({ kind: "changed", at: 4 })).toBe(4);
  expect(placeStart({ kind: "lost" })).toBe(Infinity);
});

test("an anchor with no text, or a document with no text, has no place", () => {
  expect(
    placeAnchor("abc", { quote: " ", before: "a", after: "b", heading: null, matches: 1 }).kind,
  ).toBe("lost");
  expect(
    placeAnchor("", { quote: "abc", before: "", after: "", heading: null, matches: 1 }).kind,
  ).toBe("lost");
});

test("a passage at the start and at the end of the document has a place", () => {
  const start = makeAnchor("First words. The rest of it.", 0, 5, null);
  expect(placeAnchor("First words are here now.", start)).toEqual({
    kind: "found",
    start: 0,
    end: 5,
  });
  const text = "The rest of it. Last";
  const end = makeAnchor(text, 16, 20, null);
  expect(placeAnchor("New words. Last", end)).toEqual({ kind: "found", start: 11, end: 15 });
});
