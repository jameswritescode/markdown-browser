import { expect, test } from "vitest";
import { frontAfterClose, goneStdinKeys } from "../src/page/tab-close.ts";

test("the tab to the right takes the place of the front tab that closed", () => {
  expect(frontAfterClose(1, 1, 3)).toEqual({ front: 1, moved: true });
  expect(frontAfterClose(0, 0, 1)).toEqual({ front: 0, moved: true });
});

test("the tab to the left comes to the front when the last tab closed", () => {
  expect(frontAfterClose(3, 3, 3)).toEqual({ front: 2, moved: true });
});

test("the front tab stays in front when a different tab closes", () => {
  expect(frontAfterClose(2, 0, 3)).toEqual({ front: 1, moved: false });
  expect(frontAfterClose(0, 2, 3)).toEqual({ front: 0, moved: false });
});

test("the stdin documents of closed tabs go away when no open tab has them", () => {
  const closed = ["/r/a.md", "stdin:1", "stdin:title:Plan", "stdin:1", "stdin:2"];
  expect(goneStdinKeys(closed, ["/r/a.md", "stdin:title:Plan"])).toEqual(["stdin:1", "stdin:2"]);
  expect(goneStdinKeys(["/r/a.md"], [])).toEqual([]);
});
