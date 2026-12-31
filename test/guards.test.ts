import { expect, test } from "vitest";
import { isPaneSnapshot, isStartOptions } from "../src/shared/guards.ts";

const start = {
  root: "/r",
  openPath: null,
  background: "transparent",
  heading: null,
  tab: null,
  waitToken: null,
};
const snapshot = {
  version: 1,
  active: 0,
  tabs: [{ root: "/r", finder: false, history: [{ path: "/r/a.md", scroll: 0.5 }], index: 0 }],
};

test("start options from a different process are good only with all their fields", () => {
  expect(isStartOptions(start)).toBe(true);
  expect(isStartOptions({ ...start, openPath: "/r/a.md", heading: "x", tab: "w:1" })).toBe(true);
  expect(isStartOptions({ ...start, paneId: "42", snapshot })).toBe(true);
  for (const bad of [null, "x", [], {}, { ...start, root: 1 }, { ...start, background: "pink" }])
    expect(isStartOptions(bad)).toBe(false);
  const { waitToken: _, ...old } = start;
  expect(isStartOptions(old)).toBe(false);
  expect(isStartOptions({ ...start, paneId: 42 })).toBe(false);
  expect(isStartOptions({ ...start, snapshot: { ...snapshot, version: 2 } })).toBe(false);
});

test("start options keep a field that a newer mdb added", () => {
  expect(isStartOptions({ ...start, later: true })).toBe(true);
});

test("a snapshot is good with and without its optional parts", () => {
  expect(isPaneSnapshot(snapshot)).toBe(true);
  expect(isPaneSnapshot({ ...snapshot, tabs: [] })).toBe(true);
  expect(
    isPaneSnapshot({
      ...snapshot,
      waiting: 0,
      stdin: { "stdin:1": { text: "# A", title: null, base: "/r", sentAt: 3 } },
      later: 1,
    }),
  ).toBe(true);
});

test("a damaged snapshot is not a snapshot", () => {
  const tab = snapshot.tabs[0]!;
  for (const bad of [
    null,
    { ...snapshot, version: 2 },
    { ...snapshot, active: "0" },
    { ...snapshot, tabs: {} },
    { ...snapshot, tabs: [{ ...tab, finder: 1 }] },
    { ...snapshot, tabs: [{ ...tab, history: [{ path: "/r/a.md" }] }] },
    { ...snapshot, tabs: [{ ...tab, index: null }] },
    { ...snapshot, waiting: "0" },
    { ...snapshot, stdin: { "stdin:1": { text: 1, title: null, base: "/r" } } },
    { ...snapshot, stdin: [] },
  ])
    expect(isPaneSnapshot(bad)).toBe(false);
});
