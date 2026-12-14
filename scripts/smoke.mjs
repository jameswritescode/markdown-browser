import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const seconds = 6;
const outDir = join(root, "build", "smoke");
const out = join(outDir, "pty.out");
// Its own state folder: the smoke test starts its own mdb daemon, and never uses a running one.
const state = join(outDir, "state");
const daemon = process.env.MDB_DAEMON !== "0";
// pixel names its log after the folder of the app: "mdb" when mdb is installed from npm.
const pixelLogs = join(
  daemon ? state : (process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state")),
  "pixel",
  "logs",
);
const logs = [
  join(pixelLogs, "markdown-browser.stderr.log"),
  join(pixelLogs, "mdb.stderr.log"),
  join(state, "mdb", "daemon.log"),
];

mkdirSync(outDir, { recursive: true });
rmSync(out, { force: true });
for (const log of logs) rmSync(log, { force: true });

// MDB_BIN tests an installed mdb, for example in the Linux container.
const quoted = [
  process.env.MDB_BIN ?? join(root, "bin", "mdb.js"),
  ...args.map((a) => (a.startsWith("-") ? a : resolve(a))),
]
  .map((a) => `'${a}'`)
  .join(" ");
// The pseudo-terminal is not the caller's terminal, so mdb must not use the defaults for that
// terminal. In herdr, pixel would also send the frames to the herdr pane.
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) =>
      !name.startsWith("REX_") && !name.startsWith("HERDR_") && !name.startsWith("TERM_PROGRAM"),
  ),
);
if (daemon) env.XDG_STATE_HOME = state;
const command = `stty cols 140 rows 45; PIXEL_SKIP_GRAPHICS_CHECK=1 node ${quoted}`;
// The script command of Linux (util-linux) takes other options than the one of macOS.
const scriptArgs =
  process.platform === "linux"
    ? ["-q", "-e", "-c", command, out]
    : ["-q", out, "sh", "-c", command];
const child = spawn("script", scriptArgs, {
  stdio: ["ignore", "ignore", "ignore"],
  detached: true,
  env,
});

await new Promise((done) => setTimeout(done, seconds * 1000));
const alive = child.exitCode === null;
const logText = logs.map((log) => (existsSync(log) ? readFileSync(log, "utf8") : "")).join("\n");
try {
  process.kill(-child.pid, "SIGTERM");
} catch {}
// The daemon does not belong to the pseudo-terminal. Its start options name its socket.
if (daemon)
  try {
    execFileSync("pkill", ["-f", join(state, "mdb", "daemon.sock")]);
  } catch {}
await new Promise((done) => setTimeout(done, 500));

const output = existsSync(out) ? readFileSync(out) : Buffer.alloc(0);
const graphics = output.includes(Buffer.from("\x1b_G"));
const errors = logText
  .split("\n")
  .filter((line) => /error|uncaught|exception/i.test(line) && !line.includes("sandbox_extension"));
// On Linux with no display, GPU and D-Bus, Chromium logs that it cannot use them, also through
// pixel's own launcher. It draws with no GPU.
const LINUX_NOISE =
  /dbus\/(bus|object_proxy)\.cc|ANGLE|EGL|gl_display|gl_ozone_egl|GPU process|GetTerminationStatus/;
const KNOWN_NOISE =
  process.platform === "linux"
    ? new RegExp(`network_service_instance_impl|${LINUX_NOISE.source}`)
    : /network_service_instance_impl/;
const warnings = errors.filter((line) => KNOWN_NOISE.test(line));
const failures = errors.filter((line) => !KNOWN_NOISE.test(line));

console.log(`alive after ${seconds}s: ${alive}`);
console.log(`kitty graphics sent: ${graphics} (${output.length} bytes)`);
console.log(`log errors: ${failures.length}`);
for (const line of failures.slice(0, 20)) console.log(`  ${line}`);
for (const line of warnings) console.log(`  (known Chromium noise) ${line}`);
process.exit(alive && graphics && failures.length === 0 ? 0 : 1);
