// Runs the smoke test once, in one mode, and prints what it found. `pnpm test:smoke` runs it in
// both modes. Usage: node scripts/smoke.mjs [file|folder]. MDB_DAEMON=0 starts mdb with its own
// Electron. MDB_BIN tests an installed mdb, for example in the Linux container.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runSmoke } from "../test/smoke/run.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "build", "smoke", "manual");
const result = await runSmoke({
  bin: process.env.MDB_BIN ?? join(root, "bin", "mdb.js"),
  args: process.argv.slice(2).map((arg) => (arg.startsWith("-") ? arg : resolve(arg))),
  daemon: process.env.MDB_DAEMON !== "0",
  outDir,
});

console.log(`alive after it drew: ${result.alive}`);
console.log(`kitty graphics sent: ${result.graphics} (${result.bytes} bytes)`);
console.log(`log errors: ${result.errors.length}`);
for (const line of result.errors.slice(0, 20)) console.log(`  ${line}`);
console.log(`known Chromium noise: ${result.noise.length} lines`);
const passed = result.alive && result.graphics && result.errors.length === 0;
if (!passed && !result.graphics) {
  // No frame: show what mdb wrote to the terminal, with no escape codes.
  const text = readFileSync(join(outDir, "pty.out"), "utf8")
    // oxlint-disable-next-line no-control-regex -- terminal escape codes start with ESC
    .replace(/\x1b(\[[0-9;?]*[a-zA-Z]|\][^\x07\x1b]*(\x07|\x1b\\)|_[^\x1b]*\x1b\\)/g, "")
    .replace(/\r/g, "");
  console.log("mdb wrote:");
  for (const line of text
    .split("\n")
    .filter((line) => line.trim())
    .slice(-20))
    console.log(`  ${line}`);
}
process.exit(passed ? 0 : 1);
