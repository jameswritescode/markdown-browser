import { expect, test } from "vitest";
import { startArgument } from "../src/main/start-argument.ts";

const start = {
  root: "/r",
  openPath: null,
  background: "transparent",
  heading: null,
  tab: null,
  waitToken: null,
};

test("the argument of the main process is the start options of a pane, or the daemon socket", () => {
  expect(startArgument(JSON.stringify(start))).toEqual(start);
  expect(startArgument(JSON.stringify({ ...start, paneId: "7", later: 1 }))).toEqual({
    ...start,
    paneId: "7",
    later: 1,
  });
  expect(startArgument('{"daemon":"/s/daemon.sock"}')).toEqual({ daemon: "/s/daemon.sock" });
});

test("an argument that is not from the mdb command is refused", () => {
  for (const bad of [undefined, "", "null", "{", "[]", '{"daemon":3}', '{"root":"/r"}'])
    expect(startArgument(bad)).toBeNull();
});
