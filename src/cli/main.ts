import { randomUUID } from "node:crypto";
import { openSync } from "node:fs";
import { relative } from "node:path";
import {
  callerTty,
  canSplit,
  cannotOpenPanes,
  type Pane,
  type Terminal,
} from "@zenbu-labs/pixel/terminal";
import { type Direction, type Launch, parseArgs } from "../core/args.ts";
import { sendControl } from "../core/control.ts";
import { buildStamp } from "../core/daemon.ts";
import { listInstances } from "../core/registry.ts";
import { loadResume, type ResumeState, resumedLaunch, takeResumeToken } from "../core/resume.ts";
import { stdinKey } from "../core/stdin.ts";
import { sweepPanes } from "../core/sweep.ts";
import { listWaiting } from "../core/waiting.ts";
import type { StdinContent } from "../shared/remote.ts";
import { commentsCommand } from "./comments.ts";
import { daemonBackend } from "./daemon-client.ts";
import {
  openMessage,
  REGISTER_TIMEOUT_MS,
  sendWhenStarted,
  WAITING_NOTE,
  waitForSplit,
} from "./deliver.ts";
import { currentPane, findHost, type Host, withDefaults } from "./host.ts";
import {
  chooseAction,
  headingWarning,
  isGone,
  type OpenTarget,
  panesInTab,
  panesToUse,
  pixelEnv,
  reuseLine,
  splitCommand,
  wantsComments,
  wantsHelp,
  wantsSkill,
  wantsVersion,
} from "./launch.ts";
import { runPaneSession } from "./pane-session.ts";
import { BIN, PACKAGE_ROOT } from "./paths.ts";
import { fail, say } from "./report.ts";
import { startResume } from "./resume.ts";
import { skillCommand } from "./skill.ts";
import { standaloneBackend } from "./standalone.ts";
import { keyDevice, readStdin, stdinHasInput, ttyName } from "./stdin.ts";
import { USAGE } from "./usage.ts";
import { versionLine } from "./version.ts";

// A plain pipe that sends nothing in this time is not markdown for mdb, so mdb shows the file list.
const PIPE_WAIT_MS = 5_000;

export async function main(argv: string[]): Promise<number> {
  // First, because the text of a reply can look like an option.
  if (wantsComments(argv)) {
    const { stdin, env } = process;
    const result = await commentsCommand(argv.slice(1), { cwd: process.cwd(), env, stdin });
    process.stdout.write(result.out);
    process.stderr.write(result.err);
    return result.code;
  }
  if (wantsHelp(argv)) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (wantsVersion(argv)) {
    say(versionLine(PACKAGE_ROOT));
    return 0;
  }
  if (wantsSkill(argv)) return skillCommand(argv.slice(1));

  const resumeToken = takeResumeToken(process.env);
  const parsed = parseArgs(argv, process.cwd(), process.env);
  if ("error" in parsed) return fail(parsed.error);
  // The terminal started this mdb again: it starts from the state of the mdb that was there.
  const resumed = parsed.resume !== null ? loadResume(parsed.resume) : null;
  const launch = resumed ? resumedLaunch(parsed, resumed) : parsed;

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

  // The lists of panes remove nothing. Each mdb command that uses the panes removes one time
  // what stopped processes left.
  sweepPanes();
  const host = findHost(process.env);
  const tty = Boolean(process.stdout.isTTY);
  if (chooseAction(launch, { tty, tab: null, instances: [] }).kind === "here")
    return runHere(launch, content, host, { token: resumeToken, state: resumed });

  const { terminal } = host;
  if (!terminal || !canSplit(terminal)) return fail(`mdb: ${cannotOpenPanes(terminal)}`);
  const callerPath = callerTty().path;
  let from: Pane | null;
  try {
    from = await currentPane(terminal, callerPath);
  } catch (error) {
    return fail(`mdb: ${terminal.name}: ${(error as Error).message}`);
  }
  if (!from) return fail(`mdb: could not find which ${terminal.name} pane you are in`);

  const choose = async () =>
    chooseAction(launch, {
      tty,
      tab: from.tab,
      instances: launch.fresh ? [] : await panes(terminal, from.tab),
    });
  let action = await choose();
  if (action.kind === "reuse") {
    let done = await reuse(action.instance, launch, content);
    // A waiting pane can start, and close its queue, between the list and the send.
    if (done === null) {
      action = await choose();
      if (action.kind === "reuse") done = await reuse(action.instance, launch, content);
    }
    if (done !== null) return done;
  }
  const direction: Direction =
    action.kind === "split" ? action.direction : (launch.split ?? "right");
  return openSplit(terminal, from, direction, launch, callerPath, content);
}

async function runHere(
  launch: Launch,
  content: StdinContent | null,
  host: Host,
  resumed: { token: string | null; state: ResumeState | null },
): Promise<number> {
  // pixel reads keys from stdin. When stdin was a pipe, it gets the terminal instead. It
  // must be the terminal's own device: pixel finds its pane by the name, and /dev/tty
  // names no pane.
  let keys: "inherit" | number = "inherit";
  let device: string | null = null;
  const render = withDefaults(launch.render, host.render);
  const env = { ...process.env, ...pixelEnv(render) };
  if (!process.stdin.isTTY) {
    device = keyDevice(callerTty().path) ?? keyDevice(ttyName(1));
    try {
      if (!device) throw new Error("no device");
      keys = openSync(device, "r");
    } catch {
      return fail("mdb: no terminal to read keys from");
    }
    env.PIXEL_TTY = device;
  }
  const backend =
    process.env.MDB_DAEMON === "0"
      ? standaloneBackend(keys, env)
      : daemonBackend(() => {
          const tty = device ?? ttyName(0);
          if (!tty) return null;
          const strings = Object.fromEntries(
            Object.entries(env).filter(
              (entry): entry is [string, string] => entry[1] !== undefined,
            ),
          );
          const build = buildStamp(PACKAGE_ROOT);
          return { tty, cwd: process.cwd(), env: strings, fps: render.fps, build };
        });
  return runPaneSession(
    { launch, content, host, backend, resumed },
    {
      env: process.env,
      pid: process.pid,
      warn: (line) => void process.stderr.write(`${line}\n`),
      startResume,
    },
  );
}

function describe(launch: Launch, content: StdinContent | null): string {
  if (content) return content.title ?? "stdin";
  const target = launch.start.openPath ?? launch.start.root;
  const relativePath = relative(process.cwd(), target) || ".";
  const shown = relativePath.startsWith("..") ? target : relativePath;
  return launch.start.openPath ? shown : `the file list of ${shown}`;
}

async function reuse(
  instance: OpenTarget,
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
  const found = await waitForSplit(from.tab, before, splitAt);
  if (found) {
    const note = found === "waiting" ? `; ${WAITING_NOTE}` : "";
    say(`mdb: opened ${describe(launch, null)} in a new pane (${direction})${note}`);
    return 0;
  }
  return fail(
    `mdb: opened a ${direction} pane, but mdb did not start in it within ${REGISTER_TIMEOUT_MS / 1000}s`,
  );
}

/** The panes that can take a document, newest first, without the panes that left `tab`. */
async function panes(terminal: Terminal, tab: string): Promise<OpenTarget[]> {
  const found = panesToUse(listInstances(), listWaiting());
  // Ask the terminal only when a pane of this tab can tell where it is.
  if (!terminal.listPanes || !found.some((pane) => pane.tab === tab && pane.tty)) return found;
  return panesInTab(found, tab, await terminal.listPanes().catch(() => null));
}
