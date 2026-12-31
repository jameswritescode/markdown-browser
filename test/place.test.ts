import { expect, test } from "vitest";
import { blockAfter, firstBelow, placeAfter } from "../src/page/place.ts";

test("firstBelow finds the first item that ends below the top of the view", () => {
  const bottoms = [10, 20, 20, 30, 40];
  const at = (top: number) => firstBelow(bottoms.length, (i) => bottoms[i]!, top);
  expect(at(0)).toBe(0);
  expect(at(10)).toBe(1);
  expect(at(25)).toBe(3);
  expect(at(39)).toBe(4);
  expect(at(40)).toBe(-1);
  expect(firstBelow(0, () => 0, 0)).toBe(-1);
});

test("placeAfter moves the scroll as far as the text moved", () => {
  // The text was 5 above the top of the view, and is now 200 below it.
  expect(placeAfter({ offset: -5, scroll: 400 }, { offset: 200, scroll: 400, max: 2000 })).toBe(
    605,
  );
  expect(placeAfter({ offset: 0, scroll: 400 }, { offset: 0, scroll: 400, max: 2000 })).toBe(400);
});

test("placeAfter keeps the top of the document at the top", () => {
  expect(placeAfter({ offset: 16, scroll: 0 }, { offset: 90, scroll: 0, max: 2000 })).toBe(0);
});

test("placeAfter keeps a scroll that came before the layout changed", () => {
  // The page scrolled by 60 after the place was saved, and then the text moved by 100.
  expect(placeAfter({ offset: 0, scroll: 400 }, { offset: 40, scroll: 460, max: 2000 })).toBe(560);
});

test("placeAfter undoes the scroll of a document that got too short for a moment", () => {
  // The browser moved the scroll from 900 to the new end, 700. That is not a scroll of the user.
  expect(placeAfter({ offset: 0, scroll: 900 }, { offset: -300, scroll: 700, max: 700 })).toBe(400);
});

test("blockAfter finds the block of the view in the new document", () => {
  const old = ["title", "a", "b", "c", "end"];
  const after = (at: number, now: string[]) => blockAfter(old, at, now);
  expect(after(2, old)).toBe(2);
  expect(after(2, ["title", "new", "new 2", "a", "b", "c", "end"])).toBe(4);
  expect(after(3, ["title", "b", "c", "end"])).toBe(2);
  // Changes above and below the block.
  expect(after(2, ["title", "new", "a", "b", "c", "end", "more"])).toBe(3);
  // The block of the view changed: it is between the same neighbors.
  expect(after(2, ["title", "new", "a", "b changed", "c", "end"])).toBe(3);
  // The block and all after it went away.
  expect(after(3, ["title", "a"])).toBe(1);
  expect(after(0, [])).toBe(-1);
});

test("blockAfter prefers the nearest of equal blocks", () => {
  const old = ["x", "rule", "y", "rule", "z"];
  expect(blockAfter(old, 3, ["x2", "rule", "y2", "rule", "z2"])).toBe(3);
  expect(blockAfter(old, 1, ["x2", "rule", "y2", "rule", "z2"])).toBe(1);
});
