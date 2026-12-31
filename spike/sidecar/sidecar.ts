// The Node side of the tgk spike. It does the work of the Electron main process for one page:
// it answers the calls of the `window.mdb` bridge with the code in `src/core`, and it watches
// files. The Rust host sends one JSON request on each line of stdin, and reads the answers and
// the events on stdout.
import { spawn } from "node:child_process";
import { closeSync, openSync, readSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { ReadStream } from "node:tty";
import { parseArgs } from "../../src/core/args.ts";
import { changeComments, commentsDir, readComments } from "../../src/core/comments.ts";
import { hasDisplay } from "../../src/core/display.ts";
import { classifyLink, isOpenableUrl } from "../../src/core/links.ts";
import { ORPHAN_SCRIPT, orphanProblem, rexOpenCommand } from "../../src/core/open-url.ts";
import { loadDoc, renderStdinDoc } from "../../src/core/render.ts";
import { scanDocs } from "../../src/core/scan.ts";
import { searchDocs } from "../../src/core/search.ts";
import { type StdinDoc, StdinStore, docPathFor, isStdinKey } from "../../src/core/stdin.ts";
import { toggleTask } from "../../src/core/task.ts";
import { terminalTitle } from "../../src/core/terminal-title.ts";
import { onLines } from "./lines.ts";
import { PaneControl } from "./publish.ts";
import { CommentsWatcher, DocWatchers, FolderWatchers } from "../../src/main/watcher.ts";
import type {
  CommentChange,
  OpenResult,
  ScanResult,
  StartOptions,
} from "../../src/shared/types.ts";

const NO_STDIN_COMMENTS = "no comments on piped documents";

function send(message: unknown): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

const emit = (event: string, ...args: unknown[]) => send({ event, args });

/** The start options: the JSON that the mdb CLI gives, or the arguments of `mdb` for a direct run. */
function startOptions(): StartOptions {
  const first = process.argv[2];
  if (first?.startsWith("{")) return JSON.parse(first) as StartOptions;
  const parsed = parseArgs(process.argv.slice(2), process.cwd(), process.env);
  if ("error" in parsed) {
    process.stderr.write(`${parsed.error}\n`);
    process.exit(2);
  }
  return parsed.start;
}

// Ladybird paints its own color under a transparent page, and tgk has no way to show the
// terminal through the page. Thus the page is always solid, with the background of the terminal.
const start: StartOptions = { ...startOptions(), background: "solid" };

const scans = new Map<string, Promise<ScanResult>>();
const stdin = new StdinStore();
const docs = new DocWatchers((path) => emit("changed", path));
const folders = new FolderWatchers((root) => emit("folder-changed", root));
const comments = new CommentsWatcher(commentsDir(), () => emit("comments-changed"));
const control = new PaneControl(send);

function scan(dir: string, fresh = false): Promise<ScanResult> {
  if (fresh) scans.delete(dir);
  let pending = scans.get(dir);
  if (!pending) {
    pending = scanDocs(dir);
    scans.set(dir, pending);
  }
  return pending;
}

/** Runs the command. Gives null on success, or else what the command wrote about its problem. */
function problemOf(command: string[]): Promise<string | null> {
  return new Promise((done) => {
    const child = spawn("/bin/sh", ["-c", ORPHAN_SCRIPT, "sh", ...command], {
      cwd: "/",
      stdio: ["ignore", "pipe", "ignore"],
    });
    let output = "";
    child.stdout.on("data", (data) => (output = (output + data).slice(-4000)));
    child.on("error", (error) => done(error.message));
    child.stdout.on("close", () => done(orphanProblem(output)));
  });
}

/** The command of the desktop that opens a file or a link. Null on a server with no display. */
const desktopOpener = hasDisplay(process.env, process.platform)
  ? process.platform === "darwin"
    ? "open"
    : "xdg-open"
  : null;

/** Opens a web link as `src/main/open-url.ts` does, with the command of the desktop for Electron. */
async function openExternal(url: string): Promise<OpenResult> {
  const rex = rexOpenCommand(url, process.env);
  const problem = rex ? await problemOf(rex) : null;
  if (rex && problem === null) return { opened: true };
  if (desktopOpener && (await problemOf([desktopOpener, url])) === null) return { opened: true };
  return problem ? { opened: false, problem } : { opened: false };
}

/** Shows a file in the file manager. On a server, there is none. */
function reveal(path: string): void {
  if (!desktopOpener) return;
  const args = desktopOpener === "open" ? ["-R", path] : [dirname(path)];
  const child = spawn(desktopOpener, args, { stdio: "ignore", detached: true });
  // With no handler, a command that is not there stops the sidecar.
  child.on("error", (error) => process.stderr.write(`${desktopOpener}: ${error.message}\n`));
  child.unref();
}

/**
 * Asks the terminal for its colors (OSC 10, 11, and 4), as pixel does for `window.pixel.theme()`.
 * The host calls this before tgk takes the terminal.
 */
function queryTheme(): {
  foreground: number[];
  background: number[];
  ansi: (number[] | null)[];
} | null {
  let fd: number;
  try {
    fd = openSync("/dev/tty", "r+");
  } catch {
    return null;
  }
  const tty = new ReadStream(fd);
  tty.setRawMode(true);
  let text = "";
  try {
    const palette = Array.from({ length: 8 }, (_, i) => `\x1b]4;${i};?\x1b\\`).join("");
    // The device attributes answer comes last, also from a terminal that ignores the colors.
    writeSync(fd, `\x1b]10;?\x1b\\\x1b]11;?\x1b\\${palette}\x1b[c`);
    const buffer = Buffer.alloc(4096);
    const until = Date.now() + 1000;
    const attributes = new RegExp(String.raw`\u001b\[\?[\d;]*c`);
    while (!attributes.test(text) && Date.now() < until) {
      try {
        text += buffer.toString("latin1", 0, readSync(fd, buffer));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EAGAIN") break;
      }
    }
  } finally {
    tty.setRawMode(false);
    tty.destroy();
    try {
      closeSync(fd);
    } catch {
      // The stream closed it.
    }
  }
  const color = (prefix: string): number[] | null => {
    const match = new RegExp(`\\]${prefix};rgba?:([0-9a-f]+)/([0-9a-f]+)/([0-9a-f]+)`, "i").exec(
      text,
    );
    return match ? match.slice(1, 4).map((part) => parseInt(part.slice(0, 2), 16)) : null;
  };
  const foreground = color("10");
  const background = color("11");
  if (!foreground || !background) return null;
  return { foreground, background, ansi: Array.from({ length: 8 }, (_, i) => color(`4;${i}`)) };
}

const methods: Record<string, (...args: never[]) => unknown> = {
  theme: () => queryTheme(),
  title: (pageTitle: string) => terminalTitle(pageTitle),
  start: () => start,
  // Only a page that is ready can take a document, so the pane has no record before this.
  ready: () =>
    control.publish({
      id: start.paneId ?? String(process.pid),
      tab: start.tab,
      token: start.waitToken,
      ...(process.env.MDB_TGK_TTY && { tty: process.env.MDB_TGK_TTY }),
    }),
  opened: (open: number, result: object | null, problem?: string) =>
    control.opened(open, result, problem),
  scan: (dir: string) => scan(dir, true),
  search: async (dir: string, query: string) => searchDocs((await scan(dir)).docs, query),
  render: (path: string) => {
    if (!isStdinKey(path)) return loadDoc(path);
    const doc = stdin.get(path);
    return doc ? renderStdinDoc(path, doc) : { missing: true, path };
  },
  classifyLink: (href: string, docPath: string) => {
    const doc = isStdinKey(docPath) ? stdin.get(docPath) : null;
    return classifyLink(href, doc ? docPathFor(doc) : docPath);
  },
  openExternal: (url: string) => (isOpenableUrl(url) ? openExternal(url) : { opened: false }),
  putStdin: (key: string, doc: StdinDoc) => {
    const known = stdin.has(key);
    if (stdin.put(key, doc) && known) emit("changed", key);
  },
  toggleTask: (path: string, stamp: string, offset: number, checked: boolean) =>
    toggleTask(path, stamp, offset, checked),
  comments: (path: string) =>
    isStdinKey(path) ? { problem: NO_STDIN_COMMENTS } : readComments(path),
  changeComments: (path: string, change: CommentChange) =>
    isStdinKey(path)
      ? { ok: false, reason: "failed", problem: NO_STDIN_COMMENTS }
      : changeComments(path, change),
  forgetStdin: (keys: string[]) => {
    for (const key of keys) stdin.forget(key);
  },
  watch: (paths: string[]) => docs.set(paths.filter((path) => !isStdinKey(path))),
  watchFolders: (roots: string[]) => folders.set(roots),
  reveal,
};

interface Request {
  id?: number;
  method: string;
  args?: unknown[];
}

async function handle(request: Request): Promise<void> {
  const method = methods[request.method];
  try {
    if (!method) throw new Error(`no method ${request.method}`);
    const result = await method(...((request.args ?? []) as never[]));
    if (request.id !== undefined) send({ id: request.id, result: result ?? null });
  } catch (error) {
    if (request.id !== undefined) send({ id: request.id, error: String(error) });
    else process.stderr.write(`${request.method}: ${String(error)}\n`);
  }
}

const quit = () => {
  control.close();
  docs.close();
  folders.close();
  comments.close();
  process.exit(0);
};
onLines(
  process.stdin,
  (line) => {
    if (line) void handle(JSON.parse(line) as Request);
  },
  quit,
);
// A terminal that closes the pane sends SIGHUP to the sidecar too. The record must not stay.
for (const signal of ["SIGHUP", "SIGTERM"] as const) process.on(signal, quit);
