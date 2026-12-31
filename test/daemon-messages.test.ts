import { expect, test } from "vitest";
import { DAEMON_PROTOCOL, daemonMessage } from "../src/shared/daemon-messages.ts";

const start = {
  root: "/r",
  openPath: "/r/a.md",
  background: "solid",
  heading: null,
  tab: "w:1",
  waitToken: null,
};
const openPane = {
  type: "open-pane",
  protocol: DAEMON_PROTOCOL,
  tty: "/dev/ttys004",
  cwd: "/r",
  env: { TERM: "xterm" },
  start,
  fps: null,
  build: 12,
};
const snapshot = { version: 1, active: 0, tabs: [] };

test("each message of the daemon protocol is read", () => {
  for (const message of [
    openPane,
    { ...openPane, fps: 60, start: { ...start, paneId: "7", snapshot } },
    { type: "opened" },
    { type: "move" },
    { type: "closed", code: 3 },
    { type: "closed", code: 0, quit: true },
    { type: "snapshot", snapshot },
    { type: "error", message: "a\nb" },
  ])
    expect(daemonMessage(message)).toEqual(message);
});

test("a message keeps a field that a newer mdb added", () => {
  expect(daemonMessage({ type: "closed", code: 0, later: 1 })).toEqual({
    type: "closed",
    code: 0,
    later: 1,
  });
  expect(daemonMessage({ ...openPane, start: { ...start, later: 1 } })).toMatchObject({
    start: { later: 1 },
  });
});

test("a message that this mdb cannot read is not a message", () => {
  for (const bad of [
    null,
    "opened",
    [],
    {},
    { type: "later" },
    { type: "closed" },
    { type: "closed", code: "0" },
    { type: "closed", code: 0, quit: "yes" },
    { type: "snapshot" },
    { type: "snapshot", snapshot: { ...snapshot, version: 2 } },
    { type: "error" },
    { ...openPane, tty: null },
    { ...openPane, env: { TERM: 1 } },
    { ...openPane, start: { ...start, root: null } },
    { ...openPane, fps: "60" },
    { ...openPane, build: undefined },
  ])
    expect(daemonMessage(bad)).toBeNull();
});

test("an open-pane of a newer protocol passes, so that the daemon can refuse it or hand over", () => {
  const newer = { type: "open-pane", protocol: DAEMON_PROTOCOL + 1, build: 99, panes: [] };
  expect(daemonMessage(newer)).toEqual(newer);
  expect(daemonMessage({ ...newer, build: "99" })).toBeNull();
});
