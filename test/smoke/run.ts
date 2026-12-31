// The smoke test: starts the real mdb in a pseudo-terminal, waits until it draws, and reads its
// logs. The vitest suite and `scripts/smoke.mjs` use it. It uses only Node, so the Linux
// container runs it with no build.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { basename, join } from "node:path";

export interface SmokeOptions {
  /** The mdb command: `bin/mdb` of the repository, or of an installed mdb. */
  bin: string;
  args: string[];
  /** False starts mdb with its own Electron (`MDB_DAEMON=0`). */
  daemon: boolean;
  /** The pty output and the logs go here. The folder is emptied first. */
  outDir: string;
  /** How long mdb can take to draw its first frame. */
  drawMs?: number;
  /** How long mdb must keep running after its first frame. */
  settleMs?: number;
}

export interface SmokeResult {
  /** mdb still ran after it drew. */
  alive: boolean;
  /** mdb drew a frame with kitty graphics. */
  graphics: boolean;
  /** The bytes that mdb wrote to the terminal. */
  bytes: number;
  /** The error lines of the logs. */
  errors: string[];
  /** Error lines that Chromium logs on each run, which do not show a problem in mdb. */
  noise: string[];
}

/** One smoke test: its own state folder, and the `mdb` commands that it started. */
export interface Smoke {
  /** The state folder (`XDG_STATE_HOME`) of the test. */
  state: string;
  /** Starts `node <bin> <args>` in a new pseudo-terminal. Its output goes to `<name>.out`. */
  pane(name: string, bin: string, args: string[], daemon?: boolean): SmokePane;
  /** Stops the daemon and the commands of the test, and keeps the logs in the output folder. */
  end(): Promise<void>;
}

/** An `mdb` command that runs in its own pseudo-terminal. */
export interface SmokePane {
  /** The bytes that mdb wrote to the terminal. */
  output(): Buffer;
  /** True while the command runs. */
  alive(): boolean;
  /** Stops the command, as when the terminal closes the pane. */
  stop(): void;
}

/** The registry record of a pane that mdb shows. */
export interface PaneRecord {
  /** The id of the pane: the process id of its `mdb` command. */
  id: string;
  /** The process that shows the pane: the daemon, or the Electron of the pane. */
  pid: number;
  /** The control socket of the pane. */
  socket: string;
}

// On Linux with no display, GPU, and D-Bus, Chromium logs that it cannot use them, also through
// pixel's own launcher. It draws with no GPU.
const LINUX_NOISE =
  /dbus\/(bus|object_proxy)\.cc|ANGLE|EGL|gl_display|gl_ozone_egl|GPU process|GetTerminationStatus/;
// A helper process of an Electron that stops can start after it. It finds no parent, says so,
// and stops.
const COMMON_NOISE = /network_service_instance_impl|mach_port_rendezvous|No rendezvous client/;
const KNOWN_NOISE =
  process.platform === "linux"
    ? new RegExp(`${COMMON_NOISE.source}|${LINUX_NOISE.source}`)
    : COMMON_NOISE;
// A kitty graphics command that shows pixels. pixel also sends queries (a=q) when it starts, and
// the later parts of a frame have no action.
// oxlint-disable-next-line no-control-regex -- terminal escape codes start with ESC
const FRAME = /\x1b_G(?:[^;\x1b]*,)?a=[^qd,;\x1b]/;

export const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * The environment for an mdb in a pseudo-terminal, with its own state folder: mdb starts its own
 * daemon there, and never uses a daemon of the user.
 */
function smokeEnv(state: string, daemon = true): NodeJS.ProcessEnv {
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
  return env;
}

/** Starts `node <bin> <args>` in a new pseudo-terminal. `out` gets what mdb writes to it. */
function startPane(bin: string, args: string[], env: NodeJS.ProcessEnv, out: string): SmokePane {
  const quoted = [bin, ...args].map((arg) => `'${arg}'`).join(" ");
  const command = `stty cols 140 rows 45; node ${quoted}`;
  // The script command of Linux (util-linux) takes other options than the one of macOS. Both
  // write to the file at once, so that the file has all that the terminal got.
  const scriptArgs =
    process.platform === "linux"
      ? ["-q", "-e", "-f", "-c", command, out]
      : ["-q", "-t", "0", out, "sh", "-c", command];
  const child: ChildProcess = spawn("script", scriptArgs, { stdio: "ignore", detached: true, env });
  return {
    output: () => (existsSync(out) ? readFileSync(out) : Buffer.alloc(0)),
    alive: () => child.exitCode === null && child.signalCode === null,
    stop: () => {
      try {
        process.kill(-child.pid!, "SIGTERM");
      } catch {}
    },
  };
}

/** Waits until mdb draws a frame after the first `from` bytes of its output. False after `ms`. */
export async function draws(pane: SmokePane, ms: number, from = 0): Promise<boolean> {
  const drew = () => FRAME.test(pane.output().subarray(from).toString("latin1"));
  const deadline = Date.now() + ms;
  while (Date.now() < deadline && pane.alive()) {
    if (drew()) return true;
    await sleep(200);
  }
  return drew();
}

