import { type DiagramModel, mount, parse } from "pele";
import { findHeading } from "../core/heading.ts";
import type { HistorySnapshot, OutlineItem, RenderedDoc, ToggleResult } from "../shared/types.ts";
import { type CommentCounts, mountComments } from "./comments.ts";
import { addCopyButtons } from "./copy-code.ts";
import { el } from "./dom.ts";
import { findMatches, stepMatch } from "./find.ts";
import { isStdinKey } from "../shared/stdin-key.ts";
import { History } from "./history.ts";
import { keepPlace } from "./keep-place.ts";
import { legendOf } from "./legend.ts";
import { mountSidebar } from "./sidebar.ts";

interface ReaderEntry {
  path: string;
  /** The scroll position in pixels, or null when the entry came from a snapshot. */
  scrollY: number | null;
  /** The scroll position as a fraction of the scroll range. */
  fraction: number;
}

/**
 * Where a render puts the scroll: pixels, a fraction of the range, the text that is in view, or
 * the top or an anchor.
 */
type Keep = number | { fraction: number } | "text" | null;

export interface ReaderOptions {
  root(): string;
  /** Only the front tab's reader handles keys and paints find highlights. */
  isActive(): boolean;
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
const FIND_HIGHLIGHT = "mdb-find";
const FIND_CURRENT_HIGHLIGHT = "mdb-find-current";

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
  const findBox = el("label", "find");
  const findInput = el("input", "find-query");
  findInput.spellcheck = false;
  findInput.autocomplete = "off";
  findInput.setAttribute("aria-label", "Find in document");
  const findCount = el("span", "find-count");
  findBox.append(el("span", "sigil", "/"), findInput, findCount);
  findBox.hidden = true;
  const hints = el("span", "hints");
  const commentCount = el("button", "comment-count");
  commentCount.type = "button";
  commentCount.tabIndex = -1;
  commentCount.hidden = true;
  status.append(where, commentCount, findBox, hints);
  root.append(content, status);
  host.append(root);

  const history = new History<ReaderEntry>();
  let current: RenderedDoc | null = null;
  // One toggle of a task box at a time: a toggle needs the stamp that the toggle before it gave.
  let toggling: Promise<void> = Promise.resolve();
  let toggleRuns = false;
  /** How many toggles ended. */
  let toggles = 0;
  let outlineShown = false;
  let observer: IntersectionObserver | null = null;
  let headings: HTMLElement[] = [];
  let pendingFind: string | null = null;
  let renderSeq = 0;
  let notice = "";
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let findQuery = "";
  let findRanges: Range[] = [];
  let findAt = -1;

  const layout = () => {
    outline.show(outlineShown && (current?.outline.length ?? 0) > 0);
    const room = content.clientWidth - (outline.shown() ? OUTLINE_WIDTH : 0);
    content.classList.toggle("tight", room < BESIDE_MIN);
  };
  const resized = new ResizeObserver(layout);
  resized.observe(content);
  const place = keepPlace(scroller, article);
  /** For a render of the document that the reader shows. */
  const keepHere = (): Keep => (place ? "text" : scroller.scrollTop);

  const scrollFraction = () => {
    const range = scroller.scrollHeight - scroller.clientHeight;
    return range > 0 ? scroller.scrollTop / range : 0;
  };

  /** Keeps the scroll of the current entry, so that back, forward, and a snapshot find it. */
  // Between the history step and the render, the scroller still shows the last document.
  let rendering = 0;
  const saveHere = () => {
    const here = history.current;
    if (here && !root.hidden && rendering === 0)
      history.replace({ path: here.path, scrollY: scroller.scrollTop, fraction: scrollFraction() });
  };

  const relPath = (path: string) => {
    const root = opts.root();
    return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
  };

