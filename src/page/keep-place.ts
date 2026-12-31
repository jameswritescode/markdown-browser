import { blockAfter, firstBelow, type Place, placeAfter } from "./place.ts";

/** A place in the blocks of a document, for a render that replaces them. */
export interface BlockMark {
  texts: string[];
  at: number;
  offset: number;
  scroll: number;
}

const FLOATS = ".comment-box";

/**
 * Keeps the text at the top of the view in place when the layout changes, for a browser with no
 * scroll anchoring (Ladybird). Null when the browser does it.
 */
export function keepPlace(scroller: HTMLElement, article: HTMLElement) {
  if (getComputedStyle(scroller).getPropertyValue("overflow-anchor") === "auto") return null;
  let saved: (Place & { point: Element | Range }) | null = null;

  const offsetOf = (point: Element | Range) =>
    point.getBoundingClientRect().top - scroller.getBoundingClientRect().top;

  const save = () => {
    // A hidden reader has no layout. It keeps the place that it had.
    if (!scroller.clientHeight) return;
    const point = pointAt(article, scroller.getBoundingClientRect().top);
    saved = point && { point, offset: offsetOf(point), scroll: scroller.scrollTop };
  };

  const restore = () => {
    if (!scroller.clientHeight) return;
    const node =
      saved && ("startContainer" in saved.point ? saved.point.startContainer : saved.point);
    if (!saved || !node?.isConnected) return save();
    const max = scroller.scrollHeight - scroller.clientHeight;
    const now = { offset: offsetOf(saved.point), scroll: scroller.scrollTop, max };
    const target = placeAfter(saved, now);
    if (Math.abs(target - now.scroll) >= 1) scroller.scrollTop = target;
    // The point stays the same, so that many changes do not add up to a drift.
    saved.scroll = scroller.scrollTop;
    saved.offset = now.offset - (saved.scroll - now.scroll);
  };

  const onScroll = () => {
    if (scroller.scrollTop !== saved?.scroll) save();
  };
  scroller.addEventListener("scroll", onScroll, { passive: true });
  const resized = new ResizeObserver(restore);
  resized.observe(article);

  const blocks = () => [...article.children].filter((block) => !block.matches(FLOATS));

  return {
    /** Call it after a render set the scroll. */
    save,
    /** Call it before a render replaces the blocks. */
    mark(): BlockMark {
      const all = blocks();
      const at = blockBelow(all, scroller.getBoundingClientRect().top);
      return {
        texts: all.map((block) => block.textContent ?? ""),
        at,
        offset: at < 0 ? 0 : offsetOf(all[at]!),
        scroll: scroller.scrollTop,
      };
    },
    /** The scroll that shows the block of `mark` at its place in the new blocks. */
    scrollFor({ texts, at, offset, scroll }: BlockMark): number {
      if (scroll <= 0 || at < 0) return scroll;
      const all = blocks();
      const found =
        all[
          blockAfter(
            texts,
            at,
            all.map((block) => block.textContent ?? ""),
          )
        ];
      return found ? scroller.scrollTop + offsetOf(found) - offset : scroll;
    },
    destroy: () => resized.disconnect(),
  };
}

/** The first of `items` that ends below `top`, without the hidden and the floating items. */
function blockBelow(items: ArrayLike<Element>, top: number): number {
  const shown = (from: number) => {
    for (let i = from; i < items.length; i++) {
      const rect = items[i]!.getBoundingClientRect();
      if (rect.height > 0 && !items[i]!.matches(FLOATS)) return { index: i, bottom: rect.bottom };
    }
    return { index: -1, bottom: Infinity };
  };
  const at = firstBelow(items.length, (index) => shown(index).bottom, top);
  return at < 0 ? -1 : shown(at).index;
}

/** The character or the element at the top of the view. */
function pointAt(article: HTMLElement, top: number): Element | Range | null {
  let element: Element = article;
  for (;;) {
    if (hasText(element)) return characterAt(element, top) ?? element;
    const next = element.children[blockBelow(element.children, top)];
    if (!next) return element === article ? null : element;
    if (next.getBoundingClientRect().top >= top || next.matches("svg, img, input")) return next;
    element = next;
  }
}

const hasText = (element: Element) =>
  [...element.childNodes].some(
    (node) => node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim(),
  );

function characterAt(element: Element, top: number): Range | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.nodeValue?.trim() && !node.parentElement?.closest(`svg, ${FLOATS}`)
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_REJECT,
  });
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  const range = document.createRange();
  const text =
    nodes[
      firstBelow(
        nodes.length,
        (index) => {
          range.selectNodeContents(nodes[index]!);
          return range.getBoundingClientRect().bottom;
        },
        top,
      )
    ];
  if (!text) return null;
  const at = firstBelow(
    text.length,
    (index) => {
      range.setStart(text, index);
      range.setEnd(text, index + 1);
      return range.getBoundingClientRect().bottom;
    },
    top,
  );
  if (at < 0) return null;
  range.setStart(text, at);
  range.setEnd(text, at + 1);
  return range;
}
