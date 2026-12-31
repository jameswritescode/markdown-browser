import { existsSync, readFileSync, statSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { changeComments, listComments, realDocPath } from "../core/comments.ts";
import { type SourceText, sourceText } from "../core/source-text.ts";
import { placeAnchor } from "../shared/anchor.ts";
import { waitsForAgent } from "../shared/comments-state.ts";
import type { CommentDoc, CommentMessage, CommentThread } from "../shared/types.ts";
import { readStdin } from "./stdin.ts";
import { USAGE } from "./usage.ts";

export interface CommentsIo {
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdin: NodeJS.ReadableStream;
}

export interface CommentsOutput {
  code: number;
  out: string;
  err: string;
}

const QUOTE_MAX = 60;
/** The id of a thread, and how many of its messages the agent has read. */
const FULL_ID = /^([a-z][a-z0-9]{3})\.(\d{1,9})$/;

const error = (message: string): CommentsOutput => ({ code: 1, out: "", err: `mdb: ${message}\n` });

/** `mdb comments`: what an agent uses to read and answer the comments of the user. */
export async function commentsCommand(argv: string[], io: CommentsIo): Promise<CommentsOutput> {
  if (argv[0] === "reply" || argv[0] === "resolve") return answer(argv[0], argv.slice(1), io);
  if (argv.includes("--help") || argv.includes("-h")) return { code: 0, out: USAGE, err: "" };
  const unknown = argv.find((arg) => arg.startsWith("-") && arg !== "--all");
  if (unknown) return error(`unknown option for mdb comments: ${unknown}`);
  const paths = argv.filter((arg) => arg !== "--all");
  if (paths.length > 1) return error("mdb comments takes one file or folder");
  return list(paths[0] ?? null, argv.includes("--all"), io);
}

async function answer(
  kind: "reply" | "resolve",
  args: string[],
  { cwd, env, stdin }: CommentsIo,
): Promise<CommentsOutput> {
  const usage =
    kind === "reply"
      ? "usage: mdb comments reply <id> <text> (put the text in quotes, or use - for stdin)"
      : "usage: mdb comments resolve <id> [--reply <text>] (put the text in quotes, or use - for stdin)";
  const [given, ...rest] = args;
  if (!given) return error(usage);
  let text: string | null = null;
  if (kind === "reply") {
    if (rest.length !== 1) return error(usage);
    text = rest[0]!;
  } else if (rest.length === 1 && rest[0]!.startsWith("--reply=")) {
    text = rest[0]!.slice("--reply=".length);
  } else if (rest.length > 0) {
    if (rest.length !== 2 || rest[0] !== "--reply") return error(usage);
    text = rest[1]!;
  }

  const id = FULL_ID.exec(given)?.[1] ?? given;
  const doc = listComments(env).docs.find(({ threads }) => threads.some((t) => t.id === id));
  if (!doc) return error(`there is no comment ${given}. Run mdb comments to see the comments.`);
  const full = FULL_ID.exec(given);
  if (!full)
    return error(
      `give the full id from mdb comments, for example ${id}.1. The number tells which messages you read.`,
    );
  if (text === "-") text = ((await readStdin(stdin, null)) ?? "").trimEnd();
  const read = Number(full[2]);
  const change =
    kind === "reply"
      ? ({ kind: "message", id, author: "agent", text: text!, read, draftId: null } as const)
      : ({ kind: "resolve", id, author: "agent", text, read } as const);
  const result = await changeComments(doc.path, change, env);
  if (result.ok) {
    const did = kind === "reply" ? "replied to" : "resolved";
    return { code: 0, out: `mdb: ${did} ${id} in ${shownPath(doc.path, cwd)}\n`, err: "" };
  }
  if (result.reason !== "stale" || !result.thread) return error(result.problem);
  const { messages } = result.thread;
  return error(
    `the user added to comment ${id} after you read it. Nothing changed. The new messages:\n` +
      `${messages.slice(read).map(messageLines).join("\n")}\n` +
      `Read them, and then use the id ${id}.${messages.length}`,
  );
}

function list(path: string | null, all: boolean, { cwd, env }: CommentsIo): CommentsOutput {
  const { docs, problems } = listComments(env);
  const scope = realDocPath(resolve(cwd, path ?? "."));
  const inScope = (doc: CommentDoc) => isInside(doc.path, scope);
  if (path !== null && !existsSync(scope) && !docs.some(inScope))
    return error(`no such file or folder: ${path}`);

  const parts: string[] = [];
  const count = { agent: 0, user: 0, missing: 0 };
  for (const doc of docs.filter(inScope)) {
    const source = readSource(doc.path);
    const waiting = doc.threads.filter(waitsForAgent).length;
    if (!source && !all) {
      count.missing += waiting;
      continue;
    }
    count.agent += waiting;
    count.user += doc.threads.filter((t) => !t.resolved && !waitsForAgent(t)).length;
    const shown = all ? doc.threads : doc.threads.filter(waitsForAgent);
    if (!shown.length) continue;
    const threads = shown
      .map((thread) => describe(thread, source))
      .sort((a, b) => a.line - b.line)
      .map(({ text }) => text);
    const name = `${shownPath(doc.path, cwd)}${source ? "" : " (missing)"}`;
    parts.push(`${[name, ...threads].join("\n")}\n`);
  }

  const summary = [
    count.agent ? `${threadsThatWait(count.agent)} for you.` : "No comments wait for you.",
  ];
  const more = all ? "" : " (--all)";
  if (count.user) summary.push(`${count.user} ${wait(count.user)} for the user${more}.`);
  if (count.missing)
    summary.push(
      `${count.missing} ${count.missing === 1 ? "is" : "are"} in a missing document (--all).`,
    );
  const others = docs
    .filter((doc) => !inScope(doc) && existsSync(doc.path))
    .map((doc) => ({ path: doc.path, count: doc.threads.filter(waitsForAgent).length }))
    .filter((other) => other.count > 0)
    .map((other) => {
      const waits = other.count === 1 ? "thread that waits" : "threads that wait";
      return `Also: ${shownPath(other.path, cwd)} has ${other.count} ${waits} for you.`;
    });
  parts.push(`${[summary.join(" "), ...others].join("\n")}\n`);
  return {
    code: 0,
    out: parts.join("\n"),
    err: problems.map((problem) => `mdb: ${problem}\n`).join(""),
  };
}

const wait = (count: number) => (count === 1 ? "waits" : "wait");
const threadsThatWait = (count: number) =>
  `${count} ${count === 1 ? "thread" : "threads"} ${wait(count)}`;

/** A thread as the agent sees it, and its line in the document, for the order of the list. */
function describe(
  thread: CommentThread,
  source: SourceText | null,
): { line: number; text: string } {
  const { quote, heading } = thread.anchor;
  const place = source ? placeAnchor(source.text, thread.anchor) : null;
  let line = Infinity;
  const where: string[] = place && place.kind !== "found" ? ["outdated"] : [];
  if (place?.kind === "found") {
    const [first, last] = source!.linesAt(place.start, place.end);
    line = first;
    where.push(first === last ? `line ${first}` : `lines ${first}-${last}`);
  } else if (place?.kind === "changed") {
    [line] = source!.linesAt(place.at, place.at + 1);
    where.push(`was near line ${line}`);
  } else if (heading) where.push(`was in "${heading}"`);
  const shown = [...quote.replace(/\s+/g, " ")];
  const cut = shown.length > QUOTE_MAX ? `${shown.slice(0, QUOTE_MAX).join("")}…` : shown.join("");
  const state = thread.resolved
    ? "[resolved]"
    : waitsForAgent(thread)
      ? ""
      : "[waits for the user]";
  const head = [`${thread.id}.${thread.messages.length}`, where.join(", "), `"${cut}"`, state];
  const lines = [`  ${head.filter(Boolean).join("  ")}`, ...thread.messages.map(messageLines)];
  return { line, text: lines.join("\n") };
}

function messageLines({ author, text }: CommentMessage): string {
  const name = `    ${author}: `;
  return (
    name + text.replace(/\r\n?|\n/g, "\n").replace(/\n(?=[^\n])/g, `\n${" ".repeat(name.length)}`)
  );
}

/** The text of a document, or null when it is gone. */
function readSource(path: string): SourceText | null {
  try {
    if (!statSync(path).isFile()) return null;
    return sourceText(readFileSync(path, "utf8"), path);
  } catch {
    return null;
  }
}

function isInside(path: string, scope: string): boolean {
  return path === scope || path.startsWith(scope.endsWith(sep) ? scope : scope + sep);
}

/** The path from the current folder, or the full path when the document is not in it. */
function shownPath(path: string, cwd: string): string {
  const folder = realDocPath(cwd);
  return isInside(path, folder) ? relative(folder, path) : path;
}
