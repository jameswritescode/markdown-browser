import { findHeading } from "../shared/heading.ts";
import type { HistorySnapshot, OutlineItem, RenderedDoc } from "../shared/types.ts";
import { mountComments } from "./comments.ts";
import { addCopyButtons } from "./copy-code.ts";
import { renderDiagrams } from "./diagrams.ts";
import { el, scrollToViewportTop } from "./dom.ts";
import type { Highlights } from "./highlights.ts";
import { History } from "./history.ts";
import { mountFind } from "./reader-find.ts";
import { mountTasks } from "./reader-tasks.ts";
import { mountSidebar } from "./sidebar.ts";
import { statusLine } from "./status-line.ts";

interface ReaderEntry {
  path: string;
  /** The scroll position in pixels, or null when the entry came from a snapshot. */
  scrollY: number | null;
  /** The scroll position as a fraction of the scroll range. */
  fraction: number;
}

/** Where a render puts the scroll. */
interface Place {
  /** The scroll to keep: pixels, or a fraction of the range. It comes before the other places. */
  keep?: number | { fraction: number };
  /** The id of an element to go to. Without a place, the render goes to the top. */
  anchor?: string | null;
  /** The text of a heading to go to. It comes before `anchor`. */
  heading?: string | null;
}

export interface ReaderOptions {
  root(): string;
  /** True for the reader of the front tab: the user sees what it shows. */
  isActive(): boolean;
  highlights: Highlights;
  /** The tab position for the status line, such as "2 of 5", or "". */
  tabInfo(): string;
  /** Extra hints for the status line, starting with " · ", or "". */
  hints(): string;
  /** The document, its title or its path changed. */
  onState(): void;
  /** A live reload rendered while this reader was not the front one. */
  onReload(path: string): void;
  onExit(): void;
}

const OUTLINE_MAX_LEVEL = 3;
/** The outline and the space next to it. */
const OUTLINE_WIDTH = 260;
/** With less room than this, the comments go over the document. */
const BESIDE_MIN = 820;

const noop = () => {};

