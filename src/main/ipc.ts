import { ipcMain, shell, type IpcMainEvent, type WebContents } from "@zenbu-labs/pixel/electron";
import { changeComments, commentsDir, readComments } from "../core/comments.ts";
import { classifyLink, isOpenableUrl } from "../core/links.ts";
import { loadDoc, renderStdinDoc } from "../core/render.ts";
import { scanDocs } from "../core/scan.ts";
import { searchDocs } from "../core/search.ts";
import { type StdinDoc, StdinStore, docPathFor, isStdinKey } from "../core/stdin.ts";
import { toggleTask } from "../core/task.ts";
import type {
  CommentChange,
  CommentResult,
  OpenResult,
  ScanResult,
  StartOptions,
} from "../shared/types.ts";
import { CommentsWatcher, DocWatchers, FolderWatchers } from "./watcher.ts";

const NO_STDIN_COMMENTS = "no comments on piped documents";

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
    this.watchers = new DocWatchers((path) => this.send("mdb:changed", path));
    this.folders = new FolderWatchers((root) => this.send("mdb:folder-changed", root));
    this.comments = new CommentsWatcher(commentsDir(), () => this.send("mdb:comments-changed"));
  }

  send(channel: string, ...values: string[]): void {
    if (!this.contents.isDestroyed()) this.contents.send(channel, ...values);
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

function sessionOf(event: { sender: WebContents }): PageSession {
  const session = sessions.get(event.sender);
  if (!session) throw new Error("mdb: no pane for this page");
  return session;
}

let registered = false;

function registerHandlers(): void {
  if (registered) return;
  registered = true;
  ipcMain.handle("mdb:start", (event) => sessionOf(event).options);
  ipcMain.handle("mdb:scan", (event, dir: string) => sessionOf(event).scan(dir, true));
  ipcMain.handle("mdb:search", async (event, dir: string, query: string) =>
    searchDocs((await sessionOf(event).scan(dir)).docs, query),
  );
  ipcMain.handle("mdb:render", (event, path: string) => {
    if (!isStdinKey(path)) return loadDoc(path);
    const doc = sessionOf(event).stdin.get(path);
    return doc ? renderStdinDoc(path, doc) : { missing: true, path };
  });
  ipcMain.handle("mdb:classify", (event, href: string, docPath: string) => {
    const doc = isStdinKey(docPath) ? sessionOf(event).stdin.get(docPath) : null;
    return classifyLink(href, doc ? docPathFor(doc) : docPath);
  });
  ipcMain.handle("mdb:open-external", (event, url: string): OpenResult | Promise<OpenResult> =>
    isOpenableUrl(url) ? sessionOf(event).hooks.openExternal(url) : { opened: false },
  );
  ipcMain.handle("mdb:put-stdin", (event, key: string, doc: StdinDoc) => {
    const session = sessionOf(event);
    const known = session.stdin.has(key);
    if (session.stdin.put(key, doc) && known) session.send("mdb:changed", key);
  });
  ipcMain.handle(
    "mdb:toggle-task",
    (event, path: string, stamp: string, offset: number, checked: boolean) => {
      sessionOf(event);
      return toggleTask(path, stamp, offset, checked);
    },
  );
  ipcMain.handle("mdb:comments", (event, path: string) => {
    sessionOf(event);
    return isStdinKey(path) ? { problem: NO_STDIN_COMMENTS } : readComments(path);
  });
  // No check for a pane: a page that goes away can still save the draft of a comment.
  ipcMain.handle(
    "mdb:change-comments",
    (_event, path: string, change: CommentChange): CommentResult | Promise<CommentResult> =>
      isStdinKey(path)
        ? { ok: false, reason: "failed", problem: NO_STDIN_COMMENTS }
        : changeComments(path, change),
  );
  // The send handlers ignore a page with no pane: they cannot answer with an error.
  const on = (channel: string, handle: (session: PageSession, ...args: never[]) => void) =>
    ipcMain.on(channel, (event: IpcMainEvent, ...args: unknown[]) => {
      const session = sessions.get(event.sender);
      if (session) handle(session, ...(args as never[]));
    });
  on("mdb:forget-stdin", (session, keys: string[]) => {
    for (const key of keys) session.stdin.forget(key);
  });
  // fs.watch on a stdin key would fail and retry for ever.
  on("mdb:watch", (session, paths: string[]) =>
    session.watchers.set(paths.filter((path) => !isStdinKey(path))),
  );
  on("mdb:watch-folders", (session, roots: string[]) => session.folders.set(roots));
  on("mdb:reveal", (_session, path: string) => shell.showItemInFolder(path));
  on("mdb:copy", (session, text: string) => session.hooks.copy(text));
  on("mdb:ready", (session) => session.hooks.ready?.());
  on("mdb:quit", (session) => session.hooks.quit());
}
