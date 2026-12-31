import { expect, test } from "vitest";
import {
  byStart,
  newDrafts,
  nextHit,
  nextStop,
  placeCache,
  stopsOf,
} from "../src/page/comment-places.ts";
import { makeAnchor, type Placement } from "../src/shared/anchor.ts";
import type { CommentAnchor, CommentDoc, CommentThread } from "../src/shared/types.ts";

const TEXT = "We migrate all users at once during the night, and then we watch the graphs.";
const anchorOf = (quote: string): CommentAnchor => {
  const start = TEXT.indexOf(quote);
  return makeAnchor(TEXT, start, start + quote.length, null);
};
const thread = (id: string, quote: string, change: Partial<CommentThread> = {}): CommentThread => ({
  id,
  anchor: anchorOf(quote),
  resolved: false,
  seen: true,
  messages: [{ author: "user", text: "Why?", at: 0 }],
  ...change,
});
const found = (start: number): Placement => ({ kind: "found", start, end: start + 1 });
const LOST: Placement = { kind: "lost" };

test("an anchor is placed one time for each render", () => {
  let text: string | null = TEXT;
  let reads = 0;
  const places = placeCache(() => {
    reads++;
    return text;
  });
  const anchor = anchorOf("all users");
  const place = { kind: "found", start: 11, end: 20 };
  expect(places.of("a", anchor)).toEqual(place);
  text = "Different words.";
  expect(places.of("a", anchor)).toEqual(place);
  expect(reads).toBe(1);

  places.clear();
  expect(places.of("a", anchor)).toEqual({ kind: "lost" });
  expect(reads).toBe(2);
});

test("with no document, a comment has no place", () => {
  expect(placeCache(() => null).of("a", anchorOf("all users"))).toEqual({ kind: "lost" });
});

test("the places are in the order of the document, and a lost place is last", () => {
  const places = [LOST, found(30), { kind: "changed", at: 12 }, LOST, found(3)] as Placement[];
  expect(places.sort(byStart)).toEqual([
    found(3),
    { kind: "changed", at: 12 },
    found(30),
    LOST,
    LOST,
  ]);
});

test("only the drafts of new comments have a place of their own", () => {
  const anchor = anchorOf("night");
  const doc: CommentDoc = {
    version: 1,
    path: "/x/plan.md",
    threads: [thread("a", "all users")],
    drafts: [
      { id: "1", threadId: "a", anchor: null, text: "A reply" },
      { id: "2", threadId: null, anchor, text: "A comment" },
    ],
  };
  expect(newDrafts(doc).map(({ id }) => id)).toEqual(["2"]);
  expect(newDrafts(null)).toEqual([]);
});

test("the stops are the threads that show, and the open one, in the order of the document", () => {
  const threads = [
    thread("graphs", "graphs"),
    thread("seen", "night", { resolved: true }),
    thread("users", "all users"),
    thread("new", "once", { resolved: true, seen: false }),
    thread("lost", "users", {
      anchor: {
        quote: "not here",
        before: "nothing",
        after: "like this",
        heading: null,
        matches: 1,
      },
    }),
  ];
  const places = placeCache(() => TEXT);
  const ids = (openId: string | null) => stopsOf(threads, openId, places.of).map(({ id }) => id);
  expect(ids(null)).toEqual(["users", "new", "graphs", "lost"]);
  expect(ids("seen")).toEqual(["users", "new", "seen", "graphs", "lost"]);
});

test("a step goes from the open thread to the next or the previous one, and around", () => {
  const stops = ["a", "b", "c"].map((id, at) => ({ id, place: found(at) }));
  const never = () => {
    throw new Error("the view does not count when a thread is open");
  };
  expect(nextStop(stops, "a", 1, never)).toBe("b");
  expect(nextStop(stops, "c", 1, never)).toBe("a");
  expect(nextStop(stops, "b", -1, never)).toBe("a");
  expect(nextStop(stops, "a", -1, never)).toBe("c");
});

test("with no open thread, a step starts from the top of the view", () => {
  const stops = ["a", "b", "c"].map((id, at) => ({ id, place: found(at) }));
  const from = (first: string | null) => (stop: { id: string }) =>
    first !== null && stop.id >= first;
  // b and c are in the view, or below it.
  expect(nextStop(stops, null, 1, from("b"))).toBe("b");
  expect(nextStop(stops, null, -1, from("b"))).toBe("a");
  // All the stops are in the view: the previous one is the last.
  expect(nextStop(stops, null, 1, from("a"))).toBe("a");
  expect(nextStop(stops, null, -1, from("a"))).toBe("c");
  // All the stops are above the view.
  expect(nextStop(stops, null, 1, from(null))).toBe("a");
  expect(nextStop(stops, null, -1, from(null))).toBe("c");
  // A thread that is open but is not a stop, for example a deleted one.
  expect(nextStop(stops, "gone", 1, from("c"))).toBe("c");
});

test("with no stops, a step goes nowhere", () => {
  expect(nextStop([], null, 1, () => true)).toBeNull();
});

test("a click opens the comment under it, and the next one with each click", () => {
  const doc: CommentDoc = {
    version: 1,
    path: "/x/plan.md",
    threads: [
      thread("users", "all users"),
      thread("seen", "all users", { resolved: true }),
      thread("new", "all users", { resolved: true, seen: false }),
      thread("graphs", "graphs"),
    ],
    drafts: [
      { id: "draft", threadId: null, anchor: anchorOf("all users"), text: "Hm" },
      { id: "reply", threadId: "users", anchor: null, text: "And" },
    ],
  };
  const tried: string[] = [];
  const onUsers = (id: string, anchor: CommentAnchor) => {
    tried.push(id);
    return anchor.quote === "all users";
  };
  expect(nextHit(doc, onUsers, null)).toBe("users");
  // A resolved thread that the user saw has no highlight. The draft of a reply has no passage.
  expect(tried).toEqual(["users", "new", "graphs", "draft"]);
  expect(nextHit(doc, onUsers, "users")).toBe("new");
  expect(nextHit(doc, onUsers, "new")).toBe("draft");
  expect(nextHit(doc, onUsers, "draft")).toBe("users");
  // The open comment is in a different place.
  expect(nextHit(doc, onUsers, "graphs")).toBe("users");
});

test("a click next to all comments opens nothing", () => {
  expect(nextHit(null, () => true, null)).toBeNull();
  const doc: CommentDoc = {
    version: 1,
    path: "/x/plan.md",
    threads: [thread("users", "all users")],
    drafts: [],
  };
  expect(nextHit(doc, () => false, "users")).toBeNull();
});
