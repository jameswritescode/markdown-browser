import { expect, test } from "vitest";
import {
  type DraftState,
  draftDrop,
  draftSave,
  hasUnseen,
  sendChange,
} from "../src/page/comment-changes.ts";
import type { CommentThread } from "../src/shared/types.ts";

const anchor = { quote: "all users", before: "migrate ", after: " at", heading: null, matches: 1 };
const box = (change: Partial<DraftState> = {}): DraftState => ({
  threadId: null,
  anchor,
  draftId: "d1",
  saved: null,
  stored: false,
  ...change,
});
const thread = (id: string, messages: number, seen: boolean, resolved = false): CommentThread => ({
  id,
  anchor,
  resolved,
  seen,
  messages: Array.from({ length: messages }, (_, at) => ({
    author: at % 2 ? "agent" : "user",
    text: `message ${at}`,
    at,
  })),
});

test("the text of a new comment is saved as a draft with its passage", () => {
  expect(draftSave(box(), "Why? ")).toEqual({
    text: "Why? ",
    change: { kind: "draft", draft: { id: "d1", threadId: null, anchor, text: "Why? " } },
  });
});

test("the draft of a reply has its thread, and no passage", () => {
  expect(draftSave(box({ threadId: "k7f2" }), "And")).toEqual({
    text: "And",
    change: { kind: "draft", draft: { id: "d1", threadId: "k7f2", anchor: null, text: "And" } },
  });
});

test("a text that the store has is not saved again", () => {
  expect(draftSave(box({ saved: "Why?", stored: true }), "Why?")).toBeNull();
  expect(draftSave(box(), "")).toBeNull();
  expect(draftSave(box(), " \n")).toBeNull();
});

test("a field with no text drops the draft that the store has", () => {
  const drop = { text: null, change: { kind: "drop-draft", id: "d1" } };
  expect(draftSave(box({ saved: "Why?", stored: true }), "")).toEqual(drop);
  expect(draftSave(box({ saved: "Why?", stored: true }), "  ")).toEqual(drop);
});

test("after a save that failed, the same text is saved again", () => {
  expect(draftSave(box({ saved: null, stored: true }), "Why?")?.change.kind).toBe("draft");
});

test("a box that closes without its text drops the draft, if the store can have one", () => {
  expect(draftDrop(box({ stored: true }))).toEqual({ kind: "drop-draft", id: "d1" });
  expect(draftDrop(box({ saved: "Why?", stored: true }))).toEqual({ kind: "drop-draft", id: "d1" });
  expect(draftDrop(box())).toBeNull();
});

test("the text of the box makes a new comment, or a message in its thread", () => {
  expect(sendChange(box(), " Why?\n")).toEqual({
    kind: "add",
    anchor,
    text: "Why?",
    draftId: "d1",
  });
  expect(sendChange(box({ threadId: "k7f2" }), "And")).toEqual({
    kind: "message",
    id: "k7f2",
    author: "user",
    text: "And",
    read: null,
    draftId: "d1",
  });
  expect(sendChange(box(), " \n")).toBeNull();
});

test("an answer of the agent is a change that the user did not see", () => {
  const before = [thread("a", 1, true), thread("b", 1, true)];
  expect(hasUnseen(before, [thread("a", 2, false), thread("b", 1, true)])).toBe(true);
  // A second answer to a thread that was new already.
  expect(hasUnseen([thread("a", 2, false)], [thread("a", 4, false)])).toBe(true);
  // The agent resolved the thread with no words.
  expect(hasUnseen(before, [thread("a", 1, false, true), thread("b", 1, true)])).toBe(true);
  // A new thread from the user, for example from a different pane.
  expect(hasUnseen(before, [...before, thread("c", 1, true)])).toBe(false);
  expect(hasUnseen([], [thread("c", 2, false)])).toBe(true);
});

test("a thread that was new and has no more messages is not a change", () => {
  const before = [thread("a", 2, false), thread("b", 1, true)];
  expect(hasUnseen(before, before)).toBe(false);
  // The user saw the thread, or deleted it.
  expect(hasUnseen(before, [thread("a", 2, true), thread("b", 1, true)])).toBe(false);
  expect(hasUnseen(before, [thread("b", 1, true)])).toBe(false);
  // A draft does not change the threads.
  expect(hasUnseen(before, [thread("a", 2, false), thread("b", 1, true)])).toBe(false);
});
