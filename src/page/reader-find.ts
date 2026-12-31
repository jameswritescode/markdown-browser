import { el, scrollToViewportTop } from "./dom.ts";
import { findMatches, type FindState, stepMatch } from "./find.ts";
import type { Highlights } from "./highlights.ts";

export interface FindOptions {
  highlights: Highlights;
  /** False when the reader has no document to find text in. */
  hasDocument(): boolean;
  /** The field, the query, or the matches changed. */
  onState(): void;
}

const MATCHES = "mdb-find";
const CURRENT = "mdb-find-current";

/**
 * Find in the document of a reader: the field for the status line, the matches, and the steps from
 * one match to the next.
 */
export function mountFind(article: HTMLElement, scroller: HTMLElement, opts: FindOptions) {
  const element = el("label", "find");
  const input = el("input", "find-query");
  input.spellcheck = false;
  input.autocomplete = "off";
  input.setAttribute("aria-label", "Find in document");
  const count = el("span", "find-count");
  element.append(el("span", "sigil", "/"), input, count);
  element.hidden = true;

  let query = "";
  let ranges: Range[] = [];
  let at = -1;

  const paint = () => {
    const current = ranges[at];
    opts.highlights.paint(
      MATCHES,
      ranges.filter((range) => range !== current),
    );
    opts.highlights.paint(CURRENT, current ? [current] : []);
    opts.onState();
  };

  const showMatch = () => {
    const range = ranges[at];
    if (range)
      scrollToViewportTop(scroller, range.getBoundingClientRect().top - scroller.clientHeight / 3);
    paint();
  };

  const run = (text: string, from: "top" | "view") => {
    query = text;
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        node.parentElement?.closest("svg, style, script, .comment-box")
          ? NodeFilter.FILTER_REJECT
          : NodeFilter.FILTER_ACCEPT,
    });
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    ranges = findMatches(
      nodes.map((node) => node.data),
      text,
    ).map((match) => {
      const range = document.createRange();
      range.setStart(nodes[match.index]!, match.start);
      range.setEnd(nodes[match.index]!, match.end);
      return range;
    });
    const viewTop = scroller.getBoundingClientRect().top;
    const inView = ranges.findIndex((range) => range.getBoundingClientRect().top >= viewTop);
    at = ranges.length ? (from === "view" && inView >= 0 ? inView : 0) : -1;
    showMatch();
  };

  const clear = () => {
    query = "";
    ranges = [];
    at = -1;
    paint();
  };

  const open = () => {
    element.hidden = false;
    input.value = query;
    input.focus();
    input.select();
    opts.onState();
  };

  /** Closes the field. With `keep`, the matches stay. */
  const close = (keep: boolean) => {
    element.hidden = true;
    input.blur();
    if (!keep || !ranges.length) clear();
    else opts.onState();
  };

  const step = (by: 1 | -1) => {
    if (!ranges.length) return;
    at = stepMatch(at, ranges.length, by);
    showMatch();
  };

  input.addEventListener("input", () => run(input.value, "view"));

  return {
    /** The find field. The reader puts it in its status line. */
    element,
    state: (): FindState => ({ open: !element.hidden, query, at, count: ranges.length }),
    /** Sets the text next to the field. */
    showCount(text: string) {
      count.textContent = text;
    },
    /**
     * After a render. `text` is the text to find in a document that opens. Without it, a render
     * that kept the scroll (`kept`) finds the same text again, at the same match and scroll.
     */
    afterRender(text: string | null, kept: number | null) {
      if (text) run(text, "top");
      else if (kept !== null && query) {
        const before = at;
        run(query, "top");
        at = Math.min(before, ranges.length - 1);
        paint();
        // run() went to the first match. A reload keeps the place of the reader.
        scroller.scrollTo({ top: kept });
      } else clear();
    },
    /** A key in the field: true when find used it, false for text. Null for a different place. */
    fieldKey(event: KeyboardEvent): boolean | null {
      if (event.target !== input) return null;
      if (event.key === "Enter") close(true);
      else if (event.key === "Escape") close(false);
      else return false;
      return true;
    },
    /** A key in the document. True when find used it. */
    onKey(event: KeyboardEvent): boolean {
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
      if (event.key === "Escape" && ranges.length) clear();
      else if (plain && event.key === "/" && opts.hasDocument()) open();
      else if (plain && event.key === "n") step(1);
      else if (plain && event.key === "N") step(-1);
      else return false;
      return true;
    },
    clear,
    close,
  };
}
