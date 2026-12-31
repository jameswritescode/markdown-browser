import { createHash, randomInt } from "node:crypto";
import {
  accessSync,
  constants,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { CommentChange, CommentDoc, CommentMessage, CommentResult } from "../shared/types.ts";
import { takeLockFile } from "./lockfile.ts";
import { stateDir } from "./pane-paths.ts";
import { alive } from "./registry.ts";

const LOCK_WAIT_MS = 2_000;
const LOCK_RETRY_MS = 20;
/** A change takes some milliseconds. A lock this old is from a stopped process whose id is in use again. */
const LOCK_OLD_MS = 10_000;
const LETTERS = "abcdefghijklmnopqrstuvwxyz";
const LETTERS_AND_DIGITS = `${LETTERS}0123456789`;
const ID_LENGTH = 4;
/** The id of a thread, as the source of a regular expression. `newId` makes the ids. */
export const THREAD_ID = `[a-z][a-z0-9]{${ID_LENGTH - 1}}`;

type Failure = Extract<CommentResult, { ok: false }>;

export function commentsDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDir(env), "comments");
}

/**
 * The file that gets a new time after each change. The panes watch it. A watch of the folder would
 * use the file event service of macOS, which can be slow, or stop.
 */
export function changeMark(dir: string): string {
  return join(dir, ".changed");
}

/** The path that names a document in the store, also when the document is gone. */
export function realDocPath(path: string): string {
  const full = resolve(path);
  try {
    return realpathSync.native(full);
  } catch {
    const folder = dirname(full);
    return folder === full ? full : join(realDocPath(folder), basename(full));
  }
}

function fileOf(realPath: string, env: NodeJS.ProcessEnv): string {
  const name = createHash("sha256").update(realPath).digest("hex").slice(0, 32);
  return join(commentsDir(env), `${name}.json`);
}

/** The comments in a store file. Null when there is no file. */
function readFile(file: string): CommentDoc | { problem: string } | null {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    return { problem: `cannot read the comments: ${(error as Error).message}` };
  }
  let doc: Partial<CommentDoc> | null = null;
  try {
    doc = JSON.parse(text) as Partial<CommentDoc> | null;
  } catch {}
  if (typeof doc?.version === "number" && doc.version !== 1)
    return { problem: `a newer mdb wrote the comments in ${file}` };
  if (
    doc?.version !== 1 ||
    typeof doc.path !== "string" ||
    !Array.isArray(doc.threads) ||
    !Array.isArray(doc.drafts)
  )
    return { problem: `the comments file is damaged: ${file}` };
  return doc as CommentDoc;
}

export function readComments(
  path: string,
  env: NodeJS.ProcessEnv = process.env,
): CommentDoc | { problem: string } {
  const real = realDocPath(path);
  return readFile(fileOf(real, env)) ?? { version: 1, path: real, threads: [], drafts: [] };
}

/** The comments of all documents, in the order of their paths. */
export function listComments(env: NodeJS.ProcessEnv = process.env): {
  docs: CommentDoc[];
  problems: string[];
} {
  const docs: CommentDoc[] = [];
  const problems: string[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(commentsDir(env)).filter((name) => name.endsWith(".json"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      problems.push(`cannot read the comments: ${(error as Error).message}`);
  }
  for (const name of names) {
    const doc = readFile(join(commentsDir(env), name));
    if (!doc) continue;
    if ("problem" in doc) problems.push(doc.problem);
    else docs.push(doc);
  }
  docs.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { docs, problems };
}

// The changes of this process wait in one line, so that a later change is never made first.
let last: Promise<unknown> = Promise.resolve();

export function changeComments(
  path: string,
  change: CommentChange,
  env: NodeJS.ProcessEnv = process.env,
): Promise<CommentResult> {
  const result = last.then(() => changeWithLock(path, change, env));
  last = result;
  return result;
}

async function changeWithLock(
  path: string,
  change: CommentChange,
  env: NodeJS.ProcessEnv,
): Promise<CommentResult> {
  const dir = commentsDir(env);
  const lock = join(dir, ".lock");
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    accessSync(dir, constants.W_OK);
    const end = Date.now() + LOCK_WAIT_MS;
    while (!takeLockFile(lock, process.pid, staleLock)) {
      if (Date.now() > end)
        return fail("locked", "a different process is changing the comments. Try again.");
      await sleep(LOCK_RETRY_MS);
    }
    // No await from here to the release: thus the lock is never held for long.
    try {
      return changeNow(path, change, env);
    } finally {
      release(lock);
    }
  } catch (error) {
    return fail("failed", `cannot save the comment: ${(error as Error).message}`);
  }
}

/** A lock with our own process id is from an earlier process: we never wait while we hold it. */
function staleLock(holder: number, since: number): boolean {
  return holder === process.pid || !alive(holder) || Date.now() - since > LOCK_OLD_MS;
}

function release(lock: string): void {
  try {
    if (readFileSync(lock, "utf8") === String(process.pid)) rmSync(lock, { force: true });
  } catch {}
}

function changeNow(path: string, change: CommentChange, env: NodeJS.ProcessEnv): CommentResult {
  const real = realDocPath(path);
  const file = fileOf(real, env);
  const doc = readComments(real, env);
  if ("problem" in doc) return fail("damaged", doc.problem);
  const before = JSON.stringify(doc);
  const id = apply(doc, change, () => newId(env));
  if (id !== null && typeof id !== "string") return id;
  const after = JSON.stringify(doc);
  if (after !== before) {
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, after, { mode: 0o600 });
    renameSync(temporary, file);
    try {
      writeFileSync(changeMark(commentsDir(env)), `${Date.now()}`, { mode: 0o600 });
    } catch {
      // The change is saved. The panes show it after the next one.
    }
  }
  return { ok: true, doc, id };
}

