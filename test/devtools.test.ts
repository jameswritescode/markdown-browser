import { expect, test } from "vitest";
import { devtoolsOn } from "../src/main/devtools.ts";

test("the DevTools of the page are off unless MDB_DEVTOOLS is 1", () => {
  expect(devtoolsOn(undefined, {})).toBe(false);
  expect(devtoolsOn(undefined, { MDB_DEVTOOLS: "1" })).toBe(true);
  expect(devtoolsOn(undefined, { MDB_DEVTOOLS: "0" })).toBe(false);
  expect(devtoolsOn(undefined, { MDB_DEVTOOLS: "true" })).toBe(false);
  expect(devtoolsOn(undefined, { NODE_ENV: "development" })).toBe(false);
});

test("in the daemon, the environment of the pane decides, not that of the daemon", () => {
  expect(devtoolsOn({ MDB_DEVTOOLS: "1" }, {})).toBe(true);
  expect(devtoolsOn({}, { MDB_DEVTOOLS: "1" })).toBe(false);
});
