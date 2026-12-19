import { expect, test } from "vitest";
import { retry } from "../src/dev/retry.ts";

test("a job that fails runs again, and gives its first result", async () => {
  let calls = 0;
  const result = await retry(
    async () => {
      calls++;
      if (calls < 3) throw new Error("UnknownVizError");
      return "image";
    },
    5,
    0,
  );
  expect(result).toBe("image");
  expect(calls).toBe(3);
});

test("a job that fails each time gives its last error", async () => {
  let calls = 0;
  const job = async () => {
    calls++;
    throw new Error(`failure ${calls}`);
  };
  await expect(retry(job, 3, 0)).rejects.toThrow("failure 3");
  expect(calls).toBe(3);
});