/** The panes in the registry of the state folder `state`. */
function paneRecords(state: string): PaneRecord[] {
  const dir = join(state, "mdb", "instances");
  if (!existsSync(dir)) return [];
  const found: PaneRecord[] = [];
  for (const name of readdirSync(dir).filter((name) => name.endsWith(".json"))) {
    try {
      const record = JSON.parse(readFileSync(join(dir, name), "utf8")) as Partial<PaneRecord>;
      if (typeof record.pid === "number" && typeof record.socket === "string")
        found.push({ id: name.slice(0, -".json".length), pid: record.pid, socket: record.socket });
    } catch {}
  }
  return found.sort((a, b) => Number(a.id) - Number(b.id));
}

/**
 * Waits until the registry has `count` panes that a running process shows, and gives them in the
 * order of their ids. `not` is a process that does not count, for example a daemon that stopped.
 * Gives the panes that it found after `ms`.
 */
export async function panesIn(
  state: string,
  count: number,
  ms: number,
  not?: number,
): Promise<PaneRecord[]> {
  const shown = () =>
    paneRecords(state).filter((record) => record.pid !== not && running(record.pid));
  const deadline = Date.now() + ms;
  while (Date.now() < deadline && shown().length !== count) await sleep(100);
  return shown();
}

/**
 * The files in the registry that a pane which runs does not keep: the record and the queue of a
 * pane that waits, and the files that mdb makes for a moment when it writes or removes a record.
 */
export function leftovers(state: string): string[] {
  const dir = join(state, "mdb", "instances");
  const names = existsSync(dir) ? readdirSync(dir) : [];
  return names.filter((name) => !/^\d+\.(json|sock)$/.test(name));
}

/** True when a process with this id runs. */
function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Waits until the process stopped. False after `ms`. */
export async function stopped(pid: number, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline && running(pid)) await sleep(20);
  return !running(pid);
}

/** The command of a process, or an empty text when it does not run. */
export function commandOf(pid: number): string {
  try {
    return execFileSync("ps", ["-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8" });
  } catch {
    return "";
  }
}

/**
 * True when the process is the mdb daemon of the state folder `state`: its command has the socket
 * of that folder. A test stops only such a process, and only by its process id.
 */
export function isDaemonOf(pid: number, state: string): boolean {
  return commandOf(pid).includes(join(state, "mdb", "daemon.sock"));
}

/**
 * Stops the daemon that shows the panes of `state`, and waits until it stopped. The daemon does
 * not belong to a pseudo-terminal. A daemon with no pane in the registry stays: it quits 15
 * seconds after its last pane closes.
 */
async function stopDaemons(state: string, ms = 5_000): Promise<void> {
  const pids = [...new Set(paneRecords(state).map((record) => record.pid))].filter((pid) =>
    isDaemonOf(pid, state),
  );
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {}
  }
  const deadline = Date.now() + ms;
  while (Date.now() < deadline && pids.some((pid) => isDaemonOf(pid, state))) await sleep(100);
}

function logFiles(state: string): string[] {
  // pixel names its log after the folder of the app: "mdb" when mdb is installed from npm.
  const pixelLogs = join(state, "pixel", "logs");
  const logs = existsSync(pixelLogs)
    ? readdirSync(pixelLogs)
        .filter((name) => name.endsWith(".stderr.log"))
        .map((name) => join(pixelLogs, name))
    : [];
  return [...logs, join(state, "mdb", "daemon.log")].filter((log) => existsSync(log));
}

/** The error lines of the logs of the mdb that uses the state folder `state`. */
export function logErrors(state: string): Pick<SmokeResult, "errors" | "noise"> {
  const lines = logFiles(state)
    .flatMap((log) => readFileSync(log, "utf8").split("\n"))
    .filter(
      (line) => /error|uncaught|exception/i.test(line) && !line.includes("sandbox_extension"),
    );
  return {
    errors: lines.filter((line) => !KNOWN_NOISE.test(line)),
    noise: lines.filter((line) => KNOWN_NOISE.test(line)),
  };
}

/**
 * Starts a smoke test. The output of its commands and its logs go to `outDir`, which is emptied
 * first. Each test gets a new state folder, so a daemon of an earlier test cannot use its files.
 */
export function startSmoke(outDir: string): Smoke {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  // Not in the repository: the path of a socket has a limit of about 100 characters, and the
  // sockets of mdb are in the state folder.
  const state = mkdtempSync("/tmp/mdb-smoke-");
  const panes: SmokePane[] = [];
  return {
    state,
    pane(name, bin, args, daemon = true) {
      const pane = startPane(bin, args, smokeEnv(state, daemon), join(outDir, `${name}.out`));
      panes.push(pane);
      return pane;
    },
    async end() {
      await stopDaemons(state);
      for (const pane of panes) pane.stop();
      await sleep(500);
      for (const log of logFiles(state)) cpSync(log, join(outDir, basename(log)));
      rmSync(state, { recursive: true, force: true });
    },
  };
}

export async function runSmoke(options: SmokeOptions): Promise<SmokeResult> {
  const { bin, args, daemon, outDir, drawMs = 30_000, settleMs = 2_000 } = options;
  const smoke = startSmoke(outDir);
  const pane = smoke.pane("pty", bin, args, daemon);

  const graphics = await draws(pane, drawMs);
  // A crash right after the first frame shows here.
  if (graphics) await sleep(settleMs);
  const alive = pane.alive();
  const found = logErrors(smoke.state);
  await smoke.end();

  return { alive, graphics, bytes: pane.output().length, ...found };
}
