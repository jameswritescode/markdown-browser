// The smoke test: starts the real mdb in a pseudo-terminal, waits until it draws, and reads its
// logs. The vitest suite and `scripts/smoke.mjs` use it. It uses only Node, so the Linux
// container runs it with no build.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

export interface SmokeOptions {
  /** The mdb command: `bin/mdb.js` of the repository, or of an installed mdb. */
  bin: string;
  args: string[];
  /** False starts mdb with its own Electron (`MDB_DAEMON=0`). */
  daemon: boolean;
  /** The pty output and the state folder go here. The folder is emptied first. */
  outDir: string;
  /** How long mdb can take to draw its first frame. */
  drawMs?: number;
  /** How long mdb must keep running after its first frame. */
  settleMs?: number;
}

export interface SmokeResult {
  /** mdb still ran after it drew. */
  alive: boolean;
  /** mdb sent kitty graphics. */
  graphics: boolean;
  /** The bytes that mdb wrote to the terminal. */
  bytes: number;
  /** The error lines of the logs. */
  errors: string[];
  /** Error lines that Chromium logs on each run, which do not show a problem in mdb. */
  noise: string[];
}

// On Linux with no display, GPU, and D-Bus, Chromium logs that it cannot use them, also through
// pixel's own launcher. It draws with no GPU.
const LINUX_NOISE =
  /dbus\/(bus|object_proxy)\.cc|ANGLE|EGL|gl_display|gl_ozone_egl|GPU process|GetTerminationStatus/;
const KNOWN_NOISE =
  process.platform === "linux"
    ? new RegExp(`network_service_instance_impl|${LINUX_NOISE.source}`)
    : /network_service_instance_impl/;
const KITTY_GRAPHICS = Buffer.from("\x1b_G");

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function runSmoke(options: SmokeOptions): Promise<SmokeResult> {
  const { bin, args, daemon, outDir, drawMs = 30_000, settleMs = 2_000 } = options;
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const out = join(outDir, "pty.out");
  // Its own state folder: mdb starts its own daemon here, and never uses a daemon of the user.
  const state = join(outDir, "state");

  // The pseudo-terminal is not the caller's terminal, so mdb must not use the defaults for that
  // terminal. In herdr, pixel would also send the frames to the herdr pane.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !name.startsWith("REX_") &&
        !name.startsWith("HERDR_") &&
        !name.startsWith("TERM_PROGRAM") &&
        name !== "MDB_DAEMON",
    ),
  );
  env.XDG_STATE_HOME = state;
  env.PIXEL_SKIP_GRAPHICS_CHECK = "1";
  if (!daemon) env.MDB_DAEMON = "0";

  const quoted = [bin, ...args].map((arg) => `'${arg}'`).join(" ");
  const command = `stty cols 140 rows 45; node ${quoted}`;
  // The script command of Linux (util-linux) takes other options than the one of macOS.
  const scriptArgs =
    process.platform === "linux"
      ? ["-q", "-e", "-c", command, out]
      : ["-q", out, "sh", "-c", command];
  const child = spawn("script", scriptArgs, { stdio: "ignore", detached: true, env });
  const output = () => (existsSync(out) ? readFileSync(out) : Buffer.alloc(0));

  const deadline = Date.now() + drawMs;
  let graphics = false;
  while (Date.now() < deadline && child.exitCode === null) {
    if (output().includes(KITTY_GRAPHICS)) {
      graphics = true;
      break;
    }
    await sleep(200);
  }
  // A crash right after the first frame shows here.
  if (graphics) await sleep(settleMs);
  const alive = child.exitCode === null;

  const logs = [
    // pixel names its log after the folder of the app: "mdb" when mdb is installed from npm.
    join(state, "pixel", "logs", "markdown-browser.stderr.log"),
    join(state, "pixel", "logs", "mdb.stderr.log"),
    join(state, "mdb", "daemon.log"),
  ];
  const lines = logs
    .flatMap((log) => (existsSync(log) ? readFileSync(log, "utf8").split("\n") : []))
    .filter(
      (line) => /error|uncaught|exception/i.test(line) && !line.includes("sandbox_extension"),
    );

  try {
    process.kill(-child.pid!, "SIGTERM");
  } catch {}
  // The daemon does not belong to the pseudo-terminal. Its start options name its socket.
  if (daemon)
    try {
      execFileSync("pkill", ["-f", join(state, "mdb", "daemon.sock")]);
    } catch {}
  await sleep(500);

  return {
    alive,
    graphics,
    bytes: output().length,
    errors: lines.filter((line) => !KNOWN_NOISE.test(line)),
    noise: lines.filter((line) => KNOWN_NOISE.test(line)),
  };
}
