import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { versionLine } from "../src/cli/version.ts";

test("the version line has the version of the package", () => {
  const root = mkdtempSync(join(tmpdir(), "mdb-version-"));
  try {
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "x", version: "1.2.3" }));
    expect(versionLine(root)).toBe("mdb 1.2.3");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
