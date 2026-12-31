import { ipcMain, shell, type IpcMainEvent, type WebContents } from "@zenbu-labs/pixel/electron";
import { changeComments, commentsDir, readComments } from "../core/comments.ts";
import { classifyLink, isOpenableUrl } from "../core/links.ts";
import { loadDoc, renderStdinDoc } from "../core/render.ts";
import { scanDocs } from "../core/scan.ts";
import { searchDocs } from "../core/search.ts";
import { type StdinDoc, StdinStore, docPathFor } from "../core/stdin.ts";
import { toggleTask } from "../core/task.ts";
import {
  INVOKE,
  type Invoke,
  type MdbBridge,
  PUSH,
  type Push,
  type PushArgs,
  SEND,
  type Send,
} from "../shared/bridge.ts";
import { NO_STDIN_COMMENTS } from "../shared/comments-state.ts";
import { isStdinKey } from "../shared/stdin-key.ts";
import type { OpenResult, ScanResult, StartOptions } from "../shared/types.ts";
import { CommentsWatcher, DocWatchers, FolderWatchers } from "./watcher.ts";

/** What a page asks of the pane that shows it. */
export interface PaneHooks {
  copy(text: string): void;
  /** Opens a web link for the user. */
  openExternal(url: string): Promise<OpenResult>;
  quit(): void;
  /** The page can take a document from outside. */
  ready?(): void;
}

/** The main-process state of one page: its start options, scans, watchers, and stdin documents. */
class PageSession {
  private readonly scans = new Map<string, Promise<ScanResult>>();
  readonly stdin = new StdinStore();
  readonly watchers: DocWatchers;
  readonly folders: FolderWatchers;
  private readonly comments: CommentsWatcher;

  constructor(
    readonly options: StartOptions,
    readonly contents: WebContents,
    readonly hooks: PaneHooks,
  ) {
    this.watchers = new DocWatchers((path) => push(contents, "onChanged", path));
    this.folders = new FolderWatchers((root) => push(contents, "onFolderChanged", root));
    this.comments = new CommentsWatcher(commentsDir(), () => push(contents, "onCommentsChanged"));
  }

  scan(dir: string, fresh = false): Promise<ScanResult> {
    if (fresh) this.scans.delete(dir);
    let pending = this.scans.get(dir);
    if (!pending) {
      pending = scanDocs(dir);
      this.scans.set(dir, pending);
    }
    return pending;
  }

  close(): void {
    this.watchers.close();
    this.folders.close();
    this.comments.close();
  }
}

const sessions = new Map<WebContents, PageSession>();

/**
 * Gives the page in `contents` its own IPC state. The IPC handlers are the same for all pages in
 * the process, and find the state of a page from the sender. Returns a function that removes it.
 */
export function attachIpc(
  options: StartOptions,
  contents: WebContents,
  hooks: PaneHooks,
): () => void {
  registerHandlers();
  sessions.get(contents)?.close();
  const session = new PageSession(options, contents, hooks);
  sessions.set(contents, session);
  return () => {
    session.close();
    if (sessions.get(contents) === session) sessions.delete(contents);
  };
}

/** The stdin documents with these keys that the page in `contents` has. */
export function stdinDocs(contents: WebContents, keys: string[]): Record<string, StdinDoc> {
  const session = sessions.get(contents);
  const docs: Record<string, StdinDoc> = {};
  for (const key of keys) {
    const doc = session?.stdin.get(key);
    if (doc) docs[key] = doc;
  }
  return docs;
}

/** Sends an event of the bridge to the page in `contents`. */
export function push<K extends Push>(contents: WebContents, name: K, ...args: PushArgs<K>): void {
  if (!contents.isDestroyed()) contents.send(PUSH[name], ...args);
}

function sessionOf(event: { sender: WebContents }): PageSession {
  const session = sessions.get(event.sender);
  if (!session) throw new Error("mdb: no pane for this page");
  return session;
}

type Answer<K extends Invoke> = Awaited<ReturnType<MdbBridge[K]>>;

/** Answers a call of the bridge. `session` gives the state of the page, and throws with no pane. */
function handle<K extends Invoke>(
  name: K,
  run: (
    session: () => PageSession,
    ...args: Parameters<MdbBridge[K]>
  ) => Answer<K> | Promise<Answer<K>>,
): void {
  ipcMain.handle(INVOKE[name], (event, ...args) =>
    run(() => sessionOf(event), ...(args as Parameters<MdbBridge[K]>)),
  );
}

/** Takes a call of the bridge that has no answer. It ignores a page with no pane. */
function on<K extends Send>(
  name: K,
  run: (session: PageSession, ...args: Parameters<MdbBridge[K]>) => void,
): void {
  ipcMain.on(SEND[name], (event: IpcMainEvent, ...args: unknown[]) => {
    const session = sessions.get(event.sender);
    if (session) run(session, ...(args as Parameters<MdbBridge[K]>));
  });
}

let registered = false;

function registerHandlers(): void {
  if (registered) return;
  registered = true;
  handle("start", (session) => session().options);
  handle("scan", (session, dir) => session().scan(dir, true));
  handle("search", async (session, dir, query) =>
    searchDocs((await session().scan(dir)).docs, query),
  );
  handle("render", (session, path) => {
    if (!isStdinKey(path)) return loadDoc(path);
    const doc = session().stdin.get(path);
    return doc ? renderStdinDoc(path, doc) : { missing: true, path };
  });
  handle("classifyLink", (session, href, docPath) => {
    const doc = isStdinKey(docPath) ? session().stdin.get(docPath) : null;
    return classifyLink(href, doc ? docPathFor(doc) : docPath);
  });
  handle("openExternal", (session, url) =>
    isOpenableUrl(url) ? session().hooks.openExternal(url) : { opened: false },
  );
  handle("putStdin", (session, key, doc) => {
    const page = session();
    const known = page.stdin.has(key);
    if (page.stdin.put(key, doc) && known) push(page.contents, "onChanged", key);
  });
  handle("toggleTask", (session, path, stamp, offset, checked) => {
    session();
    return toggleTask(path, stamp, offset, checked);
  });
  handle("comments", (session, path) => {
    session();
    return isStdinKey(path) ? { problem: NO_STDIN_COMMENTS } : readComments(path);
  });
  // No check for a pane: a page that goes away can still save the draft of a comment.
  handle("changeComments", (_session, path, change) =>
    isStdinKey(path)
      ? { ok: false, reason: "failed", problem: NO_STDIN_COMMENTS }
      : changeComments(path, change),
  );
  on("forgetStdin", (session, keys) => {
    for (const key of keys) session.stdin.forget(key);
  });
  // fs.watch on a stdin key would fail and retry for ever.
  on("watch", (session, paths) => session.watchers.set(paths.filter((path) => !isStdinKey(path))));
  on("watchFolders", (session, roots) => session.folders.set(roots));
  on("reveal", (_session, path) => shell.showItemInFolder(path));
  on("copy", (session, text) => session.hooks.copy(text));
  on("ready", (session) => session.hooks.ready?.());
  on("quit", (session) => session.hooks.quit());
}
