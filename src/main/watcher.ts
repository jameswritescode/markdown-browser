import { appendFileSync, type FSWatcher, mkdirSync, statSync, watch } from "node:fs";
import { changeMark } from "../core/comments.ts";
import { isMarkdownPath } from "../core/scan.ts";
import { stampOf } from "../core/stamp.ts";

const WATCH_DEBOUNCE_MS = 100;
const RETRY_MS = 500;
const FOLDER_DEBOUNCE_MS = 300;

export class DocWatcher {
  private watcher: FSWatcher | null = null;
  private path: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private retry: NodeJS.Timeout | null = null;
  private stamp: string | null = null;

  constructor(private readonly notify: (path: string) => void) {}

  set(path: string | null): void {
    this.close();
    this.path = path;
    if (!path) return;
    this.stamp = stampAt(path);
    this.arm(path, false);
  }

  private arm(path: string, recovering: boolean): void {
    if (this.path !== path) return;
    try {
      this.watcher = watch(path, (event) => {
        if (event === "rename") this.rearm(path);
        this.schedule();
      });
      if (recovering) this.schedule();
    } catch {
      this.watcher = null;
      this.retry = setTimeout(() => this.arm(path, true), RETRY_MS);
    }
  }

  private rearm(path: string): void {
    this.watcher?.close();
    this.watcher = null;
    if (this.retry) clearTimeout(this.retry);
    this.retry = setTimeout(() => this.arm(path, true), 50);
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (!this.path) return;
      // macOS also reports metadata changes, for example from Spotlight.
      const stamp = stampAt(this.path);
      if (stamp === this.stamp) return;
      this.stamp = stamp;
      this.notify(this.path);
    }, WATCH_DEBOUNCE_MS);
  }

  close(): void {
    this.watcher?.close();
    this.watcher = null;
    for (const timer of [this.timer, this.retry]) if (timer) clearTimeout(timer);
    this.timer = null;
    this.retry = null;
  }
}

/** The stamp of a file, or "missing". */
function stampAt(path: string): string {
  try {
    return stampOf(statSync(path));
  } catch {
    return "missing";
  }
}

/** Watches a set of documents, one DocWatcher per path. */
export class DocWatchers {
  private readonly watchers = new Map<string, DocWatcher>();

  constructor(private readonly notify: (path: string) => void) {}

  set(paths: string[]): void {
    const wanted = new Set(paths);
    for (const [path, watcher] of this.watchers) {
      if (wanted.has(path)) continue;
      watcher.close();
      this.watchers.delete(path);
    }
    for (const path of wanted) {
      if (this.watchers.has(path)) continue;
      const watcher = new DocWatcher(this.notify);
      watcher.set(path);
      this.watchers.set(path, watcher);
    }
  }

  close(): void {
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();
  }
}

/** Tells when a pane or the command line changed a comment. `dir` is the folder of the comments. */
export class CommentsWatcher {
  private readonly watcher: DocWatcher;

  constructor(dir: string, notify: () => void) {
    this.watcher = new DocWatcher(notify);
    const mark = changeMark(dir);
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      appendFileSync(mark, "", { mode: 0o600 });
    } catch {
      // The watcher looks for the file again and again.
    }
    this.watcher.set(mark);
  }

  close(): void {
    this.watcher.close();
  }
}

/**
 * Watches folders for markdown files that appear, change name, or go away, so the
 * finder can scan again. One recursive watcher per folder.
 */
export class FolderWatchers {
  private readonly watchers = new Map<string, FSWatcher>();
  private readonly timers = new Map<string, NodeJS.Timeout>();

  constructor(private readonly notify: (root: string) => void) {}

  set(roots: string[]): void {
    const wanted = new Set(roots);
    for (const [root, watcher] of this.watchers) {
      if (wanted.has(root)) continue;
      watcher.close();
      this.watchers.delete(root);
      clearTimeout(this.timers.get(root));
      this.timers.delete(root);
    }
    for (const root of wanted) {
      if (this.watchers.has(root)) continue;
      try {
        const watcher = watch(root, { recursive: true }, (_event, file) => {
          if (file === null || isMarkdownPath(file)) this.schedule(root);
        });
        watcher.on("error", () => {});
        this.watchers.set(root, watcher);
      } catch {
        // The folder is gone or cannot be read; the finder keeps its last list.
      }
    }
  }

  private schedule(root: string): void {
    clearTimeout(this.timers.get(root));
    this.timers.set(
      root,
      setTimeout(() => {
        this.timers.delete(root);
        this.notify(root);
      }, FOLDER_DEBOUNCE_MS),
    );
  }

  close(): void {
    this.set([]);
  }
}