/** Changes `doc`, and gives the id of the thread that changed. */
function apply(
  doc: CommentDoc,
  change: CommentChange,
  makeId: () => string,
): string | null | Failure {
  const dropDraft = (id: string | null) => {
    doc.drafts = doc.drafts.filter((draft) => draft.id !== id);
  };
  const message = (author: CommentMessage["author"], text: string): CommentMessage => ({
    author,
    text,
    at: Date.now(),
  });

  if ("text" in change && change.text !== null && !change.text.trim())
    return fail("empty", "the message is empty");

  if (change.kind === "drop-draft") {
    dropDraft(change.id);
    return null;
  }
  if (change.kind === "add") {
    const id = makeId();
    const messages = [message("user", change.text)];
    doc.threads.push({ id, anchor: change.anchor, resolved: false, seen: true, messages });
    dropDraft(change.draftId);
    return id;
  }
  const id = change.kind === "draft" ? change.draft.threadId : change.id;
  const thread = doc.threads.find((candidate) => candidate.id === id);
  if (!thread && id !== null) return fail("unknown", `there is no comment ${id}`);
  if (change.kind === "draft") {
    const at = doc.drafts.findIndex((draft) => draft.id === change.draft.id);
    if (at === -1) doc.drafts.push(change.draft);
    else doc.drafts[at] = change.draft;
    return id;
  }
  if (!thread) return null;

  if ("read" in change && change.read !== null) {
    const { read } = change;
    if (read > thread.messages.length)
      return fail("unknown", `comment ${id} has only ${thread.messages.length} messages`);
    if (thread.messages.slice(read).some(({ author }) => author === "user"))
      return { ...fail("stale", `the user added to comment ${id}`), thread };
  }
  switch (change.kind) {
    case "message":
      thread.messages.push(message(change.author, change.text));
      if (change.author === "user") thread.resolved = false;
      else thread.seen = false;
      dropDraft(change.draftId);
      break;
    case "resolve":
      if (change.text !== null) thread.messages.push(message(change.author, change.text));
      if (change.author === "agent" && (change.text !== null || !thread.resolved))
        thread.seen = false;
      thread.resolved = true;
      break;
    case "reopen":
      thread.resolved = false;
      break;
    case "delete":
      doc.threads = doc.threads.filter((other) => other !== thread);
      doc.drafts = doc.drafts.filter((draft) => draft.threadId !== id);
      break;
    case "seen":
      if (thread.messages.length === change.messages && thread.resolved === change.resolved)
        thread.seen = true;
      break;
  }
  return id;
}

/** An id that no thread in the store has. Letters first, so that it is never read as a number. */
function newId(env: NodeJS.ProcessEnv): string {
  const used = new Set(listComments(env).docs.flatMap((doc) => doc.threads.map(({ id }) => id)));
  const pick = (from: string) => from[randomInt(from.length)]!;
  for (;;) {
    const rest = Array.from({ length: ID_LENGTH - 1 }, () => pick(LETTERS_AND_DIGITS));
    const id = pick(LETTERS) + rest.join("");
    if (!used.has(id)) return id;
  }
}

function fail(reason: Failure["reason"], problem: string): Failure {
  return { ok: false, reason, problem };
}
