import { expect, test } from "vitest";
import { INVOKE, PUSH, SEND } from "../src/shared/bridge.ts";

test("each call and each event of the bridge has its own channel", () => {
  const channels = [INVOKE, SEND, PUSH].flatMap((table) => Object.values<string>(table));
  expect(new Set(channels).size).toBe(channels.length);
  for (const channel of channels) expect(channel).toMatch(/^mdb:[a-z-]+$/);
});
