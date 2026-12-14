import { dirname, join } from "node:path";

// The CLI is one bundle in dist/cli, and its source is in src/cli: both are two folders down.
export const PACKAGE_ROOT = join(__dirname, "..", "..");
export const BIN = join(PACKAGE_ROOT, "bin", "mdb.js");

/** The folder of the pixel package. */
export const pixelDir = () => dirname(dirname(require.resolve("@zenbu-labs/pixel")));
