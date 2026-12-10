import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import type { Socket } from "node:net";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import {
  callerTty,
  canSplit,
  cannotOpenPanes,
  type Pane,
  type Terminal,
} from "@zenbu-labs/pixel/terminal";
import { parseArgs } from "../core/args.ts";
import { type StdinContent, sendControl } from "../core/control.ts";
import { type Queue, queueDocuments } from "../core/queue.ts";
import {
  buildStamp,
  claimStart,
  connectDaemon,
  DAEMON_PROTOCOL,
  daemonSocket,
  type OpenPane,
  onMessages,
  Restarts,
  restartStart,
  send,
} from "../core/daemon.ts";
import { claimProfile, profileBase } from "../core/profile.ts";
import {
  type InstanceInfo,
  instanceSocket,
  instancesDir,
  listInstances,
} from "../core/registry.ts";
import { stdinKey } from "../core/stdin.ts";
import { listWaiting, longWait, markWaiting, stillWaits } from "../core/waiting.ts";
import type { Direction, Launch, PaneSnapshot } from "../shared/types.ts";
import {
  chooseAction,
  headingWarning,
  isGone,
  panesToUse,
  pixelEnv,
  reuseLine,
  splitCommand,
  wantsHelp,
  wantsSkill,
} from "./launch.ts";
import { findHost, type Host, withDefaults } from "./host.ts";
import { installSkill } from "./skill.ts";
import { keyDevice, readStdin, stdinHasInput } from "./stdin.ts";

const USAGE = `usage: mdb [file.md | folder | -] [options]
       mdb skill install

  mdb              browse the markdown files in this folder
  mdb <folder>     browse the markdown files in <folder>
  mdb <file.md>    open <file.md>
  mdb -            show the markdown on stdin
  … | mdb          show the markdown on stdin, if it comes within 5 seconds

options:
  --title <text>       name the stdin document; a later pipe with the same title updates it
  --solid              paint the terminal's background colour instead of a transparent page
  --heading <text>     go to the first heading that matches <text>
  --split <direction>  open mdb in a new pane: right, left, down, or up
  --size <fraction>    the size of the new pane, from 0.2 to 0.95
  --new                open a new pane, even if this terminal tab already shows mdb
  --replace            show the file in the mdb pane's current tab, not a new tab
  --fps <n>            draw at most <n> frames each second, from 1 to 240
  --frames <how>       send frames to the terminal as shared, file, or inline
  --present <how>      send each frame as full, patched, or animation

With no terminal on stdout (for example, in a coding agent's shell), mdb acts as if you
gave --split right. With --split, mdb opens the document in a new tab in this terminal
tab's mdb pane if there is one, and opens a new pane if there is not. If a tab already
shows the document, mdb goes to that tab. A folder opens its file list in a new tab.

MDB_FPS, MDB_FRAMES, and MDB_PRESENT set --fps, --frames, and --present. In Rex, the
default fps is 60.

One background process (the mdb daemon) shows all mdb panes. MDB_DAEMON=0 gives this
pane its own process.

mdb skill install    install the mdb skill for Claude Code and Codex
`;

const PACKAGE_ROOT = join(__dirname, "..", "..");
const BIN = join(PACKAGE_ROOT, "bin", "mdb.js");
const REGISTER_TIMEOUT_MS = 15_000;
// The first start of a new Electron can take long: macOS checks the app first.
const DAEMON_START_MS = 60_000;
// The daemon shows a pane, and then loads its page while it shows the next panes.
const DAEMON_REGISTER_MS = 60_000;
// A pane that does not register this long after it is ready does not take documents.
const QUEUE_GIVE_UP_MS = 30_000;
const WAITING_NOTE = "mdb starts when the terminal shows the pane";
// A plain pipe that sends nothing in this time is not markdown for mdb, so mdb shows the file list.
const PIPE_WAIT_MS = 5_000;

