/** Parts of the article that are not text of the document, or that have no place in its source. */
const NOT_TEXT = [
  "svg",
  "style",
  "script",
  ".frontmatter",
  ".frontmatter-raw",
  ".diagram",
  ".copy-code",
  ".link-notice",
  ".comment-box",
].join(", ");

/** The text of a document in the page, and the way from an offset in it to the page and back. */
export interface DocText {
  text: string;
  /** The character at the offset. */
  at(offset: number): { node: Text; offset: number } | null;
  /** One range for each text node, so that nothing between them is a part of it. */
  rangesOf(start: number, end: number): Range[];
  /** The part of the text in a selection, or null when it has none. */
  offsetsOf(range: Range): [number, number] | null;
}

export function docText(article: HTMLElement): DocText {
  const nodes: { node: Text; start: number; end: number }[] = [];
  const walker = document.createTreeWalker(
    article,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode: (node) =>
        node instanceof Element
          ? node.matches(NOT_TEXT)
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP
          : NodeFilter.FILTER_ACCEPT,
    },
  );
  let text = "";
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    nodes.push({ node, start: text.length, end: text.length + node.data.length });
    text += node.data;
  }
  /** The index of the first node that ends after the offset. */
  const indexAt = (offset: number) => {
    let low = 0;
    let high = nodes.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (nodes[middle]!.end > offset) high = middle;
      else low = middle + 1;
    }
    return low;
  };
  return {
    text,
    at(offset) {
      const found = nodes[indexAt(offset)];
      return found ? { node: found.node, offset: offset - found.start } : null;
    },
    rangesOf(start, end) {
      const ranges: Range[] = [];
      for (let i = indexAt(start); i < nodes.length && nodes[i]!.start < end; i++) {
        const { node, start: from, end: to } = nodes[i]!;
        const range = document.createRange();
        range.setStart(node, Math.max(0, start - from));
        range.setEnd(node, Math.min(to, end) - from);
        // The white space between two blocks has nothing to show.
        if (range.toString().trim()) ranges.push(range);
      }
      return ranges;
    },
    offsetsOf(range) {
      let first = -1;
      let last = -1;
      for (const { node, start } of nodes) {
        if (!range.intersectsNode(node)) continue;
        const from = node === range.startContainer ? range.startOffset : 0;
        const to = node === range.endContainer ? range.endOffset : node.data.length;
        if (!node.data.slice(from, to).trim()) continue;
        if (first === -1) first = start + from;
        last = start + to;
      }
      return first === -1 ? null : [first, last];
    },
  };
}
