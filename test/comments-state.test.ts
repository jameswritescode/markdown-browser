import { expect, test } from "vitest";
import {
  countComments,
  isNew,
  isShown,
  threadState,
  waitsForAgent,
} from "../src/shared/comments-state.ts";
import type { CommentDraft, CommentMessage, CommentThread } from "../src/shared/types.ts";

const anchor = { quote: "all users", before: "migrate ", after: " at", heading: null, matches: 1 };
const says = (...authors: CommentMessage["author"][]): CommentMessage[] =>
  authors.map((author, at) => ({ author, text: `message ${at}`, at }));
const thread = (change: Partial<CommentThread> = {}): CommentThread => ({
  id: "k7f2",
  anchor,
  resolved: false,
  seen: true,
  messages: says("user"),
  ...change,
});
const draft = (id: string, threadId: string | null): CommentDraft => ({
  id,
  threadId,
  anchor: threadId === null ? anchor : null,
  text: "Hm",
});

test("an open thread waits for the one who did not write its last message", () => {
  expect(threadState(thread())).toBe("waits for the agent");
  expect(threadState(thread({ messages: says("user", "agent") }))).toBe("waits for the user");
  expect(threadState(thread({ messages: says("user", "agent", "user") }))).toBe(
    "waits for the agent",
  );
  expect(threadState(thread({ messages: [] }))).toBe("waits for the user");
});

test("a resolved thread waits for nobody", () => {
  expect(threadState(thread({ resolved: true }))).toBe("resolved");
  expect(threadState(thread({ resolved: true, messages: says("user", "agent") }))).toBe("resolved");
  expect(waitsForAgent(thread({ resolved: true }))).toBe(false);
  expect(waitsForAgent(thread())).toBe(true);
  expect(waitsForAgent(thread({ messages: says("user", "agent") }))).toBe(false);
});

test("a thread shows in the document while it is open, or new", () => {
  expect(isShown(thread())).toBe(true);
  expect(isShown(thread({ resolved: true }))).toBe(false);
  expect(isShown(thread({ resolved: true, seen: false }))).toBe(true);
  expect(isNew(thread({ seen: false }))).toBe(true);
});

test("counts the threads of each state, the new threads, and the drafts", () => {
  const threads = [
    thread({ id: "a" }),
    thread({ id: "b", messages: says("user", "agent"), seen: false }),
    thread({ id: "c", messages: says("user", "agent") }),
    thread({ id: "d", resolved: true, seen: false }),
    thread({ id: "e", resolved: true }),
    thread({ id: "f", resolved: true }),
  ];
  const drafts = [draft("1", null), draft("2", "a")];
  expect(countComments({ threads, drafts })).toEqual({
    open: 3,
    forAgent: 1,
    forUser: 2,
    resolved: 3,
    fresh: 2,
    drafts: 2,
  });
});

test("no document has no comments", () => {
  expect(countComments(null)).toEqual({
    open: 0,
    forAgent: 0,
    forUser: 0,
    resolved: 0,
    fresh: 0,
    drafts: 0,
  });
});