const fail = (message: string): number => {
  process.stderr.write(`${message}\n`);
  return 1;
};
const say = (message: string) => process.stdout.write(`${message}\n`);
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export async function main(argv: string[]): Promise<number> {
  if (wantsHelp(argv)) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (wantsSkill(argv)) return skillCommand(argv.slice(1));

  const launch = parseArgs(argv, process.cwd(), process.env);
  if ("error" in launch) return fail(launch.error);

  let content: StdinContent | null = null;
  const piped = !launch.pathGiven && stdinHasInput();
  // --title asks for stdin as clearly as "-" does.
  const wanted = launch.stdin || (launch.title !== null && piped);
  if (launch.title !== null && !wanted) return fail("mdb: --title needs markdown on stdin");
  if (wanted || piped) {
    const text = await readStdin(process.stdin, wanted ? null : PIPE_WAIT_MS, {
      // After the first-byte wait for a plain pipe, so that an empty pipe gets no hint.
      afterMs: wanted ? 2_000 : PIPE_WAIT_MS + 1_000,
      say: () => process.stderr.write("mdb: reading stdin until it ends\n"),
    });
    if (text?.trim())
      content = { key: stdinKey(launch.title), text, title: launch.title, sentAt: Date.now() };
    else if (wanted) return fail("mdb: stdin is empty");
  }

  const host = findHost(process.env);
  const tty = Boolean(process.stdout.isTTY);
  if (chooseAction(launch, { tty, tab: null, instances: [] }).kind === "here")
    return runHere(launch, content, host);

  const { terminal } = host;
  if (!terminal || !canSplit(terminal)) return fail(`mdb: ${cannotOpenPanes(terminal)}`);
  const callerPath = callerTty().path;
  let from: Pane | null;
  try {
    from = (await terminal.getCurrentPane?.({ tty: callerPath, cwd: process.cwd() })) ?? null;
  } catch (error) {
    return fail(`mdb: ${terminal.name}: ${(error as Error).message}`);
  }
  if (!from) return fail(`mdb: could not find which ${terminal.name} pane you are in`);

  let action = chooseAction(launch, { tty, tab: from.tab, instances: panes() });
  if (action.kind === "reuse") {
    let done = await reuse(action.instance, launch, content);
    // A waiting pane can start, and close its queue, between the list and the send.
    if (done === null) {
      action = chooseAction(launch, { tty, tab: from.tab, instances: panes() });
      if (action.kind === "reuse") done = await reuse(action.instance, launch, content);
    }
    if (done !== null) return done;
  }
  const direction: Direction =
    action.kind === "split" ? action.direction : (launch.split ?? "right");
  return openSplit(terminal, from, direction, launch, callerPath, content);
}

