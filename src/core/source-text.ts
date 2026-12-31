import { LINES_ATTRIBUTE, renderWithLines } from "./render.ts";

/** The text of a document as the page shows it, with the source lines of each part. */
export interface SourceText {
  text: string;
  /**
   * The first and the last line of the blocks that hold this part of the text, from 1, in the
   * full file.
   */
  linesAt(start: number, end: number): [number, number];
}

interface Block {
  start: number;
  lines: [number, number];
}

const TAG_OR_TEXT = /<(\/?)([a-z][a-z0-9]*)([^>]*)>|[^<]+/gi;
const LINES = new RegExp(`${LINES_ATTRIBUTE}="(\\d+):(\\d+)"`);
const CLASS = /\bclass="([^"]*)"/;
const ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&quot;": '"', "&amp;": "&" };

/** Reads the text without a DOM. The HTML is from sanitize-html: it is complete and escaped. */
export function sourceText(markdown: string, path: string): SourceText {
  const { html, firstLine } = renderWithLines(markdown, path);
  const blocks: Block[] = [];
  let text = "";
  let inDiagram = false;
  for (const [part, slash, tag, attributes] of html.matchAll(TAG_OR_TEXT)) {
    if (tag === undefined) {
      if (!inDiagram) text += part.replace(/&(?:lt|gt|quot|amp);/g, (entity) => ENTITIES[entity]!);
      continue;
    }
    // The page replaces these blocks with drawings.
    if (tag === "pre") {
      const classes = CLASS.exec(attributes!)?.[1]?.split(/\s+/) ?? [];
      inDiagram = !slash && classes.includes("mermaid");
    }
    const lines = LINES.exec(attributes!);
    if (lines)
      blocks.push({
        start: text.length,
        lines: [firstLine + Number(lines[1]), firstLine + Number(lines[2]) - 1],
      });
  }
  return {
    text,
    linesAt(start, end) {
      let first = firstLine;
      let last = firstLine;
      let any = false;
      for (const [i, block] of blocks.entries()) {
        const blockEnd = blocks[i + 1]?.start ?? text.length;
        // White space between two blocks is not a part of the passage.
        const from = Math.max(start, block.start);
        const to = Math.min(end, blockEnd);
        if (from >= to || !text.slice(from, to).trim()) continue;
        first = any ? Math.min(first, block.lines[0]) : block.lines[0];
        last = any ? Math.max(last, block.lines[1]) : block.lines[1];
        any = true;
      }
      return [first, last];
    },
  };
}
