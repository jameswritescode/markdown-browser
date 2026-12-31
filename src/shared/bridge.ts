import type {
  CommentChange,
  CommentDoc,
  CommentResult,
  LinkTarget,
  MissingDoc,
  OpenResult,
  RenderedDoc,
  ScanResult,
  SearchHit,
  StartOptions,
  StdinDoc,
  ToggleResult,
} from "./types.ts";

/** What the page asks of the main process: `window.mdb`. */
export interface MdbBridge {
  start(): Promise<StartOptions>;
  scan(root: string): Promise<ScanResult>;
  search(root: string, query: string): Promise<SearchHit[]>;
  render(path: string): Promise<RenderedDoc | MissingDoc>;
  classifyLink(href: string, docPath: string): Promise<LinkTarget>;
  /** Stores a stdin document in the main process. A known key re-renders as a change. */
  putStdin(key: string, doc: StdinDoc): Promise<void>;
  forgetStdin(keys: string[]): void;
  watch(paths: string[]): void;
  onChanged(cb: (path: string) => void): () => void;
  /** Watches these folders for markdown files that appear or go away. */
  watchFolders(roots: string[]): void;
  onFolderChanged(cb: (root: string) => void): () => void;
  /** Opens a web link out of mdb. */
  openExternal(url: string): Promise<OpenResult>;
  /**
   * Ticks (`checked`) or clears the task box at `offset` in the file. `stamp` and `offset` come
   * from the `RenderedDoc` of the file.
   */
  toggleTask(path: string, stamp: string, offset: number, checked: boolean): Promise<ToggleResult>;
  comments(path: string): Promise<CommentDoc | { problem: string }>;
  changeComments(path: string, change: CommentChange): Promise<CommentResult>;
  /** A comment of a document changed. The page reads the comments of its documents again. */
  onCommentsChanged(cb: () => void): () => void;
  /** The user clicked Comment in the right-click menu. */
  onCommentRequest(cb: () => void): () => void;
  reveal(path: string): void;
  copy(text: string): void;
  ready(): void;
  quit(): void;
}

type Channels = Partial<Record<keyof MdbBridge, string>>;

/** The calls that the main process answers, and the IPC channel of each. */
export const INVOKE = {
  start: "mdb:start",
  scan: "mdb:scan",
  search: "mdb:search",
  render: "mdb:render",
  classifyLink: "mdb:classify",
  putStdin: "mdb:put-stdin",
  openExternal: "mdb:open-external",
  toggleTask: "mdb:toggle-task",
  comments: "mdb:comments",
  changeComments: "mdb:change-comments",
} as const satisfies Channels;

/** The calls that the main process gets and does not answer. */
export const SEND = {
  forgetStdin: "mdb:forget-stdin",
  watch: "mdb:watch",
  watchFolders: "mdb:watch-folders",
  reveal: "mdb:reveal",
  copy: "mdb:copy",
  ready: "mdb:ready",
  quit: "mdb:quit",
} as const satisfies Channels;

/** The events that the main process sends to the page. The page listens with the call. */
export const PUSH = {
  onChanged: "mdb:changed",
  onFolderChanged: "mdb:folder-changed",
  onCommentsChanged: "mdb:comments-changed",
  onCommentRequest: "mdb:comment-request",
} as const satisfies Channels;

export type Invoke = keyof typeof INVOKE;
export type Send = keyof typeof SEND;
export type Push = keyof typeof PUSH;

/** What the main process sends with an event: the arguments of its listener. */
export type PushArgs<K extends Push> = Parameters<Parameters<MdbBridge[K]>[0]>;
