// Runs the mdb of this worktree with its own state folder, and so with its own daemon. The panes
// of the user stay on their build. Usage: node scripts/live.mjs [mdb arguments], or --state to
// print the state folder.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = realpathSync(join(dirname(fileURLToPath(import.meta.url)), ".."));
const uid = process.getuid();
// Not in the worktree, and not in $TMPDIR: the path of a socket has a limit of about 100 characters.
const hash = createHash("sha256").update(root).digest("hex").slice(0, 8);
const state = `/tmp/mdb-live-${uid}-${hash}`;

mkdirSync(state, { recursive: true, mode: 0o700 });
const found = lstatSync(state);
if (!found.isDirectory() || found.uid !== uid) {
  console.error(`live: ${state} is not a folder of this user`);
  process.exit(1);
}

if (process.argv[2] === "--state") {
  console.log(state);
  process.exit(0);
}

const child = spawn(process.execPath, [join(root, "bin", "mdb"), ...process.argv.slice(2)], {
  stdio: "inherit",
  // pnpm runs scripts in the root of the package, but the paths are relative to the caller.
  cwd: process.env.INIT_CWD ?? process.cwd(),
  env: { ...process.env, XDG_STATE_HOME: state },
});
// The terminal gives these to mdb too, and mdb decides when to quit.
for (const signal of ["SIGINT", "SIGHUP"]) process.on(signal, () => {});
process.on("SIGTERM", () => child.kill("SIGTERM"));
child.on("exit", (code) => process.exit(code ?? 1));
