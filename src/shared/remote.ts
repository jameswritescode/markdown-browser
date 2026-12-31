import type { PaneSnapshot } from "./types.ts";

export type OpenMode = "tab" | "replace";

/** The text of a stdin document that a CLI sends to a pane. */
export interface StdinContent {
  key: string;
  text: string;
  title: string | null;
  /** When the CLI finished reading stdin. */
  sentAt?: number;
}

/** What a pane opens for a CLI: a document, or the file list of `root`. */
export interface OpenRequest {
  /** A file, a stdin key, or null for the file list of `root`. */
  path: string | null;
  root: string;
  heading: string | null;
  mode: OpenMode;
  /** The text of a stdin document. `path` is then its key. */
  content?: StdinContent;
  /** The wait token of this mdb, when the open is the document it waits for. */
  token?: string;
}

/** Where the page put the document: a new tab, a tab that had it, the front tab, or its stdin tab. */
export type OpenOutcome = "tab" | "switched" | "replaced" | "updated";

export interface OpenReply {
  /** False when the heading of the request matched nothing. Null when the request had none. */
  heading: boolean | null;
  result: OpenOutcome;
}

/** What the main process asks of the page: `window.mdbRemote`. */
export interface MdbRemote {
  open(request: OpenRequest): Promise<OpenReply>;
  /** The tabs of the page. Null while a restore runs: then the tabs are not complete. */
  snapshot(): PaneSnapshot | null;
  /** Replaces all tabs with the tabs of a snapshot. */
  restore(snapshot: PaneSnapshot): Promise<void>;
  /** The text that the user selected. */
  selection(): string;
}
