import { expect, test } from "vitest";
import { controlMessage, controlReply } from "../src/shared/control-messages.ts";

const open = { cmd: "open", path: "/d/a.md", root: "/d", heading: null, mode: "tab" };

test("an open message is read with and without the fields that an older mdb leaves out", () => {
  expect(controlMessage(open)).toEqual(open);
  expect(controlMessage({ cmd: "open", path: "/d/a.md", heading: "x" })).toEqual({
    cmd: "open",
    path: "/d/a.md",
    heading: "x",
  });
  const stdin = {
    ...open,
    path: "stdin:1",
    content: { key: "stdin:1", text: "# A", title: null, sentAt: 4 },
    token: "t0k",
  };
  expect(controlMessage(stdin)).toEqual(stdin);
  expect(controlMessage({ ...open, path: null })).toEqual({ ...open, path: null });
});

test("an open message keeps a field that a newer mdb added, for the pane that gets it", () => {
  expect(controlMessage({ ...open, later: [1] })).toEqual({ ...open, later: [1] });
});

test("a mode that this mdb does not know opens a new tab", () => {
  expect(controlMessage({ ...open, mode: "window" })).toEqual({ ...open, mode: undefined });
});

test("a message that is not an open message gives an error for the sender", () => {
  expect(controlMessage({ cmd: "close" })).toEqual({ error: "unknown command close" });
  expect(controlMessage({ path: "/a.md" })).toEqual({ error: "unknown command undefined" });
  for (const bad of [
    null,
    7,
    "open",
    [open],
    { cmd: "open" },
    { ...open, path: 3 },
    { ...open, heading: 1 },
    { ...open, root: null },
    { ...open, mode: 2 },
    { ...open, content: { key: "k" } },
    { ...open, token: 9 },
  ])
    expect(controlMessage(bad)).toEqual({ error: expect.stringMatching(/^mdb got a message/) });
});

test("a reply is read: an error, the place of the document, or the queue", () => {
  expect(controlReply({ error: "boom" })).toEqual({ error: "boom" });
  expect(controlReply({ ok: true, heading: null, result: "tab" })).toEqual({
    ok: true,
    heading: null,
    result: "tab",
  });
  expect(controlReply({ ok: true, heading: false, result: "queued" })).toEqual({
    ok: true,
    heading: false,
    result: "queued",
  });
});

test("a reply from an older mdb has no result, and a reply from a newer mdb can have more", () => {
  expect(controlReply({ ok: true })).toEqual({ ok: true });
  expect(controlReply({ ok: true, heading: true, result: "tab", later: 1 })).toEqual({
    ok: true,
    heading: true,
    result: "tab",
    later: 1,
  });
  // The CLI then says that the pane shows the document.
  expect(controlReply({ ok: true, result: "window" })).toEqual({ ok: true, result: undefined });
});

test("a value that is not a reply is not read", () => {
  for (const bad of [null, "ok", [], {}, { ok: false }, { error: 3 }, { ok: true, heading: "x" }])
    expect(controlReply(bad)).toBeNull();
  expect(controlReply({ ok: true, result: 3 })).toBeNull();
});
