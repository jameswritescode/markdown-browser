import { join, resolve } from "node:path";
import { expect, test } from "vitest";
import { runSmoke } from "./run.ts";

const root = join(import.meta.dirname, "..", "..");
// MDB_SMOKE_PATH opens a file or folder; with none, mdb shows the file list of the repository.
const args = process.env.MDB_SMOKE_PATH ? [resolve(process.env.MDB_SMOKE_PATH)] : [];

test.each([
  { mode: "daemon", daemon: true },
  { mode: "standalone", daemon: false },
])("mdb starts, draws, and logs no errors ($mode)", async ({ mode, daemon }) => {
  const result = await runSmoke({
    bin: join(root, "bin", "mdb.js"),
    args,
    daemon,
    outDir: join(root, "build", "smoke", mode),
  });
  expect(result.graphics, "kitty graphics").toBe(true);
  expect(result.alive, "mdb runs").toBe(true);
  expect(result.errors).toEqual([]);
});
