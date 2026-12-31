import { makeAnchor, type Placement, placeStart } from "../shared/anchor.ts";
import {
  type CommentCounts,
  countComments,
  isNew,
  isShown,
  NO_STDIN_COMMENTS,
} from "../shared/comments-state.ts";
import { isStdinKey } from "../shared/stdin-key.ts";
import type {
  CommentAnchor,
  CommentChange,
  CommentDoc,
  CommentDraft,
  CommentResult,
} from "../shared/types.ts";
import { type CommentBox, mountCommentBox } from "./comment-box.ts";
import { type DraftState, draftDrop, draftSave, hasUnseen, sendChange } from "./comment-changes.ts";
import { mountCommentList } from "./comment-list.ts";
import { newDrafts, nextHit, nextStop, placeCache, type Stop, stopsOf } from "./comment-places.ts";
import { type DocText, docText } from "./doc-text.ts";
import type { Highlights } from "./highlights.ts";

export interface CommentsOptions {
  /** The user reads the messages only in the reader of the front tab. */
  isActive(): boolean;
  highlights: Highlights;
  notice(text: string): void;
  /** The counts or the hints changed. */
  onState(): void;
  /** The agent changed a thread while the user could not see it. */
  onUnseen(): void;
}

const OPEN_HIGHLIGHT = "mdb-comment";
/** A thread that the agent resolved, until the user opens it. */
const FAINT_HIGHLIGHT = "mdb-comment-faint";
const DRAFT_HIGHLIGHT = "mdb-comment-draft";
/** The passage of the box that is open. */
const CURRENT_HIGHLIGHT = "mdb-comment-current";
const CHANGED_CLASS = "comment-changed";
const OVER_HINTS = "m next · M previous · esc close";
/** Room for the arrow between the passage and the box. */
const BOX_GAP = 12;

/** What the open box is for. */
interface Open extends DraftState {
  box: CommentBox;
  /** The scroll before and after the box came into view, to go back when it closes. */
  scroll: { from: number; to: number } | null;
  /** The box shows in its row of the sidebar, because the document does not have the passage. */
  inList: boolean;
  /** Where the box goes when the passage is gone: near the top of the view, as it was then. */
  lostTop: number;
}

/**
 * The comments of the document in a reader: the highlights, the box that is open, and the
 * sidebar with the list. The sidebar goes in `listHost`.
 */
