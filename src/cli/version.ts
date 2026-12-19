import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The line that `mdb version` prints: the version in the `package.json` of this mdb. */
export function versionLine(packageRoot: string): string {
  const { version } = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as {
    version: string;
  };
  return `mdb ${version}`;
}