async function runHere(launch: Launch, content: StdinContent | null, host: Host): Promise<number> {
  // pixel reads keys from stdin. When stdin was a pipe, it gets the terminal instead. It
  // must be the terminal's own device: pixel finds its pane by the name, and /dev/tty
  // names no pane.
  let keys: "inherit" | number = "inherit";
  let device: string | null = null;
  const render = withDefaults(launch.render, host.render);
  const env = { ...process.env, ...pixelEnv(render) };
  if (!process.stdin.isTTY) {
    device = keyDevice(callerTty().path) ?? keyDevice(stdoutTty());
    try {
      if (!device) throw new Error("no device");
      keys = openSync(device, "r");
    } catch {
      return fail("mdb: no terminal to read keys from");
    }
    env.PIXEL_TTY = device;
  }
  // Until the pane starts, a later mdb command in this tab gives its documents to this CLI.
  const paneId = String(process.pid);
  const queue = await queueDocuments(join(instancesDir(), `${paneId}.queue.sock`));
  // The CLI that opened this pane ignores a short wait.
  const waiting = markWaiting({
    tab: launch.start.tab,
    token: launch.start.waitToken,
    ...(queue && { socket: queue.socket }),
  });
  const stopWaiting = () => {
    waiting.withdraw();
    queue?.close();
  };
  try {
    await host.ready();
  } catch (error) {
    stopWaiting();
    throw error;
  }
  waiting.ready();
  const token = content ? randomUUID() : null;
  const tab = launch.start.tab ?? (await host.tab());
  const start = content
    ? { ...launch.start, tab, openPath: null, waitToken: token, paneId }
    : { ...launch.start, tab, paneId };

  let stopped: () => boolean = () => false;
  // With the daemon, the time limit counts from when the daemon showed the pane: it shows the
  // panes one after another, and many panes can start at the same time.
  let daemonWait: (() => number | null) | null = null;
  let delivered = false;
  let exited: Promise<number>;
  let stop: () => void;
  if (process.env.MDB_DAEMON !== "0") {
    const tty = device ?? stdinTty();
    if (!tty) {
      stopWaiting();
      return fail("mdb: no terminal to show mdb in");
    }
    const strings = Object.fromEntries(
      Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
    );
    const pane = await openInDaemon(
      {
        tty,
        cwd: process.cwd(),
        env: strings,
        start,
        fps: render.fps,
        build: buildStamp(PACKAGE_ROOT),
      },
      {
        sent: () => delivered,
        resend: () => {
          if (content && token)
            void sendWhenStarted(token, launch, content, () => stopped(), daemonWait);
        },
      },
    );
    if (typeof pane === "number") {
      stopWaiting();
      return pane;
    }
    ({ stopped, exited, stop } = pane);
    daemonWait = pane.openedAt;
  } else {
    // This process runs as long as mdb, so it holds the folder for mdb.
    const profile = claimProfile(profileBase());
    process.on("exit", () => profile.release());
    const child = spawn(
      process.execPath,
      [pixelBin(), PACKAGE_ROOT, "--", JSON.stringify(start), `--user-data-dir=${profile.dir}`],
      { stdio: [keys, "inherit", "inherit"], env },
    );
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
      process.on(signal, () => child.kill(signal));
    exited = new Promise<number>((done) =>
      child.on("exit", (code, signal) => done(code ?? (signal ? 128 : 0))),
    );
    stopped = () => child.exitCode !== null;
    stop = () => child.kill("SIGTERM");
  }
  void deliverQueued(paneId, queue, stopWaiting, stopped, daemonWait);
  if (!content || !token) return exited;
  // Say why only after pixel gives the terminal back.
  const sent = await sendWhenStarted(token, launch, content, stopped, daemonWait);
  const problem = sent && "problem" in sent ? sent.problem : null;
  delivered = !problem;
  if (problem) stop();
  const code = await exited;
  return problem ? fail(problem) : code;
}

const pixelDir = () => dirname(dirname(require.resolve("@zenbu-labs/pixel")));

/**
 * Waits until the pane is registered, and stops the wait then: a later mdb command finds the
 * pane itself. Then gives the pane the documents that came while it waited, in order.
 */
async function deliverQueued(
  paneId: string,
  queue: Queue | null,
  stopWaiting: () => void,
  stopped: () => boolean,
  openedAt: (() => number | null) | null,
): Promise<void> {
  const socket = instanceSocket(process.env, paneId);
  const registered = () => listInstances().some((instance) => instance.socket === socket);
  const begun = Date.now();
  const deadline = () => (openedAt?.() ?? (openedAt ? Date.now() : begun)) + QUEUE_GIVE_UP_MS;
  while (!stopped() && Date.now() < deadline() && !registered()) await sleep(100);
  if (stopped() || !registered()) return stopWaiting();
  // Until the kept documents are in the pane, later documents go through the queue too, in order.
  await queue?.deliverTo(socket);
  stopWaiting();
}

function pixelBin(): string {
  const pixelPackage = JSON.parse(readFileSync(join(pixelDir(), "package.json"), "utf8")) as {
    bin: { pixel: string };
  };
  return join(pixelDir(), pixelPackage.bin.pixel);
}

/**
 * Shows mdb in this pane through the daemon, and starts the daemon if none runs. Gives the exit
 * code when the pane cannot open. If the daemon stops, starts it again and shows the last
 * snapshot of the pane, at most 3 times in 60 seconds.
 */