export function mountComments(
  article: HTMLElement,
  scroller: HTMLElement,
  listHost: HTMLElement,
  opts: CommentsOptions,
) {
  let path: string | null = null;
  let doc: CommentDoc | null = null;
  let text: DocText | null = null;
  let ranges = new Map<string, Range[]>();
  let open: Open | null = null;
  let focusBack: ReturnType<CommentBox["focusState"]> = null;
  /** The focus of the box before the user went to a different tab. */
  let focusAway: ReturnType<CommentBox["focusState"]> = null;
  let destroyed = false;

  const threads = () => doc?.threads ?? [];
  const threadOf = (id: string | null) => threads().find((thread) => thread.id === id) ?? null;
  const theText = () => (text ??= docText(article));
  /** The places change only when the document renders. */
  const places = placeCache(() => (path === null ? null : theText().text));
  const placeOf = places.of;
  const rangesOf = (id: string, anchor: CommentAnchor) => {
    let found = ranges.get(id);
    if (!found) {
      const place = placeOf(id, anchor);
      found = place.kind === "found" ? theText().rangesOf(place.start, place.end) : [];
      ranges.set(id, found);
    }
    return found;
  };
  const openKey = (state: Open) => state.threadId ?? state.draftId;

  const paint = () => {
    list.mark(open ? openKey(open) : null);
    for (const block of article.querySelectorAll(`.${CHANGED_CLASS}`))
      block.classList.remove(CHANGED_CLASS);
    const shown = { open: [] as Range[], faint: [] as Range[], draft: [] as Range[] };
    const markChanged = (id: string, anchor: CommentAnchor) => {
      const place = placeOf(id, anchor);
      if (place.kind === "changed") blockAt(place.at)?.classList.add(CHANGED_CLASS);
    };
    for (const thread of threads()) {
      if (!isShown(thread) && open?.threadId !== thread.id) continue;
      markChanged(thread.id, thread.anchor);
      if (open?.threadId !== thread.id)
        shown[thread.resolved ? "faint" : "open"].push(...rangesOf(thread.id, thread.anchor));
    }
    for (const draft of newDrafts(doc)) {
      markChanged(draft.id, draft.anchor);
      if (open?.draftId !== draft.id) shown.draft.push(...rangesOf(draft.id, draft.anchor));
    }
    // The matches of a find show on top of the comments.
    const highlight = (name: string, ranges: Range[]) => opts.highlights.paint(name, ranges, -1);
    highlight(OPEN_HIGHLIGHT, shown.open);
    highlight(FAINT_HIGHLIGHT, shown.faint);
    highlight(DRAFT_HIGHLIGHT, shown.draft);
    highlight(CURRENT_HIGHLIGHT, open ? rangesOf(openKey(open), open.anchor) : []);
  };

  const elementAt = (offset: number) => theText().at(offset)?.node.parentElement ?? null;
  /** The block with the character: a paragraph, a list item, a code block, or a table. */
  const blockAt = (offset: number): HTMLElement | null => {
    const element = elementAt(offset);
    return (
      element?.closest<HTMLElement>("table") ??
      element?.closest<HTMLElement>(
        ".code-block, pre, p, h1, h2, h3, h4, h5, h6, li, dt, dd, summary",
      ) ??
      element
    );
  };

  /** Puts the box in its row of the sidebar, or over the document. */
  const placeBox = (state: Open) => {
    const { box } = state;
    const place = placeOf(openKey(state), state.anchor);
    box.setPlace(place.kind);
    const slot = state.inList ? list.item(openKey(state)) : null;
    (slot ?? article).append(box.element);
    state.lostTop = scroller.getBoundingClientRect().top - article.getBoundingClientRect().top + 16;
    pointBox();
  };

  /** Puts the box below the last line of its passage, with its arrow there. */
  const pointBox = () => {
    if (!open) return;
    const { box, inList, anchor, lostTop } = open;
    box.fit();
    if (inList) {
      box.floatAt(null);
      box.pointAt(null);
      return;
    }
    const last = rangesOf(openKey(open), anchor).at(-1);
    const line = [...(last?.getClientRects() ?? [])].at(-1) ?? null;
    const place = placeOf(openKey(open), anchor);
    const below =
      line ?? (place.kind === "changed" ? blockAt(place.at)?.getBoundingClientRect() : null);
    box.floatAt(
      below ? below.bottom - article.getBoundingClientRect().top + BOX_GAP : Math.max(0, lostTop),
    );
    box.pointAt(line);
  };
  // The outline, the size of the pane, and the zoom move the words.
  const resized = new ResizeObserver(pointBox);
  resized.observe(article);

  const showBox = () => {
    if (!open) return;
    if (open.inList) return open.box.element.scrollIntoView({ block: "nearest" });
    const from = scroller.scrollTop;
    const first = rangesOf(openKey(open), open.anchor)[0]?.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    if (first && (first.top < view.top || first.bottom > view.bottom))
      scroller.scrollBy({ top: first.top - view.top - view.height / 3 });
    open.box.element.scrollIntoView({ block: "nearest" });
    // A box that is too high for the view shows its start, with the passage if there is room.
    const boxTop = open.box.element.getBoundingClientRect().top;
    const passageTop = rangesOf(openKey(open), open.anchor)[0]?.getBoundingClientRect().top;
    const start =
      passageTop !== undefined && boxTop - passageTop < view.height / 2 ? passageTop : boxTop;
    if (start < view.top) scroller.scrollBy({ top: start - view.top - 16 });
    open.scroll = { from, to: scroller.scrollTop };
  };

  const change = async (what: CommentChange): Promise<CommentResult> => {
    const at = path;
    if (at === null) return { ok: false, reason: "failed", problem: "there is no document" };
    let result: CommentResult;
    try {
      result = await window.mdb.changeComments(at, what);
    } catch (error) {
      result = { ok: false, reason: "failed", problem: (error as Error).message };
    }
    if (result.ok && path === at) take(result.doc);
    return result;
  };

  /**
   * Saves the text of the box as a draft, at each input: the page can stop at any time. The main
   * process does the changes in order.
   */
  const saveDraft = async (state: Open) => {
    // A draft that comes after its own comment would stay in the store.
    if (state.box.busy()) return;
    const save = draftSave(state, state.box.text());
    if (!save) return;
    state.saved = save.text;
    state.stored = true;
    const result = await change(save.change);
    // Only the newest save tells if the text is safe.
    if (open !== state || state.saved !== save.text) return;
    if (!result.ok) state.saved = null;
    state.box.showProblem(result.ok ? null : result.problem);
  };

  const flush = () => {
    if (open) void saveDraft(open);
  };

  /** Closes the box. Without `keepDraft`, the text in it is gone. */
  const close = (keepDraft: boolean) => {
    const state = open;
    if (!state) return;
    const drop = draftDrop(state);
    if (keepDraft) flush();
    else if (drop) void change(drop);
    open = null;
    const { scroll } = state;
    state.box.element.remove();
    // The reader goes on at the same place, if the box moved the view and the user did not.
    if (scroll && scroller.scrollTop === scroll.to) scroller.scrollTo({ top: scroll.from });
    paint();
    opts.onState();
  };

  const openBox = (
    threadId: string | null,
    anchor: CommentAnchor,
    draft: CommentDraft | null,
    focus: boolean,
  ) => {
    close(true);
    const box = mountCommentBox({
      input: () => void saveDraft(state),
      send: () => void send(state),
      toggle: () => void toggle(state),
      remove: () => void remove(state),
      close: () => close(true),
      discard: () => close(false),
      onHints: opts.onState,
    });
    const state: Open = {
      box,
      threadId,
      anchor,
      draftId: draft?.id ?? crypto.randomUUID(),
      saved: draft?.text ?? null,
      stored: draft !== null,
      scroll: null,
      inList: false,
      lostTop: 0,
    };
    const key = openKey(state);
    state.inList = list.shown() && placeOf(key, anchor).kind === "lost" && list.item(key) !== null;
    open = state;
    box.setQuote(anchor.quote);
    box.setText(draft?.text ?? "");
    box.setThread(threadOf(threadId));
    placeBox(state);
    showBox();
    if (focus) box.focus();
    markSeen();
    paint();
  };

  /** Opens a thread, or the draft of a new comment. */
  const openComment = (id: string) => (threadOf(id) ? openThread(id) : openDraft(id));

  const list = mountCommentList(listHost, (id) => {
    // The user can be far from the comment that is open.
    if (open && openKey(open) === id) showBox();
    else openComment(id);
  });
  /** The user wants the sidebar. It does not show for a document that cannot have comments. */
  let listWanted = false;

  /** Shows the comments as they are now in the sidebar. A box in the sidebar stays as it is. */
  const paintList = () => {
    list.show(listWanted && path !== null && !isStdinKey(path));
    if (!list.shown() || !doc) return;
    const anchors = new Map(
      [...doc.threads, ...newDrafts(doc)].map(({ id, anchor }) => [id, anchor] as const),
    );
    const box = open?.inList ? open.box : null;
    const focus = box?.focusState() ?? null;
    list.update(doc, (id) => placeOf(id, anchors.get(id)!));
    if (!open || !box) return;
    placeBox(open);
    box.restoreFocus(focus);
  };

  const showList = () => {
    if (path !== null && isStdinKey(path)) return opts.notice(NO_STDIN_COMMENTS);
    listWanted = true;
    paintList();
    opts.onState();
  };

  const hideList = () => {
    if (open?.inList) close(true);
    listWanted = false;
    paintList();
    opts.onState();
  };

  /** Makes room for the box: a lost comment shows in the sidebar, all others in the document. */
  const showPlace = (place: Placement) => {
    if (place.kind === "lost") {
      if (!list.shown()) showList();
    } else if (list.isOver()) hideList();
  };

  const stepThread = (by: 1 | -1) => {
    const openId = open?.threadId ?? null;
    const top = scroller.getBoundingClientRect().top;
    const inView = (stop: Stop) => {
      const place = theText().at(placeStart(stop.place));
      if (!place) return true;
      const range = document.createRange();
      range.setStart(place.node, place.offset);
      range.setEnd(place.node, place.offset + 1);
      return range.getBoundingClientRect().top >= top;
    };
    const id = nextStop(stopsOf(threads(), openId, placeOf), openId, by, inView);
    if (id === null) opts.notice("no open comments");
    else openThread(id);
  };

  const openThread = (id: string, focus = false) => {
    const thread = threadOf(id);
    if (!thread) return;
    if (open?.threadId === id) {
      if (focus) open.box.focus();
      return;
    }
    showPlace(placeOf(id, thread.anchor));
    const draft = doc?.drafts.find((found) => found.threadId === id) ?? null;
    openBox(id, thread.anchor, draft, focus);
  };

  const openDraft = (id: string) => {
    const draft = newDrafts(doc).find((found) => found.id === id);
    if (!draft) return;
    if (open?.draftId === id) return open.box.focus();
    showPlace(placeOf(id, draft.anchor));
    openBox(null, draft.anchor, draft, true);
  };

  /** The user sees the thread in the box, if this tab is in front. */
  const markSeen = () => {
    const thread = threadOf(open?.threadId ?? null);
    if (!thread || !isNew(thread) || !opts.isActive()) return;
    const { id, resolved, messages } = thread;
    void change({ kind: "seen", id, messages: messages.length, resolved });
  };

  /** The words are saved: the box shows the thread, with an empty field for a reply. */
  const showSent = (state: Open, threadId: string) => {
    state.threadId = threadId;
    state.draftId = crypto.randomUUID();
    state.saved = null;
    state.stored = false;
    state.box.setText("");
    state.box.showProblem(null);
    state.box.setThread(threadOf(threadId));
    // The keys of the document work again.
    state.box.blur();
    placeBox(state);
    const { scroll } = state;
    const moved = scroll !== null && scroller.scrollTop !== scroll.to;
    state.box.showField();
    if (scroll && !moved) scroll.to = scroller.scrollTop;
    paint();
    opts.onState();
  };

  /** Runs one change from the box. The box closes when the user finished with the thread. */
  const finish = async (state: Open, what: CommentChange) => {
    if (state.box.busy()) return;
    state.box.setBusy(true);
    const result = await change(what);
    state.box.setBusy(false);
    if (!result.ok) {
      if (open === state) await saveDraft(state);
      state.box.showProblem(result.problem);
      return;
    }
    if (open !== state) return;
    if (what.kind === "add" || what.kind === "message") {
      const id = state.threadId ?? result.id;
      if (id) return showSent(state, id);
    }
    state.box.setText("");
    close(false);
  };

  const send = async (state: Open) => {
    const what = sendChange(state, state.box.text());
    if (what) await finish(state, what);
  };

  const toggle = async (state: Open) => {
    const thread = threadOf(state.threadId);
    if (!thread) return;
    if (thread.resolved) {
      // The agent looks at an open thread only when the last words are from the user.
      const result = await change({ kind: "reopen", id: thread.id });
      if (!result.ok) state.box.showProblem(result.problem);
      else if (open === state) state.box.focus();
      return;
    }
    const text = state.box.text().trim() || null;
    await finish(state, { kind: "resolve", id: thread.id, author: "user", text, read: null });
  };

  const remove = async (state: Open) => {
    if (state.threadId !== null) await finish(state, { kind: "delete", id: state.threadId });
    else close(false);
  };

  /** Takes the comments from the store, and shows what is different. */
  const take = (next: CommentDoc) => {
    if (JSON.stringify(next) === JSON.stringify(doc)) return;
    const unseen = doc !== null && hasUnseen(doc.threads, next.threads);
    doc = next;
    if (open && open.threadId !== null) {
      const thread = threadOf(open.threadId);
      if (thread) open.box.setThread(thread);
      else {
        // Deleted in a different pane.
        open.stored = false;
        close(false);
      }
    }
    paintList();
    markSeen();
    paint();
    opts.onState();
    if (unseen && !opts.isActive()) opts.onUnseen();
  };

  const load = async () => {
    const at = path;
    if (at === null || isStdinKey(at)) return;
    let read: CommentDoc | { problem: string };
    try {
      read = await window.mdb.comments(at);
    } catch (error) {
      read = { problem: (error as Error).message };
    }
    if (destroyed || path !== at) return;
    if ("problem" in read) opts.notice(read.problem);
    else take(read);
  };

  const headingBefore = (node: Node): string | null => {
    let found: string | null = null;
    for (const heading of article.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
      const position = heading.compareDocumentPosition(node);
      if (!(position & Node.DOCUMENT_POSITION_FOLLOWING) && !heading.contains(node)) break;
      found = heading.textContent?.trim() || found;
    }
    return found;
  };

  const startComment = () => {
    if (path === null) return;
    if (isStdinKey(path)) return opts.notice(NO_STDIN_COMMENTS);
    const selection = getSelection();
    const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null;
    const part = range && theText().offsetsOf(range);
    if (!part) {
      if (open) open.box.focus();
      else opts.notice("select text to comment on it");
      return;
    }
    const [start, end] = part;
    const heading = headingBefore(theText().at(start)!.node);
    const anchor = makeAnchor(theText().text, start, end, heading);
    selection!.removeAllRanges();
    if (list.isOver()) hideList();
    openBox(null, anchor, null, true);
  };

  const onClick = (event: MouseEvent) => {
    const target = event.target as Element;
    if (target.closest("a[href], input, button, summary, .comment-box")) return;
    if (!getSelection()?.isCollapsed) return;
    const { clientX: x, clientY: y } = event;
    const under = (ranges: Range[]) =>
      ranges.some((range) =>
        [...range.getClientRects()].some(
          (box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
        ),
      );
    const block = target.closest(`.${CHANGED_CLASS}`);
    const isHit = (id: string, anchor: CommentAnchor) => {
      const place = placeOf(id, anchor);
      // A passage that changed has a mark on its block, and no highlight.
      return place.kind === "changed"
        ? block !== null && blockAt(place.at) === block
        : under(rangesOf(id, anchor));
    };
    const hit = nextHit(doc, isHit, open ? openKey(open) : null);
    if (hit !== null) openComment(hit);
    // The box covers the text, so a click next to it puts it away. The text in it stays as a draft.
    else if (open && !open.inList) close(true);
  };
  article.addEventListener("click", onClick);

  // A selection that starts in the document does not take the text of the comments with it.
  const onMouseDown = (event: MouseEvent) => {
    const inside = (event.target as Element).closest?.(".comment-box") !== null;
    article.classList.toggle("in-comment", inside);
  };
  article.addEventListener("mousedown", onMouseDown);

  const unsubscribe = [
    window.mdb.onCommentsChanged(() => void load()),
    window.mdb.onCommentRequest(() => {
      if (opts.isActive() && article.isConnected) startComment();
    }),
  ];
  window.addEventListener("pagehide", flush);

  return {
    /** Before the reader replaces the HTML: keeps the open box, its cursor, and its focus. */
    beforeRender() {
      if (!open || !article.contains(open.box.element)) return;
      focusBack = open.box.focusState();
      open.box.element.remove();
    },
    /** After it: places the comments, and puts the open box back. */
    afterRender(next: string) {
      if (next !== path) {
        close(true);
        if (list.isOver()) listWanted = false;
        list.setSections([]);
        path = next;
        doc = null;
        opts.onState();
      }
      text = null;
      places.clear();
      ranges = new Map();
      paintList();
      if (open && !open.inList) {
        placeBox(open);
        open.box.restoreFocus(focusBack);
      }
      focusBack = null;
      paint();
      void load();
    },
    startComment,
    open: openThread,
    /** A key in the field of the open box. See `fieldKey` of the box. */
    fieldKey: (event: KeyboardEvent): boolean | null => open?.box.fieldKey(event) ?? null,
    /** True when the comments used the key. */
    onKey(event: KeyboardEvent): boolean {
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
      if (plain && event.key === "C") {
        if (list.shown()) hideList();
        else showList();
      } else if (plain && event.key === "m") stepThread(1);
      else if (plain && event.key === "M") stepThread(-1);
      else if (plain && event.key === "c") startComment();
      else if (!open) {
        if (event.key !== "Escape" || !list.isOver()) return false;
        hideList();
      } else if (event.key === "Escape") close(true);
      else if (plain && event.key === "Enter") open.box.focus();
      else if (plain && (event.key === "j" || event.key === "ArrowDown"))
        return open.box.scrollBy(60);
      else if (plain && (event.key === "k" || event.key === "ArrowUp"))
        return open.box.scrollBy(-60);
      else if (event.ctrlKey && event.key === "r") void toggle(open);
      else return false;
      return true;
    },
    toggleList: () => (list.shown() ? hideList() : showList()),
    /** The keys of the open box or of a sidebar over the document, or null. */
    hints: (): string | null => open?.box.hints() ?? (list.isOver() ? OVER_HINTS : null),
    counts: (): CommentCounts => countComments(doc),
    /** The tab shows: the box has the focus again, if it had it before. */
    activate() {
      open?.box.restoreFocus(focusAway);
      focusAway = null;
      markSeen();
      paint();
    },
    deactivate() {
      focusAway = open?.box.focusState() ?? null;
    },
    flush,
    destroy() {
      flush();
      destroyed = true;
      resized.disconnect();
      for (const stop of unsubscribe) stop();
      window.removeEventListener("pagehide", flush);
    },
  };
}