  const paintStatus = () => {
    const path = history.current?.path;
    const range = scroller.scrollHeight - scroller.clientHeight;
    const percent = range > 0 ? Math.round((scroller.scrollTop / range) * 100) : 100;
    const tab = opts.tabInfo();
    const state = current ? `${percent}%` : "missing";
    const name = path && isStdinKey(path) ? (current?.title ?? "stdin") : path && relPath(path);
    where.textContent = path ? `${name} · ${tab ? `${tab} · ` : ""}${state}` : "";
    if (notice) where.textContent += ` · ${notice}`;
    const finding = !findBox.hidden;
    where.hidden = finding;
    const counts = commentCounts(comments.counts());
    commentCount.hidden = finding || !current || !counts;
    commentCount.textContent = counts;
    if (findQuery) {
      findCount.textContent = findRanges.length
        ? `${findAt + 1} of ${findRanges.length}`
        : "no matches";
    } else findCount.textContent = "";
    const commentHints = current ? comments.hints() : null;
    if (!finding && findRanges.length)
      where.textContent = `/${findQuery} · ${findAt + 1} of ${findRanges.length}`;
    if (finding) hints.textContent = "enter done · esc cancel";
    else if (commentHints) hints.textContent = commentHints;
    else if (findRanges.length) hints.textContent = "n next · N previous · esc clear";
    else if (current)
      hints.textContent = `/ find · ${path && isStdinKey(path) ? "" : "c comment · "}esc files · ctrl+b outline · ctrl+[ back`;
    else hints.textContent = "esc files";
    if (!finding && !findRanges.length && !commentHints) hints.textContent += opts.hints();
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

  const comments = mountComments(article, scroller, content, {
    isActive: () => !root.hidden && opts.isActive(),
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

  const scrollToTop = (viewportTop: number) => {
    scroller.scrollTo({
      top: viewportTop - scroller.getBoundingClientRect().top + scroller.scrollTop,
    });
  };

  const scrollToId = (id: string) => {
    const target = document.getElementById(id) ?? document.getElementById(`user-content-${id}`);
    if (!target) return false;
    scrollToTop(target.getBoundingClientRect().top - 16);
    return true;
  };

  const legendNodes = (source: string, model: DiagramModel) => {
    const items = legendOf(source, model, (value) => CSS.supports("color", value));
    const list = el("ul", "diagram-legend");
    const errors: HTMLElement[] = [];
    for (const { label, swatch, unknown } of items) {
      if (!swatch) {
        const message = `Legend error: "${unknown}" is not a class or a color in this diagram`;
        errors.push(el("p", "diagram-error", message));
        continue;
      }
      const box = el("span", "swatch");
      for (const [property, value] of Object.entries(swatch))
        box.style.setProperty(property, value);
      const item = el("li");
      item.append(box, label);
      list.append(item);
    }
    return list.childElementCount ? [list, ...errors] : errors;
  };

  const renderDiagrams = () => {
    for (const block of article.querySelectorAll<HTMLElement>("pre.mermaid")) {
      const source = block.textContent ?? "";
      const figure = el("div", "diagram");
      block.replaceWith(figure);
      try {
        const model = parse(source);
        // Pele draws again when the width changes, and it replaces all that is in its element.
        const canvas = el("div");
        figure.append(canvas);
        mount(canvas, source);
        if (!canvas.querySelector("svg")) throw new Error("no diagram was drawn");
        figure.append(...legendNodes(source, model));
      } catch (error) {
        const fallback = el("pre");
        fallback.append(el("code", undefined, source));
        const message = error instanceof Error ? error.message : String(error);
        figure.replaceChildren(fallback, el("p", "diagram-error", `Diagram error: ${message}`));
        figure.classList.add("failed");
      }
    }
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

  const paintFind = () => {
    if (!opts.isActive()) return paintStatus();
    const active = findRanges[findAt];
    CSS.highlights.set(FIND_HIGHLIGHT, new Highlight(...findRanges.filter((r) => r !== active)));
    if (active) CSS.highlights.set(FIND_CURRENT_HIGHLIGHT, new Highlight(active));
    else CSS.highlights.delete(FIND_CURRENT_HIGHLIGHT);
    paintStatus();
  };

  const showMatch = () => {
    const range = findRanges[findAt];
    if (range) scrollToTop(range.getBoundingClientRect().top - scroller.clientHeight / 3);
    paintFind();
  };

  const runFind = (query: string, from: "top" | "view") => {
    findQuery = query;
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.parentElement?.closest("svg, style, script, .comment-box")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    findRanges = findMatches(
      nodes.map((n) => n.data),
      query,
    ).map((m) => {
      const range = document.createRange();
      range.setStart(nodes[m.index]!, m.start);
      range.setEnd(nodes[m.index]!, m.end);
      return range;
    });
    const viewTop = scroller.getBoundingClientRect().top;
    const inView = findRanges.findIndex((r) => r.getBoundingClientRect().top >= viewTop);
    findAt = findRanges.length ? (from === "view" && inView >= 0 ? inView : 0) : -1;
    showMatch();
  };

  const clearFind = () => {
    findQuery = "";
    findRanges = [];
    findAt = -1;
    paintFind();
  };

  const openFind = () => {
    findBox.hidden = false;
    findInput.value = findQuery;
    findInput.focus();
    findInput.select();
    paintStatus();
  };

  const closeFind = (keep: boolean) => {
    findBox.hidden = true;
    findInput.blur();
    if (!keep || !findRanges.length) clearFind();
    else paintStatus();
  };

  findInput.addEventListener("input", () => runFind(findInput.value, "view"));
  findInput.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") closeFind(true);
    else if (event.key === "Escape") closeFind(false);
    else return;
    event.preventDefault();
  });

  const showMissing = (path: string) => {
    current = null;
    clearFind();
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

  const renderNow = async (
    path: string,
    keep: Keep,
    anchor: string | null,
    heading: string | null,
  ): Promise<boolean | null> => {
    const seq = ++renderSeq;
    let doc: Awaited<ReturnType<typeof window.mdb.render>>;
    for (;;) {
      const toggled = toggles;
      rendering++;
      try {
        doc = await window.mdb.render(path);
      } finally {
        rendering--;
      }
      if (seq !== renderSeq) return null;
      // A toggle wrote the file during the render, so the render can have the text from before
      // the write. It would show the box as it was, with an old stamp.
      if (!toggleRuns && toggled === toggles) break;
      await toggling;
      if (seq !== renderSeq) return null;
    }
    if ("missing" in doc) {
      showMissing(path);
      return null;
    }
    current = doc;
    let headingFound: boolean | null = null;
    if (heading) {
      const id = findHeading(doc.outline, heading);
      headingFound = id !== null;
      if (id) anchor = id;
      else showNotice(`no heading matches "${heading}"`);
    }
    comments.beforeRender();
    const mark = keep === "text" ? place?.mark() : undefined;
    article.innerHTML = doc.html;
    enableTasks(doc);
    renderDiagrams();
    addCopyButtons(article);
    comments.afterRender(path);
    paintOutline(doc.outline);
    layout();
    watchHeadings();
    const keepScroll =
      keep === "text"
        ? mark
          ? place!.scrollFor(mark)
          : scroller.scrollTop
        : keep === null || typeof keep === "number"
          ? keep
          : keep.fraction * (scroller.scrollHeight - scroller.clientHeight);
    if (keepScroll !== null) scroller.scrollTo({ top: keepScroll });
    else if (!(anchor && scrollToId(anchor))) scroller.scrollTo({ top: 0 });
    if (pendingFind) runFind(pendingFind, "top");
    else if (keepScroll !== null && findQuery) {
      const at = findAt;
      runFind(findQuery, "top");
      findAt = Math.min(at, findRanges.length - 1);
      paintFind();
      // runFind scrolled to the first match; a reload keeps the reader's place.
      scroller.scrollTo({ top: keepScroll });
    } else clearFind();
    pendingFind = null;
    place?.save();
    opts.onState();
    return headingFound;
  };

  /** The render that runs now, so that a change can wait for it. */
  let pending: { path: string; done: Promise<void> } | null = null;
  const render = (
    path: string,
    keep: Keep,
    anchor: string | null,
    heading: string | null = null,
  ) => {
    const run = renderNow(path, keep, anchor, heading);
    const entry = { path, done: run.then(noop, noop) };
    pending = entry;
    void entry.done.then(() => {
      if (pending === entry) pending = null;
    });
    return run;
  };

  const open = async (
    path: string,
    anchor: string | null = null,
    keep: Keep = null,
    heading: string | null = null,
  ) => {
    return render(path, keep, anchor, heading);
  };

  const navigate = async (path: string, anchor: string | null, heading: string | null = null) => {
    saveHere();
    history.push({ path, scrollY: 0, fraction: 0 });
    return open(path, anchor, null, heading);
  };

  const step = async (direction: "back" | "forward") => {
    saveHere();
    const entry = direction === "back" ? history.back() : history.forward();
    if (entry) await open(entry.path, null, entry.scrollY ?? { fraction: entry.fraction });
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
    else if (target.kind === "doc" && target.exists) await navigate(target.path, target.anchor);
    else if (target.kind === "doc") showLinkNotice(link, `Not found: ${href}`);
    else if (target.kind === "file") window.mdb.reveal(target.path);
    else {
      const { opened, problem } = await window.mdb.openExternal(target.url);
      if (opened) return;
      window.mdb.copy(target.url);
      showLinkNotice(link, `${problem ?? "Cannot open the link here."} Copied the link address.`);
    }
  });

  const TASK_BOX = "input.task-list-item-checkbox[type=checkbox][data-task]";

  // A stdin document has no file to change, so its boxes stay disabled.
  const enableTasks = (doc: RenderedDoc) => {
    if (doc.stamp === null) return;
    for (const box of article.querySelectorAll<HTMLInputElement>(TASK_BOX)) {
      box.disabled = false;
      // Only the mouse changes a box: with the focus, the page down key would change it too.
      box.tabIndex = -1;
    }
  };

  /** Shows a note at the end of the line of a task, before the lists in the task. */
  const showTaskNotice = (box: HTMLElement, text: string) => {
    const line = box.parentElement;
    if (!line) return;
    line.querySelector(":scope > .link-notice")?.remove();
    const notice = el("span", "link-notice", text);
    const lists = line.querySelector(":scope > ul, :scope > ol");
    if (lists) lists.before(notice);
    else line.append(notice);
    setTimeout(() => notice.remove(), 4000);
  };

  article.addEventListener("change", (event) => {
    const box = event.target as HTMLInputElement;
    const doc = current;
    if (!doc || !box.matches?.(TASK_BOX)) return;
    // Raw HTML in the document can have a box with a number that no task has.
    const offset = doc.tasks[Number(box.dataset.task)];
    if (offset === undefined) return;
    box.blur();
    const checked = box.checked;
    toggling = toggling.then(async () => {
      // A new render shows the file as it is now, and its boxes can be different boxes.
      if (current !== doc || doc.stamp === null) return;
      toggleRuns = true;
      let result: ToggleResult;
      try {
        result = await window.mdb.toggleTask(doc.path, doc.stamp, offset, checked);
      } catch {
        result = { ok: false, problem: "Cannot write to the file." };
      } finally {
        toggleRuns = false;
        toggles++;
      }
      if (result.ok) doc.stamp = result.stamp;
      else if (box.isConnected) {
        box.checked = !checked;
        showTaskNotice(box, result.problem);
      }
    });
  });

  const unsubscribe = window.mdb.onChanged(async (path) => {
    if (root.hidden || history.current?.path !== path) return;
    // The user saw the change if the tab was in front when it came, not when the render ended.
    const unseen = !opts.isActive();
    // A render of the document can run now, for example an open at a heading. A new render
    // would replace it, and the open would lose its heading. So the change waits for it.
    while (pending?.path === path) await pending.done;
    if (root.hidden || history.current?.path !== path) return;
    await render(path, keepHere(), null);
    if (unseen) opts.onReload(path);
  });

  const showMatchStep = (by: 1 | -1) => {
    if (!findRanges.length) return;
    findAt = stepMatch(findAt, findRanges.length, by);
    showMatch();
  };

  // Opens that render out of sight; see open().
  let loads = 0;

  const onKey = (event: KeyboardEvent) => {
    if (root.hidden || root.classList.contains("loading") || !opts.isActive()) return;
    if (event.target === findInput) return;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
    const page = scroller.clientHeight * 0.9;
    if (current && comments.onKey(event)) return event.preventDefault();
    if (event.key === "Escape" && findRanges.length) clearFind();
    else if (event.key === "Escape") opts.onExit();
    else if (plain && event.key === "/" && current) openFind();
    else if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key === "n")
      showMatchStep(1);
    else if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key === "N")
      showMatchStep(-1);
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
    else return;
    event.preventDefault();
  };
  window.addEventListener("keydown", onKey);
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
    const hiding = root.hidden || loads > 0;
    if (hiding) {
      loads++;
      root.classList.add("loading");
    }
    root.hidden = false;
    try {
      return await work();
    } finally {
      if (hiding && --loads === 0) root.classList.remove("loading");
    }
  };

  return {
    async open(path: string, { find, heading }: { find?: string; heading?: string | null } = {}) {
      pendingFind = find?.trim() || null;
      return {
        heading: await showWhenRendered(() => navigate(path, null, heading?.trim() || null)),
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
      await showWhenRendered(() => render(here.path, { fraction: here.fraction }, null));
    },
    show() {
      root.hidden = false;
    },
    hide() {
      saveHere();
      root.hidden = true;
      closeFind(false);
      opts.onState();
    },
    /** The document this reader shows, even when its file is missing; null when hidden. */
    currentPath: () => (root.hidden ? null : (history.current?.path ?? null)),
    /** Every document in this reader's history, back and forward. */
    historyPaths: () => history.all().map((entry) => entry.path),
    /** Renders the current document again, with its scroll position kept. */
    async reload() {
      const path = history.current?.path;
      if (path && !root.hidden) await render(path, keepHere(), null);
    },
    /** The document's title, or null when it is missing or not rendered yet. */
    title: () => current?.title ?? null,
    goToHeading(heading: string) {
      const id = current ? findHeading(current.outline, heading) : null;
      if (id) scrollToId(id);
      else showNotice(`no heading matches "${heading}"`);
      return id !== null;
    },
    activate() {
      paintFind();
      comments.activate();
    },
    deactivate() {
      comments.deactivate();
      closeFind(true);
    },
    refresh: () => paintStatus(),
    destroy() {
      unsubscribe();
      comments.destroy();
      observer?.disconnect();
      resized.disconnect();
      place?.destroy();
      window.removeEventListener("keydown", onKey);
      root.remove();
    },
  };
}

/** The comments for the status line, such as "2 open · 1 new", or "". */
function commentCounts({ open, fresh, drafts, resolved }: CommentCounts): string {
  const parts = [
    open && `${open} open`,
    fresh && `${fresh} new`,
    drafts && `${drafts} ${drafts === 1 ? "draft" : "drafts"}`,
  ].filter(Boolean);
  if (!parts.length && resolved) parts.push(`${resolved} resolved`);
  return parts.join(" · ");
}
