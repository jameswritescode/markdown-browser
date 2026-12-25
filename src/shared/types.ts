export interface DocEntry {
  path: string;
  relPath: string;
  title: string;
  mtimeMs: number;
}

export interface ScanResult {
  root: string;
  docs: DocEntry[];
  truncated: boolean;
}

export interface FilterMatch {
  entry: DocEntry;
  score: number;
  titleRanges: [number, number][];
  pathRanges: [number, number][];
}

export interface SearchHit {
  entry: DocEntry;
  line: number;
  snippet: string;
  range: [number, number];
}

export type LinkTarget =
  | { kind: "anchor"; id: string }
  | { kind: "doc"; path: string; anchor: string | null; exists: boolean }
  | { kind: "file"; path: string }
  | { kind: "external"; url: string };

export interface OutlineItem {
  level: number;
  text: string;
  id: string;
}

export interface RenderedDoc {
  path: string;
  title: string;
  html: string;
  outline: OutlineItem[];
  /** The stamp of the file that the HTML came from (`stampOf`). Null for a stdin document. */
  stamp: string | null;
  /**
   * For each task box of the document, in order: the byte offset in the file of the character
   * between its brackets. The checkbox of task `n` has `data-task="n"`. Empty for a stdin document.
   */
  tasks: number[];
}

export type MissingDoc = { missing: true; path: string };

export type Background = "transparent" | "solid";

export interface StartOptions {
  root: string;
  openPath: string | null;
  background: Background;
  heading: string | null;
  tab: string | null;
  /** Set when a CLI starts this mdb and then sends it a stdin document over the socket. */
  waitToken: string | null;
  /**
   * Names the registry record and the control socket of the pane. The pane CLI sets it, so that
   * it can find its pane, and give the pane the documents that came while it waited.
   */
  paneId?: string;
  /**
   * The tabs to show again, after the daemon stopped or the terminal started mdb again. The page
   * then ignores the start document.
   */
  snapshot?: PaneSnapshot;
}

export type Direction = "right" | "left" | "down" | "up";

/** How pixel sends frames to the terminal: shared memory, a file, or in the escape codes. */
export type Frames = "shared" | "file" | "inline";

/** What pixel sends for a new frame: the whole frame, the changed parts, or a kitty animation frame. */
export type Present = "full" | "patched" | "animation";

/** How pixel draws. Null leaves the choice to pixel. */
export interface Render {
  fps: number | null;
  frames: Frames | null;
  present: Present | null;
}

export interface Launch {
  start: StartOptions;
  split: Direction | null;
  size: number | null;
  fresh: boolean;
  /** Show the file in the reused pane's current tab, not a new tab. */
  replace: boolean;
  /** Read markdown from stdin (`-`). */
  stdin: boolean;
  /** The stdin document's title, from `--title`. */
  title: string | null;
  /** A file or folder was named. A plain pipe then is not read. */
  pathGiven: boolean;
  render: Render;
  /** The id of the saved tabs to start from (`--resume`), when the terminal starts mdb again. */
  resume: string | null;
}

export interface StdinDoc {
  text: string;
  title: string | null;
  /** The caller's folder. Relative links and images resolve against it. */
  base: string;
  /** When the CLI finished reading stdin, so that an older pipe never replaces a newer one. */
  sentAt?: number;
}

/** A document in the history of a tab, and how far down the reader was. */
export interface HistorySnapshot {
  path: string;
  /** The scroll position as a fraction of the scroll range, from 0 (top) to 1 (end). */
  scroll: number;
}

export interface TabSnapshot {
  root: string;
  /** True when the tab shows its file list. */
  finder: boolean;
  history: HistorySnapshot[];
  /** The current entry of `history`, or -1 when it is empty. */
  index: number;
}

/** The tabs of an mdb pane, so that a new page can show them again. */
export interface PaneSnapshot {
  version: 1;
  active: number;
  tabs: TabSnapshot[];
  /** The stdin documents of the tabs. The main process adds them: the page does not keep them. */
  stdin?: Record<string, StdinDoc>;
  /** The tab that waits for the stdin document of the CLI that started the page. */
  waiting?: number;
}

/** What came of an attempt to open a web link out of mdb. */
export interface OpenResult {
  opened: boolean;
  /** Why the link did not open, in the words of the program that mdb asked to open it. */
  problem?: string;
}

/** What came of an attempt to tick or clear a task box in a file. */
export type ToggleResult =
  /** `stamp` is the stamp of the file after the change. */
  { ok: true; stamp: string } | { ok: false; problem: string };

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
  reveal(path: string): void;
  copy(text: string): void;
  ready(): void;
  quit(): void;
}
