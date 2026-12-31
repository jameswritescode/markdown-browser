import { expect, test } from "vitest";
import { remote } from "../src/main/remote.ts";

test("a call of the page runs as a script, with the arguments as JSON", async () => {
  const scripts: string[] = [];
  const page = remote({
    executeJavaScript: async (script: string) => {
      scripts.push(script);
      return undefined;
    },
  });
  expect(await page.snapshot()).toBeUndefined();
  await page.open({ path: '/a "b".md', root: "/", heading: null, mode: "tab" });
  expect(scripts).toEqual([
    "window.mdbRemote?.snapshot()",
    'window.mdbRemote?.open({"path":"/a \\"b\\".md","root":"/","heading":null,"mode":"tab"})',
  ]);
});
