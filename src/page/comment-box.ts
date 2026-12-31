import type { Placement } from "../shared/anchor.ts";
import type { CommentThread } from "../shared/types.ts";
import { COPIED_MS } from "./copy-code.ts";
import { el } from "./dom.ts";

export interface CommentBoxActions {
  /** The text in the field changed. */
  input(): void;
  send(): void;
  /** Resolves the thread, or opens it again. */
  toggle(): void;
  /** Deletes the thread, or the new comment. */
  remove(): void;
  /** Closes the box, and keeps the text as a draft. */
  close(): void;
  /** Closes the box, and drops the text. */
  discard(): void;
  /** The field got or lost the focus, or the thread changed: the hints can be different. */
  onHints(): void;
}

export type CommentBox = ReturnType<typeof mountCommentBox>;

const PLACE_NOTES: Record<Placement["kind"], string> = {
  found: "",
  changed: "passage changed",
  lost: "passage is not in the document",
};

/** The arrow is this far from the left side of the box, if there is room. */
const ARROW_INSET = 32;
/** The round corner of the box and half of the arrow. */
const ARROW_MIN = 20;

/** The box for a new comment, or for a thread with a field for a reply. */
export function mountCommentBox(actions: CommentBoxActions) {
  const element = el("div", "comment-box");
  const head = el("div", "comment-head");
  const note = el("span", "comment-note");
  const button = (className: string, label: string, act: () => void) => {
    const made = el("button", className, label);
    made.type = "button";
    // The keys of the document must work after a click.
    made.tabIndex = -1;
    made.addEventListener("click", act);
    return made;
  };
  let copied: ReturnType<typeof setTimeout> | undefined;
  const showId = () => {
    clearTimeout(copied);
    threadId.textContent = thread?.id ?? "";
  };
  const threadId = button("comment-id", "", () => {
    if (!thread) return;
    window.mdb.copy(thread.id);
    showId();
    threadId.textContent = "Copied";
    copied = setTimeout(showId, COPIED_MS);
  });
  threadId.title = "Copy the id";
  const toggle = button("comment-toggle", "Resolve", actions.toggle);
  const remove = button("comment-delete", "Delete", () => {
    if (thread && !remove.classList.contains("sure")) {
      remove.classList.add("sure");
      remove.textContent = "Delete the thread?";
    } else actions.remove();
  });
  const shut = button("comment-close", "✕", actions.close);
  shut.setAttribute("aria-label", "Close");
  const buttons = el("span", "comment-actions");
  buttons.append(threadId, toggle, remove, shut);
  head.append(note, buttons);
  const quote = el("blockquote", "comment-quote");
  const messages = el("div", "comment-messages");
  const field = el("textarea", "comment-field");
  field.rows = 1;
  field.spellcheck = false;
  field.setAttribute("aria-label", "Comment");
  const prompt = el("label", "comment-prompt");
  prompt.append(field);
  const problem = el("p", "comment-problem");
  problem.hidden = true;
  element.append(head, quote, messages, prompt, problem);

  let thread: CommentThread | null = null;
  let busy = false;
  /** Where the user scrolled the messages. Null shows the newest message. */
  let scrolled: number | null = null;
  messages.addEventListener("scroll", () => (scrolled = messages.scrollTop));

  /** A box that was out of the document has lost the scroll of its messages. */
  const fit = () => {
    element.classList.toggle("long", messages.scrollHeight > messages.clientHeight);
    const newest = messages.lastElementChild;
    if (scrolled !== null) messages.scrollTop = scrolled;
    // The start of a long message, or the end of the thread if the message is short.
    else if (newest)
      messages.scrollTop +=
        newest.getBoundingClientRect().top - messages.getBoundingClientRect().top;
  };

  field.addEventListener("input", actions.input);
  for (const event of ["focus", "blur", "click"]) field.addEventListener(event, actions.onHints);

  return {
    element,
    /**
     * A key in the field: true when the box used it, false when the field takes it as text. Null
     * for a key from a different place.
     */
    fieldKey(event: KeyboardEvent): boolean | null {
      if (event.target !== field) return null;
      if (event.isComposing) return false;
      if (event.key === "Enter") {
        if (event.shiftKey || event.altKey) document.execCommand("insertText", false, "\n");
        else actions.send();
      } else if (event.key === "Escape") actions.discard();
      else if (event.ctrlKey && event.key === "r") actions.toggle();
      else return false;
      return true;
    },
    text: () => field.value,
    /** The keys that work now, for the status line. */
    hints(): string {
      const verb = thread?.resolved ? "reopen" : "resolve";
      if (document.activeElement === field)
        return thread
          ? `enter send · shift+enter new line · ctrl+r ${verb} · esc discard`
          : "enter save · shift+enter new line · esc discard";
      return thread ? `enter reply · ctrl+r ${verb} · esc close` : "enter write · esc close";
    },
    setText(text: string) {
      field.value = text;
    },
    setQuote(text: string) {
      quote.textContent = text;
    },
    /** Shows where the passage is now. The old text shows only when the document does not have it. */
    setPlace(kind: Placement["kind"]) {
      note.textContent = PLACE_NOTES[kind];
      note.hidden = kind === "found";
      quote.hidden = kind === "found";
    },
    /** Over the document at `top`, in pixels from the top of its parent, or in the flow for null. */
    floatAt(top: number | null) {
      element.classList.toggle("floating", top !== null);
      element.style.top = top === null ? "" : `${Math.round(top)}px`;
    },
    /** Moves the box below the middle of `target`, with its arrow there. No arrow without a target. */
    pointAt(target: DOMRect | null) {
      element.classList.toggle("pointing", target !== null);
      element.style.marginLeft = "";
      if (!target || !element.parentElement) return;
      const own = element.getBoundingClientRect();
      const { paddingRight } = getComputedStyle(element.parentElement);
      const end = element.parentElement.getBoundingClientRect().right - parseFloat(paddingRight);
      const x = (target.left + target.right) / 2 - own.left;
      // Whole pixels: the edges of the box are sharp.
      const left = Math.round(Math.max(0, Math.min(x - ARROW_INSET, end - own.left - own.width)));
      const arrow = Math.round(Math.max(ARROW_MIN, Math.min(x - left, own.width - ARROW_MIN)));
      element.style.marginLeft = `${left}px`;
      element.style.setProperty("--arrow", `${arrow}px`);
    },
    fit,
    /** Scrolls the messages. False when they are all in view, but not when they are at an end. */
    scrollBy(by: number): boolean {
      messages.scrollTop += by;
      return messages.scrollHeight > messages.clientHeight;
    },
    setThread(next: CommentThread | null) {
      if (next?.messages.length !== thread?.messages.length) scrolled = null;
      thread = next;
      showId();
      threadId.hidden = next === null;
      toggle.hidden = next === null;
      toggle.textContent = next?.resolved ? "Reopen" : "Resolve";
      field.placeholder = next ? "Reply…" : "Comment…";
      element.classList.toggle("resolved", next?.resolved ?? false);
      element.classList.toggle("thread", next !== null);
      messages.hidden = next === null;
      messages.replaceChildren(
        ...(next?.messages ?? []).map(({ author, text }) => {
          const row = el("div", `comment-message ${author}`);
          row.append(
            el("span", "comment-author", author === "user" ? "You" : "Agent"),
            el("div", "comment-text", text),
          );
          return row;
        }),
      );
      fit();
      actions.onHints();
    },
    busy: () => busy,
    setBusy(on: boolean) {
      busy = on;
      field.readOnly = on;
    },
    showProblem(text: string | null) {
      problem.hidden = text === null;
      problem.textContent = text ?? "";
    },
    focus() {
      field.focus({ preventScroll: true });
      field.setSelectionRange(field.value.length, field.value.length);
      // There is no focus event when the window itself does not have the focus.
      actions.onHints();
    },
    blur: () => field.blur(),
    showField: () => prompt.scrollIntoView({ block: "nearest" }),
    /** The cursor of the field, or null when the field does not have the focus. */
    focusState(): { start: number; end: number } | null {
      return document.activeElement === field
        ? { start: field.selectionStart, end: field.selectionEnd }
        : null;
    },
    restoreFocus(state: { start: number; end: number } | null) {
      if (!state) return;
      field.focus({ preventScroll: true });
      field.setSelectionRange(state.start, state.end);
      actions.onHints();
    },
  };
}