async function openInDaemon(
  pane: Omit<OpenPane, "type" | "protocol">,
  stdin: { sent(): boolean; resend(): void } = { sent: () => false, resend: () => {} },
): Promise<
  number | { stopped(): boolean; openedAt(): number | null; exited: Promise<number>; stop(): void }
> {
  const path = daemonSocket();
  const first = await connectOrStart(path);
  if (!first)
    return fail(
      `mdb: the mdb daemon did not start. Its log is ${join(dirname(path), "daemon.log")}`,
    );
  const restarts = new Restarts(3, 60_000);
  const moves = new Restarts(5, 60_000);
  let snapshot: PaneSnapshot | null = null;
  let finished = false;
  let stopping = false;
  // The daemon of this connection showed the pane. Then a move comes from a different CLI.
  let opened = false;
  let openedAt: number | null = null;
  let current = first;
  const exited = new Promise<number>((done) => {
    const finish = (code: number) => {
      finished = true;
      done(code);
    };
    const attach = (socket: Socket) => {
      current = socket;
      let moved = false;
      // A move that answers this open-pane comes from this CLI: it starts the new daemon.
      opened = false;
      openedAt = null;
      onMessages(socket, (message) => {
        if (message.type === "closed") finish(message.code);
        else if (message.type === "error") finish(fail(`mdb: ${message.message}`));
        else if (message.type === "snapshot") snapshot = message.snapshot;
        else if (message.type === "opened") {
          opened = true;
          openedAt = Date.now();
        } else if (message.type === "move") moved = true;
      });
      socket.on("close", async () => {
        if (finished) return;
        if (stopping) return finish(1);
        let next: Socket | null;
        if (moved) {
          if (!moves.allow()) return finish(fail("mdb: the mdb daemon moved 5 times in 60s"));
          // The daemon of an older build quits. The CLI that asked for the upgrade starts the new
          // daemon. The others wait for it, so that they do not start a daemon of an older build.
          await sleep(100);
          next =
            (opened && (await waitForDaemon(path, DAEMON_START_MS))) ||
            (await connectOrStart(path));
        } else {
          if (!restarts.allow()) return finish(fail("mdb: the mdb daemon stopped 3 times in 60s"));
          next = await connectOrStart(path);
        }
        if (!next) return finish(fail("mdb: the mdb daemon stopped, and did not start again"));
        // The CLI stopped the pane while it waited for the daemon.
        if (stopping || finished) {
          next.destroy();
          return finish(1);
        }
        attach(next);
        const restart = restartStart(pane.start, snapshot, stdin.sent());
        send(next, { type: "open-pane", protocol: DAEMON_PROTOCOL, ...pane, start: restart.start });
        if (restart.resend) stdin.resend();
      });
    };
    attach(first);
  });
  send(first, { type: "open-pane", protocol: DAEMON_PROTOCOL, ...pane });
  return {
    stopped: () => finished,
    openedAt: () => openedAt,
    exited,
    stop: () => {
      stopping = true;
      current.destroy();
    },
  };
}

/** Connects to the daemon when it answers, within `ms`. */
async function waitForDaemon(path: string, ms: number): Promise<Socket | null> {
  const deadline = Date.now() + ms;
  let socket = await connectDaemon(path);
  while (!socket && Date.now() < deadline) {
    await sleep(100);
    socket = await connectDaemon(path);
  }
  return socket;
}

/** Connects to the daemon. Only one CLI starts it; the others wait for its socket. */
async function connectOrStart(path: string): Promise<Socket | null> {
  let socket = await connectDaemon(path);
  const deadline = Date.now() + DAEMON_START_MS;
  while (!socket && Date.now() < deadline) {
    const release = claimStart(path);
    if (release) {
      // A daemon can have started after the first connect.
      socket = await connectDaemon(path);
      if (!socket) {
        const started = startDaemon(path);
        // A daemon that stopped does not answer any more: try no longer.
        while (!socket && started.running() && Date.now() < deadline) {
          await sleep(100);
          socket = await connectDaemon(path);
        }
        // A daemon that lost the start to a different daemon stops: connect to the winner.
        if (!socket && !started.running()) {
          socket = await connectDaemon(path);
          release();
          return socket;
        }
      }
      release();
    } else {
      await sleep(100);
      socket = await connectDaemon(path);
    }
  }
  return socket;
}

