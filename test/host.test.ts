import { expect, test } from "vitest";
import { findHost, withDefaults } from "../src/cli/host.ts";

const REX = { REX_SESSION: "session:S", REX_BLOCK: "block:B" };

test("in Rex, the host is Rex: at most 60 frames each second, sent in the escape codes", () => {
  const host = findHost(REX);
  expect(host.terminal?.name).toBe("rex");
  expect(host.render).toEqual({ fps: 60, frames: "inline", present: null });
});

const HERDR = { HERDR_PANE_ID: "w1:p2", HERDR_TAB_ID: "w1:t1" };

test("inside tmux in Rex, and in other terminals, the host is pixel's terminal", () => {
  for (const env of [{ ...REX, TMUX: "/tmp/tmux,1,0" }, { TERM_PROGRAM: "WezTerm" }]) {
    const host = findHost(env);
    expect(host.terminal?.name).not.toBe("rex");
    expect(host.render).toEqual({ fps: null, frames: null, present: null });
  }
});

test("in herdr, the host is pixel's herdr terminal", () => {
  expect(findHost(HERDR).terminal?.name).toBe("herdr");
});

test("the default host knows the tab of an mdb that you start in cmux or herdr", async () => {
  expect(await findHost({ CMUX_WORKSPACE_ID: "ABC" }).tab()).toBe("ABC");
  expect(await findHost(HERDR).tab()).toBe("w1:t1");
  expect(await findHost({}).tab()).toBeNull();
});

test("options that the user gives win over the defaults of the host", () => {
  expect(
    withDefaults(
      { fps: 120, frames: null, present: "full" },
      { fps: 60, frames: null, present: null },
    ),
  ).toEqual({ fps: 120, frames: null, present: "full" });
});

test("in Rex, --frames shared wins over the inline default", () => {
  const { render } = findHost(REX);
  expect(withDefaults({ fps: null, frames: "shared", present: null }, render)).toEqual({
    fps: 60,
    frames: "shared",
    present: null,
  });
});