export function mountReader(host: HTMLElement, opts: ReaderOptions) {
  const root = el("div", "reader");
  const article = el("article", "markdown-body");
  const scroller = el("div", "reader-scroll");
  const content = el("div", "reader-content");
  scroller.append(article);
  const outline = mountSidebar(content, {
    side: "left",
    className: "outline",
    label: "On this page",
  });
  content.append(scroller);
  const status = el("div", "status");
  const where = el("span", "where");
  const hints = el("span", "hints");
  const commentCount = el("button", "comment-count");
  commentCount.type = "button";
  commentCount.tabIndex = -1;
  commentCount.hidden = true;
  root.append(content, status);
  host.append(root);

  const history = new History<ReaderEntry>();
  let current: RenderedDoc | null = null;
  let outlineShown = false;
  let observer: IntersectionObserver | null = null;
  let headings: HTMLElement[] = [];
  let pendingFind: string | null = null;
  let renderSeq = 0;
  let notice = "";
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;

  const layout = () => {
    outline.show(outlineShown && (current?.outline.length ?? 0) > 0);
    const room = content.clientWidth - (outline.shown() ? OUTLINE_WIDTH : 0);
    content.classList.toggle("tight", room < BESIDE_MIN);
  };
  const resized = new ResizeObserver(layout);
  resized.observe(content);

  const scrollFraction = () => {
    const range = scroller.scrollHeight - scroller.clientHeight;
    return range > 0 ? scroller.scrollTop / range : 0;
  };

  // Between the history step and the render, the scroller still shows the last document.
  let reading = 0;
  /** Keeps the scroll of the current entry, so that back, forward, and a snapshot find it. */
  const saveHere = () => {
    const here = history.current;
    if (here && !root.hidden && reading === 0)
      history.replace({ path: here.path, scrollY: scroller.scrollTop, fraction: scrollFraction() });
  };

  const paintStatus = () => {
    const range = scroller.scrollHeight - scroller.clientHeight;
    const line = statusLine({
      path: history.current?.path ?? null,
      root: opts.root(),
      doc: current,
      percent: range > 0 ? Math.round((scroller.scrollTop / range) * 100) : 100,
      tab: opts.tabInfo(),
      notice,
      find: find.state(),
      comments: { counts: comments.counts(), hints: comments.hints() },
      tabHints: opts.hints(),
    });
    where.textContent = line.where;
    where.hidden = !line.showWhere;
    commentCount.textContent = line.comments;
    commentCount.hidden = !line.showComments;
    find.showCount(line.findCount);
    hints.textContent = line.hints;
  };

  const showNotice = (text: string) => {
    notice = text;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      notice = "";
      paintStatus();
    }, 5000);
    paintStatus();
  };

  const find = mountFind(article, scroller, {
    highlights: opts.highlights,
    hasDocument: () => current !== null,
    onState: () => paintStatus(),
  });
  status.append(where, commentCount, find.element, hints);
  const tasks = mountTasks(article, () => current);

  const comments = mountComments(article, scroller, content, {
    isActive: () => !root.hidden && opts.isActive(),
    highlights: opts.highlights,
    notice: showNotice,
    onState: () => paintStatus(),
    onUnseen: () => {
      const path = history.current?.path;
      if (path && !root.hidden) opts.onReload(path);
    },
  });
  commentCount.addEventListener("click", comments.toggleList);

  const paintOutline = (items: OutlineItem[]) => {
    const links = items
      .filter((item) => item.level <= OUTLINE_MAX_LEVEL)
      .map(({ id, level, text }) => {
        const element = el("a", `level-${level}`, text);
        element.href = `#${id}`;
        element.addEventListener("click", (event) => {
          event.preventDefault();
          scrollToId(id);
        });
        return { id, element };
      });
    outline.setSections([{ title: "On this page", items: links }]);
  };

  const markActive = () => {
    const top = scroller.getBoundingClientRect().top + Math.min(120, scroller.clientHeight * 0.25);
    let active: HTMLElement | null = null;
    for (const heading of headings) {
      if (heading.getBoundingClientRect().top <= top) active = heading;
      else break;
    }
    active ??= headings[0] ?? null;
    outline.mark(active?.id ?? null);
  };

  const scrollToId = (id: string) => {
    // The documents of the other tabs are in the page too, and can have the same id.
    const byId = (value: string) => article.querySelector(`#${CSS.escape(value)}`);
    const target = byId(id) ?? byId(`user-content-${id}`);
    if (!target) return false;
    scrollToViewportTop(scroller, target.getBoundingClientRect().top - 16);
    return true;
  };

  const watchHeadings = () => {
    observer?.disconnect();
    headings = [
      ...article.querySelectorAll<HTMLElement>("h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]"),
    ];
    observer = new IntersectionObserver(markActive, {
      root: scroller,
      rootMargin: "0px 0px -75% 0px",
    });
    for (const heading of headings) observer.observe(heading);
    markActive();
  };

  const showMissing = (path: string) => {
    current = null;
    find.clear();
    outline.setSections([]);
    const notice = el("div", "missing");
    notice.append(
      el("p", "missing-title", "This file no longer exists"),
      el("p", "missing-path", path),
    );
    notice.append(el("p", "missing-hint", "Press esc to go back to the list."));
    // An editor can remove the file for a moment while it saves. The open box comes back after.
    comments.beforeRender();
    article.replaceChildren(notice);
    layout();
    paintStatus();
    opts.onState();
  };

  const renderNow = async (path: string, place: Place): Promise<boolean | null> => {
    const seq = ++renderSeq;
    const doc = await tasks.read(
      async () => {
        reading++;
        try {
          return await window.mdb.render(path);
        } finally {
          reading--;
        }
      },
      () => seq !== renderSeq,
    );
    if (doc === null) return null;
    if ("missing" in doc) {
      showMissing(path);
      return null;
    }
    current = doc;
    let { anchor } = place;
    let headingFound: boolean | null = null;
    if (place.heading) {
      const id = findHeading(doc.outline, place.heading);
      headingFound = id !== null;
      if (id) anchor = id;
      else showNotice(`no heading matches "${place.heading}"`);
    }
    comments.beforeRender();
    article.innerHTML = doc.html;
    tasks.afterRender(doc);
    renderDiagrams(article);
    addCopyButtons(article);
    comments.afterRender(path);
    paintOutline(doc.outline);
    layout();
    watchHeadings();
    const { keep } = place;
    const kept =
      keep === undefined || typeof keep === "number"
        ? (keep ?? null)
        : keep.fraction * (scroller.scrollHeight - scroller.clientHeight);
    if (kept !== null) scroller.scrollTo({ top: kept });
    else if (!(anchor && scrollToId(anchor))) scroller.scrollTo({ top: 0 });
    find.afterRender(pendingFind, kept);
    pendingFind = null;
    opts.onState();
    return headingFound;
  };

  /** The render that runs now, so that a change can wait for it. */
  let pending: { path: string; done: Promise<void> } | null = null;
  const render = (path: string, place: Place = {}) => {
    const run = renderNow(path, place);
    const entry = { path, done: run.then(noop, noop) };
    pending = entry;
    void entry.done.then(() => {
      if (pending === entry) pending = null;
    });
    return run;
  };

  const navigate = async (path: string, place: Place) => {
    saveHere();
    history.push({ path, scrollY: 0, fraction: 0 });
    return render(path, place);
  };

  const step = async (direction: "back" | "forward") => {
    saveHere();
    const entry = direction === "back" ? history.back() : history.forward();
    if (entry) await render(entry.path, { keep: entry.scrollY ?? { fraction: entry.fraction } });
  };

  const showLinkNotice = (anchorEl: HTMLElement, text: string) => {
    anchorEl.parentElement?.querySelector(".link-notice")?.remove();
    const notice = el("span", "link-notice", text);
    anchorEl.after(notice);
    setTimeout(() => notice.remove(), 4000);
  };

  article.addEventListener("click", async (event) => {
    const link = (event.target as Element).closest?.("a[href]") as HTMLAnchorElement | null;
    if (!link) return;
    event.preventDefault();
    if (!current) return;
    const href = link.getAttribute("href")!;
    const target = await window.mdb.classifyLink(href, current.path);
    if (target.kind === "anchor") scrollToId(target.id);
    else if (target.kind === "doc" && target.exists)
      await navigate(target.path, { anchor: target.anchor });
    else if (target.kind === "doc") showLinkNotice(link, `Not found: ${href}`);
    else if (target.kind === "file") window.mdb.reveal(target.path);
    else {
      const { opened, problem } = await window.mdb.openExternal(target.url);
      if (opened) return;
      window.mdb.copy(target.url);
      showLinkNotice(link, `${problem ?? "Cannot open the link here."} Copied the link address.`);
    }
  });

  const unsubscribe = window.mdb.onChanged(async (path) => {
    if (root.hidden || history.current?.path !== path) return;
    // The user saw the change if the tab was in front when it came, not when the render ended.
    const unseen = !opts.isActive();
    // A render of the document can run now, for example an open at a heading. A new render
    // would replace it, and the open would lose its heading. So the change waits for it.
    while (pending?.path === path) await pending.done;
    if (root.hidden || history.current?.path !== path) return;
    await render(path, { keep: scroller.scrollTop });
    if (unseen) opts.onReload(path);
  });

  /** The renders that run out of sight now. See `showWhenRendered`. */
  let outOfSight = 0;

  /**
   * The keys of the reader, in this order: the text field that has the focus, the comments, find,
   * and then the document.
   */
  const onKey = (event: KeyboardEvent): boolean => {
    // A text field takes all its keys: the document does not see what the user types.
    const inField = find.fieldKey(event) ?? comments.fieldKey(event);
    if (inField !== null) return inField;
    if (current && comments.onKey(event)) return true;
    if (find.onKey(event)) return true;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
    const page = scroller.clientHeight * 0.9;
    if (event.key === "Escape") opts.onExit();
    else if ((event.metaKey || event.ctrlKey) && event.key === "[") void step("back");
    else if ((event.metaKey || event.ctrlKey) && event.key === "]") void step("forward");
    else if (event.ctrlKey && event.key === "b") {
      outlineShown = !outlineShown;
      layout();
    } else if (plain && (event.key === "j" || event.key === "ArrowDown"))
      scroller.scrollBy({ top: 60 });
    else if (plain && (event.key === "k" || event.key === "ArrowUp"))
      scroller.scrollBy({ top: -60 });
    else if (plain && event.key === "d") scroller.scrollBy({ top: scroller.clientHeight / 2 });
    else if (plain && event.key === "u") scroller.scrollBy({ top: -scroller.clientHeight / 2 });
    else if (plain && (event.key === " " || event.key === "PageDown") && !event.shiftKey)
      scroller.scrollBy({ top: page });
    else if (
      (plain || event.shiftKey) &&
      ((event.key === " " && event.shiftKey) || event.key === "PageUp")
    )
      scroller.scrollBy({ top: -page });
    else if (plain && (event.key === "g" || event.key === "Home")) scroller.scrollTo({ top: 0 });
    else if (
      (event.key === "G" && !event.metaKey && !event.ctrlKey) ||
      (plain && event.key === "End")
    )
      scroller.scrollTo({ top: scroller.scrollHeight });
    else return false;
    return true;
  };
  scroller.addEventListener(
    "scroll",
    () => {
      markActive();
      paintStatus();
    },
    { passive: true },
  );

  // A hidden reader still has its last document. It renders the new one out of sight, with its
  // layout, so that the last document does not flash and scrolling works.
  const showWhenRendered = async <T>(work: () => Promise<T>): Promise<T> => {
    const hiding = root.hidden || outOfSight > 0;
    if (hiding) {
      outOfSight++;
      root.classList.add("rendering");
    }
    root.hidden = false;
    try {
      return await work();
    } finally {
      if (hiding && --outOfSight === 0) root.classList.remove("rendering");
    }
  };

  return {
    async open(path: string, { find, heading }: { find?: string; heading?: string | null } = {}) {
      pendingFind = find?.trim() || null;
      return {
        heading: await showWhenRendered(() => navigate(path, { heading: heading?.trim() })),
      };
    },
    /** The history, with the scroll of each entry. */
    snapshot(): { history: HistorySnapshot[]; index: number } {
      saveHere();
      return {
        history: history.all().map((entry) => ({
          path: entry.path,
          scroll: Math.round(entry.fraction * 10_000) / 10_000,
        })),
        index: history.position,
      };
    },
    /** Takes the history of a snapshot. With `show`, renders its current entry at its scroll. */
    async restore(entries: HistorySnapshot[], index: number, show: boolean) {
      history.load(
        entries.map((entry) => ({ path: entry.path, scrollY: null, fraction: entry.scroll })),
        index,
      );
      const here = history.current;
      if (!show || !here) return;
      await showWhenRendered(() => render(here.path, { keep: { fraction: here.fraction } }));
    },
    /** True when the reader shows its document. False when it is hidden, or renders out of sight. */
    inView: () => !root.hidden && outOfSight === 0,
    /** Takes a key when the reader is in view. True when the reader used the key. */
    onKey,
    hide() {
      saveHere();
      root.hidden = true;
      find.close(false);
      opts.onState();
    },
    /** The document this reader shows, even when its file is missing; null when hidden. */
    currentPath: () => (root.hidden ? null : (history.current?.path ?? null)),
    /** Every document in this reader's history, back and forward. */
    historyPaths: () => history.all().map((entry) => entry.path),
    /** Renders the current document again, with its scroll position kept. */
    async reload() {
      const path = history.current?.path;
      if (path && !root.hidden) await render(path, { keep: scroller.scrollTop });
    },
    /** The document's title, or null when it is missing or not rendered yet. */
    title: () => current?.title ?? null,
    goToHeading(heading: string) {
      const id = current ? findHeading(current.outline, heading) : null;
      if (id) scrollToId(id);
      else showNotice(`no heading matches "${heading}"`);
      return id !== null;
    },
    activate: () => comments.activate(),
    deactivate() {
      comments.deactivate();
      find.close(true);
    },
    refresh: () => paintStatus(),
    destroy() {
      unsubscribe();
      comments.destroy();
      observer?.disconnect();
      resized.disconnect();
      root.remove();
    },
  };
}