/**
 * Starts the daemon in the background. It holds its own user data folder. The pixel command needs
 * a terminal, and the daemon has none. Thus this starts pixel's Electron with pixel's bootstrap,
 * as the pixel command does. `running` is false when the daemon could not start, or stopped.
 */
function startDaemon(path: string): { running(): boolean } {
  const profile = claimProfile(profileBase());
  const logDir = dirname(path);
  mkdirSync(logDir, { recursive: true });
  const log = openSync(join(logDir, "daemon.log"), "a");
  // The daemon serves many panes: the settings of this pane go in its open-pane message.
  const env = { ...process.env };
  for (const name of [
    "ELECTRON_RUN_AS_NODE",
    "PIXEL_TTY",
    "PIXEL_PANE",
    "PIXEL_FPS",
    "TERMINAL_BROWSER_FRAMES",
    "TERMINAL_BROWSER_PRESENT",
  ])
    delete env[name];
  const pixel = pixelDir();
  const electron = join(pixel, "electron", "dist", "Electron.app", "Contents", "MacOS", "pixel");
  if (!existsSync(electron)) {
    profile.release();
    process.stderr.write(`mdb: Electron is missing (${electron}). Install mdb again.\n`);
    return { running: () => false };
  }
  const child = spawn(
    electron,
    [
      join(pixel, "dist", "bootstrap.js"),
      join(PACKAGE_ROOT, "dist", "main", "main.js"),
      JSON.stringify({ daemon: path }),
      `--user-data-dir=${profile.dir}`,
    ],
    { detached: true, stdio: ["ignore", log, log], env, cwd: PACKAGE_ROOT },
  );
  let failed = false;
  child.on("error", (error) => {
    failed = true;
    profile.release();
    process.stderr.write(`mdb: the mdb daemon did not start: ${error.message}\n`);
  });
  if (child.pid) profile.handOver(child.pid);
  else profile.release();
  child.unref();
  return { running: () => !failed && child.exitCode === null && child.signalCode === null };
}

