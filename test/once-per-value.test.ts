import { expect, test } from "vitest";
import { oncePerValue } from "../src/main/once-per-value.ts";

test("a React ref that comes again with the same value after a re-render sets up only once", () => {
  const seen: string[] = [];
  const ref = oncePerValue((value: string) => seen.push(value));
  // React calls an inline ref with null, and then with the value, on each render.
  ref("page");
  ref(null);
  ref("page");
  ref(null);
  ref("page");
  expect(seen).toEqual(["page"]);
  // A new value, for example a new page, is set up.
  ref("other page");
  expect(seen).toEqual(["page", "other page"]);
});
