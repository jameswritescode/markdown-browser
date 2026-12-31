import type { Terminal } from "@zenbu-labs/pixel/terminal";
import { expect, test, vi } from "vitest";
import { currentPane, findHost, pixelHost, withDefaults } from "../src/cli/host.ts";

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

test("in tmux and WezTerm, the tab of an mdb that you start is the tab that an opener sees", async () => {
  const tmux = findHost({ TMUX: "/tmp/tmux,1,0", TMUX_PANE: "%3" }, async (bin, args) => {
    expect([bin, args[0]]).toEqual(["tmux", "list-panes"]);
    return "main\t@1\t%2\tzsh\nmain\t@2\t%3\tzsh\n";
  });
  expect(await tmux.tab()).toBe("main:@2");
  expect((await currentPane(tmux.terminal!, "/dev/ttys001"))?.tab).toBe("main:@2");

  const wezterm = findHost({ TERM_PROGRAM: "WezTerm", WEZTERM_PANE: "7" }, async (bin) => {
    expect(bin).toBe("wezterm");
    return JSON.stringify([
      { pane_id: 6, window_id: 0, tab_id: 3 },
      { pane_id: 7, window_id: 0, tab_id: 4 },
    ]);
  });
  expect(await wezterm.tab()).toBe("0:4");
  expect((await currentPane(wezterm.terminal!, null))?.tab).toBe("0:4");
});

function terminal(name: string, pane: { id: string; tab: string } | Error) {
  const getCurrentPane = vi.fn(async () => {
    if (pane instanceof Error) throw pane;
    return pane;
  });
  return { name, getCurrentPane } satisfies Terminal;
}

test("in kitty, the tab of an mdb that you start comes from kitty", async () => {
  expect(await pixelHost(terminal("kitty", { id: "5", tab: "1:2" }), {}).tab()).toBe("1:2");
});

test("when the terminal cannot find the pane, the mdb has no tab", async () => {
  expect(await pixelHost(terminal("tmux", new Error("no server")), {}).tab()).toBeNull();
  expect(await pixelHost({ name: "tmux" }, {}).tab()).toBeNull();
});

test("mdb does not ask a terminal that pixel must script to find the pane", async () => {
  for (const name of ["iterm2", "ghostty"]) {
    const scripted = terminal(name, { id: "s1", tab: "1:1" });
    expect(await pixelHost(scripted, {}).tab()).toBeNull();
    expect(scripted.getCurrentPane).not.toHaveBeenCalled();
  }
});

test("the tab of cmux or herdr wins, and mdb does not ask the terminal", async () => {
  const asked = terminal("tmux", { id: "%1", tab: "main:@1" });
  expect(await pixelHost(asked, { CMUX_WORKSPACE_ID: "ABC" }).tab()).toBe("ABC");
  expect(asked.getCurrentPane).not.toHaveBeenCalled();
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