/** The name of the terminal on stdin, from `tty`. */
function stdinTty(): string | null {
  try {
    return execFileSync("tty", { stdio: [0, "pipe", "ignore"], encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

/** The name of the terminal on stdout, from `tty`. */
function stdoutTty(): string | null {
  try {
    return execFileSync("tty", { stdio: [1, "pipe", "ignore"], encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

/**
 * Waits for the mdb with this token to register, then sends it the stdin document. Null when
 * mdb quit first.
 */
async function sendWhenStarted(
  token: string,
  launch: Launch,
  content: StdinContent,
  stopped: () => boolean,
  openedAt: (() => number | null) | null = null,
): Promise<{ reply: Record<string, unknown> } | { problem: string } | null> {
  const limit = openedAt ? DAEMON_REGISTER_MS : REGISTER_TIMEOUT_MS;
  let deadline = Date.now() + limit;
  let told = false;
  while (Date.now() < deadline) {
    if (stopped()) return null;
    if (openedAt) deadline = (openedAt() ?? Date.now()) + limit;
    // A new pane can wait for its size until the terminal shows it, with no time limit.
    const waiting = listWaiting().find((found) => found.token === token);
    if (waiting && stillWaits(waiting)) {
      deadline = Date.now() + REGISTER_TIMEOUT_MS;
      if (!told && longWait(waiting)) {
        process.stderr.write(`mdb: ${WAITING_NOTE}\n`);
        told = true;
      }
    }
    const instance = listInstances().find((found) => found.token === token);
    if (instance) {
      try {
        const reply = await sendControl(instance.socket, openMessage(launch, content, token));
        return "error" in reply ? { problem: `mdb: ${reply.error}` } : { reply };
      } catch (error) {
        return {
          problem: `mdb: the new mdb did not take the document: ${(error as Error).message}`,
        };
      }
    }
    await sleep(100);
  }
  return { problem: `mdb: mdb did not start within ${limit / 1000}s` };
}

function openMessage(launch: Launch, content: StdinContent | null, token: string | null = null) {
  return {
    cmd: "open" as const,
    path: content ? content.key : launch.start.openPath,
    root: launch.start.root,
    heading: launch.start.heading,
    mode: launch.replace ? ("replace" as const) : ("tab" as const),
    ...(content ? { content } : {}),
    ...(token ? { token } : {}),
  };
}

function describe(launch: Launch, content: StdinContent | null): string {
  if (content) return content.title ?? "stdin";
  const target = launch.start.openPath ?? launch.start.root;
  const relativePath = relative(process.cwd(), target) || ".";
  const shown = relativePath.startsWith("..") ? target : relativePath;
  return launch.start.openPath ? shown : `the file list of ${shown}`;
}

async function reuse(
  instance: InstanceInfo,
  launch: Launch,
  content: StdinContent | null,
): Promise<number | null> {
  let reply;
  try {
    reply = await sendControl(instance.socket, openMessage(launch, content));
  } catch (error) {
    if (isGone(error)) return null;
    return fail(`mdb: the mdb pane in this tab did not answer: ${(error as Error).message}`);
  }
  if ("error" in reply) return fail(`mdb: ${reply.error}`);
  say(reuseLine(reply.result, describe(launch, content)));
  const warning = headingWarning(reply, launch.start.heading);
  if (warning) process.stderr.write(`${warning}\n`);
  return 0;
}

async function openSplit(
  terminal: Terminal,
  from: Pane,
  direction: Direction,
  launch: Launch,
  callerPath: string | null,
  content: StdinContent | null,
): Promise<number> {
  // A socket, not a process id: a daemon shows many panes in one process.
  const before = new Set(listInstances().map((instance) => instance.socket));
  const splitAt = Date.now();
  const token = content ? randomUUID() : null;
  try {
    await terminal.split!({
      from,
      direction,
      command: splitCommand(process.execPath, BIN, launch, from.tab, token),
      size: launch.size,
      tty: callerPath,
    });
  } catch (error) {
    return fail(`mdb: ${terminal.name}: ${(error as Error).message}`);
  }
  if (content && token) {
    const sent = await sendWhenStarted(token, launch, content, () => false);
    if (!sent || "problem" in sent) return fail(sent?.problem ?? "mdb: mdb quit");
    say(`mdb: opened ${describe(launch, content)} in a new pane (${direction})`);
    const warning = headingWarning(sent.reply, launch.start.heading);
    if (warning) process.stderr.write(`${warning}\n`);
    return 0;
  }
  const deadline = Date.now() + REGISTER_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (
      listInstances().some((instance) => !before.has(instance.socket) && instance.tab === from.tab)
    ) {
      say(`mdb: opened ${describe(launch, null)} in a new pane (${direction})`);
      return 0;
    }
    const waits = listWaiting().filter((found) => found.tab === from.tab && found.since >= splitAt);
    if (waits.some((found) => longWait(found))) {
      say(`mdb: opened ${describe(launch, null)} in a new pane (${direction}); ${WAITING_NOTE}`);
      return 0;
    }
    await sleep(100);
  }
  return fail(
    `mdb: opened a ${direction} pane, but mdb did not start in it within ${REGISTER_TIMEOUT_MS / 1000}s`,
  );
}

/** The panes that can take a document, newest first. */
function panes(): InstanceInfo[] {
  return panesToUse(listInstances(), listWaiting());
}

function skillCommand(args: string[]): number {
  if (args[0] !== "install" || args.length > 1) return fail("usage: mdb skill install");
  const read = (name: string) => readFileSync(join(PACKAGE_ROOT, "skill", name), "utf8");
  for (const result of installSkill(homedir(), read("SKILL.md"), read("codex-note.md"))) {
    if (result.status === "skipped")
      say(
        `${result.agent}: skipped ${result.path}. mdb did not write this file, so it is left as it is.`,
      );
    else say(`${result.agent}: ${result.status} ${result.path}`);
  }
  return 0;
}
