import type { TabSnapshot } from "../shared/types.ts";
import { el } from "./dom.ts";
import { mountFinder } from "./finder.ts";
import { tabHighlights } from "./highlights.ts";
import { mountReader } from "./reader.ts";

export interface TabHooks {
  isActive(): boolean;
  tabInfo(): string;
  hints(): string;
  onState(): void;
  onReload(): void;
}

export type Tab = ReturnType<typeof createTab>;

/** One tab: a pane with its own folder, finder and reader. */
export function createTab(host: HTMLElement, startRoot: string, hooks: TabHooks) {
  const pane = el("div", "tab-pane");
  host.append(pane);
  let root = startRoot;
  let finder: ReturnType<typeof mountFinder> | null = null;
  let scanning = false;
  // The reader reports state while it is made; the tab is not ready to hear it yet.
  let made = false;
  let destroyed = false;
  let rescans = 0;

  const highlights = tabHighlights();
  const reader = mountReader(pane, {
    root: () => root,
    isActive: hooks.isActive,
    highlights,
    tabInfo: hooks.tabInfo,
    hints: hooks.hints,
    onState: () => made && hooks.onState(),
    onReload: hooks.onReload,
    onExit: () => void showFinder(),
  });
  reader.hide();
  made = true;

  /** Scans the folder again, so the finder knows about files that came or went. */
  const rescan = async () => {
    if (!finder) return;
    const seq = ++rescans;
    const scanRoot = root;
    const scan = await window.mdb.scan(scanRoot);
    if (destroyed || seq !== rescans || scanRoot !== root) return;
    finder?.update(scan);
  };

  const showFinder = async (): Promise<void> => {
    reader.hide();
    if (finder) void rescan();
    else {
      if (scanning) return;
      scanning = true;
      const loading = el("p", "loading", `Scanning ${root}…`);
      pane.append(loading);
      const scanRoot = root;
      const scan = await window.mdb.scan(scanRoot);
      loading.remove();
      scanning = false;
      // The tab closed, or took another document, while the scan ran.
      if (destroyed || reader.currentPath()) return;
      // The tab took another folder. A call for that folder came during the scan, and did nothing.
      if (scanRoot !== root) return showFinder();
      finder = mountFinder(pane, {
        scan,
        hints: hooks.hints,
        onOpen: (path, find) => void open(path, { find }),
      });
    }
    finder.show();
    if (!hooks.isActive()) (document.activeElement as HTMLElement | null)?.blur();
    hooks.onState();
  };

  const unsubscribeFolder = window.mdb.onFolderChanged((changed) => {
    if (changed === root && finder && !reader.currentPath()) void rescan();
  });

  // The finder stays on screen until the reader has the new document.
  const open = async (path: string, options: { heading?: string | null; find?: string } = {}) => {
    const opened = await reader.open(path, options);
    finder?.hide();
    return opened;
  };

  return {
    pane,
    root: () => root,
    /** The document this tab shows, or null when it shows its finder. */
    path: () => reader.currentPath(),
    /** The document's title, or null when the tab shows its finder or has no document yet. */
    title: () => (reader.currentPath() ? reader.title() : null),
    open,
    showFinder,
    goToHeading: (heading: string) => reader.goToHeading(heading),
    historyPaths: () => reader.historyPaths(),
    snapshot(): TabSnapshot {
      return { root, finder: reader.currentPath() === null, ...reader.snapshot() };
    },
    /** Takes the history of a snapshot, and shows its document or the file list. */
    async restore(snapshot: TabSnapshot) {
      const show = !snapshot.finder && snapshot.history.length > 0;
      await reader.restore(snapshot.history, snapshot.index, show);
      if (!show) await showFinder();
    },
    reload: () => reader.reload(),
    /** Gives the tab a new folder. Its finder is made again for that folder. */
    setRoot(next: string) {
      if (next === root) return;
      root = next;
      finder?.destroy();
      finder = null;
    },
    activate() {
      const focused = document.activeElement as HTMLElement | null;
      if (!pane.contains(focused) || !focused?.closest(".comment-box")) focused?.blur();
      highlights.show();
      reader.activate();
      if (finder && !reader.currentPath()) finder.focus();
    },
    deactivate() {
      highlights.hide();
      reader.deactivate();
    },
    /** Gives a key to the part that the tab shows. True when that part used the key. */
    onKey(event: KeyboardEvent): boolean {
      if (reader.inView()) return reader.onKey(event);
      return finder?.onKey(event) ?? false;
    },
    refresh() {
      reader.refresh();
      finder?.refresh();
    },
    destroy() {
      destroyed = true;
      highlights.hide();
      unsubscribeFolder();
      reader.destroy();
      finder?.destroy();
      pane.remove();
    },
  };
}
